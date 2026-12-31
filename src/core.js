// Shared core: responses, auth, sessions, rate limits, logging, billing.
const enc = new TextEncoder();

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}
export const err = (status, message, extra = {}) => json({ error: message, ...extra }, status);

export function html(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function now() { return Math.floor(Date.now() / 1000); }

export function rid(bytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export function slugify(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const ITER = 100000;
export async function hashPassword(pw, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(bits)}`;
}
export async function verifyPassword(pw, stored) {
  const [, , salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false;
  const again = (await hashPassword(pw, salt)).split('$')[3];
  if (again.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ again.charCodeAt(i);
  return diff === 0;
}

export function getCookie(req, name) {
  const c = req.headers.get('cookie') || '';
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

const SESSION_DAYS = 30;
export async function createSession(env, userId) {
  const token = rid(32);
  await env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256hex(token), userId, now() + SESSION_DAYS * 86400, now()).run();
  return cookie('sid', token, SESSION_DAYS * 86400);
}
export async function destroySession(env, req) {
  const t = getCookie(req, 'sid');
  if (t) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256hex(t)).run();
  return cookie('sid', '', 0);
}
// Shared C2CV sign-in: c2cv.com sets the cookie c2cv_id for the whole c2cv.com domain, an
// Ed25519-signed token with a confirmed email. The public key below is from https://c2cv.com/api/sso/key.
const C2CV_SSO_X = 'rL2b8MzpGWgaLgz3GjLT0GxZtVJeKdwp7PAuTyIYRCw';
let ssoKey;
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function ssoEmail(req) {
  const t = getCookie(req, 'c2cv_id');
  if (!t || t.length > 2000) return null;
  const [p, s] = t.split('.');
  if (!p || !s) return null;
  try {
    ssoKey ??= await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: C2CV_SSO_X }, { name: 'Ed25519' }, false, ['verify']);
    const payload = unb64u(p);
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, ssoKey, unb64u(s), payload))) return null;
    const d = JSON.parse(new TextDecoder().decode(payload));
    if (d.v !== 1 || typeof d.e !== 'string' || !(d.exp > now())) return null;
    return d.e.trim().toLowerCase();
  } catch { return null; }
}
const USER_COLS = 'id, email, name, plan, plan_expires, onboarded, created_at';
async function ssoUser(env, req) {
  const email = await ssoEmail(req);
  if (!email) return null;
  let row = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE lower(email) = ?`).bind(email).first();
  if (!row) {
    // First visit with a C2CV account: make the app's own user. '!sso' never matches a password.
    await env.DB.prepare('INSERT OR IGNORE INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(email, email.split('@')[0].slice(0, 80), '!sso', now()).run();
    row = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE lower(email) = ?`).bind(email).first();
  }
  if (row && row.plan !== 'free' && row.plan_expires && row.plan_expires < now()) row.plan = 'free';
  return row || null;
}
export async function currentUser(env, req) {
  return (await sessionUser(env, req)) ?? (await ssoUser(env, req));
}
async function sessionUser(env, req) {
  const t = getCookie(req, 'sid');
  if (!t) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.plan, u.plan_expires, u.onboarded, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`
  ).bind(await sha256hex(t), now()).first();
  if (!row) return null;
  if (row.plan !== 'free' && row.plan_expires && row.plan_expires < now()) row.plan = 'free';
  return row;
}
export function isAdmin(env, user) {
  if (!user) return false;
  const list = String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes(user.email.toLowerCase());
}

// Fixed-window rate limit stored in D1. Returns true when allowed.
export async function rateLimit(env, key, max, windowSec) {
  const win = Math.floor(now() / windowSec) * windowSec;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (k, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(k) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`
  ).bind(key, win).first();
  return (row?.count ?? 1) <= max;
}
export function clientIp(req) {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '0.0.0.0';
}

export async function readJson(req, maxBytes = 20000) {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request too large');
  try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, 'Invalid JSON'); }
}
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Validation helpers
export const v = {
  email(s) {
    s = String(s || '').trim().toLowerCase();
    if (s.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new HttpError(400, 'Enter a valid email address');
    return s;
  },
  str(s, name, min = 1, max = 200) {
    s = String(s ?? '').trim();
    if (s.length < min) throw new HttpError(400, `${name} is required`);
    if (s.length > max) throw new HttpError(400, `${name} is too long (max ${max})`);
    return s;
  },
  optStr(s, max = 500) { s = String(s ?? '').trim(); return s.slice(0, max); },
  url(s, name = 'URL') {
    s = String(s || '').trim();
    let u;
    try { u = new URL(s); } catch { throw new HttpError(400, `${name} must be a full link starting with https://`); }
    if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, `${name} must start with http:// or https://`);
    return u.toString();
  },
  int(n, name, min, max) {
    n = Number(n);
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be between ${min} and ${max}`);
    return n;
  },
};

// Same-origin guard for state-changing requests made with cookies.
export function sameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true; // non-browser clients
  return new URL(origin).host === new URL(req.url).host;
}

export function log(obj) {
  console.log(JSON.stringify({ t: new Date().toISOString(), ...obj }));
}

// Turnstile (optional: only enforced when TURNSTILE_SECRET is set)
export async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  body.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const d = await r.json().catch(() => ({}));
  return !!d.success;
}

// ---- Billing (Razorpay one-month plan passes; works in test or live mode depending on keys) ----
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function safeEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// ---------- Email (Resend). Switched on by the RESEND_API_KEY secret; sends from c2cv.com. ----------
export function emailEnabled(env) { return !!env.RESEND_API_KEY; }
export async function sendEmail(env, { to, subject, text, replyTo, fromName }) {
  if (!emailEnabled(env) || !to) return false;
  const from = env.ALERT_FROM || `${fromName || 'C2CV'} <alerts@c2cv.com>`;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [].concat(to), subject: String(subject).slice(0, 150), text, reply_to: replyTo || env.SUPPORT_EMAIL || 'support.c2cv@gmail.com' }),
    });
    if (!r.ok) log({ level: 'warn', msg: 'email failed', status: r.status, body: (await r.text()).slice(0, 200) });
    return r.ok;
  } catch (e) { log({ level: 'warn', msg: 'email failed', e: e.message }); return false; }
}

export function billingConfigured(env) { return !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET); }

export async function createOrder(env, user, plan, PLANS) {
  const p = PLANS[plan];
  if (!p || !p.price) throw new HttpError(400, 'Unknown plan');
  if (!billingConfigured(env)) throw new HttpError(503, 'Payments are not switched on yet');
  const r = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Basic ' + btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`) },
    body: JSON.stringify({ amount: p.price * 100, currency: 'INR', receipt: `u${user.id}-${now()}`, notes: { user_id: String(user.id), plan } }),
  });
  const d = await r.json();
  if (!r.ok) { log({ level: 'error', msg: 'razorpay order failed', status: r.status }); throw new HttpError(502, 'Could not start payment'); }
  await env.DB.prepare('INSERT INTO payments (order_id, user_id, plan, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(d.id, user.id, plan, p.price, 'created', now()).run();
  return { order_id: d.id, amount: d.amount, currency: 'INR', key_id: env.RAZORPAY_KEY_ID, plan, name: p.name };
}

async function activate(env, orderId, paymentId) {
  const pay = await env.DB.prepare('SELECT * FROM payments WHERE order_id = ?').bind(orderId).first();
  if (!pay) throw new HttpError(404, 'Order not found');
  if (pay.status === 'paid') return pay;
  const u = await env.DB.prepare('SELECT plan, plan_expires FROM users WHERE id = ?').bind(pay.user_id).first();
  const base = u && u.plan === pay.plan && u.plan_expires > now() ? u.plan_expires : now();
  await env.DB.batch([
    env.DB.prepare('UPDATE payments SET status = ?, payment_id = ?, paid_at = ? WHERE order_id = ?').bind('paid', paymentId, now(), orderId),
    env.DB.prepare('UPDATE users SET plan = ?, plan_expires = ? WHERE id = ?').bind(pay.plan, base + 30 * 86400, pay.user_id),
  ]);
  return pay;
}
export async function verifyPayment(env, user, body) {
  const { razorpay_order_id: o, razorpay_payment_id: p, razorpay_signature: s } = body || {};
  if (!o || !p || !s) throw new HttpError(400, 'Missing payment details');
  if (!billingConfigured(env)) throw new HttpError(503, 'Payments are not switched on yet');
  const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, `${o}|${p}`);
  if (!safeEq(expected, s)) throw new HttpError(400, 'Payment signature did not match');
  const pay = await env.DB.prepare('SELECT user_id FROM payments WHERE order_id = ?').bind(o).first();
  if (!pay || pay.user_id !== user.id) throw new HttpError(403, 'This order belongs to another account');
  await activate(env, o, p);
  return { ok: true };
}
export async function razorpayWebhook(env, req) {
  const raw = await req.text();
  if (!env.RAZORPAY_WEBHOOK_SECRET) return err(503, 'Webhook not configured');
  const sig = req.headers.get('x-razorpay-signature') || '';
  if (!safeEq(await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, raw), sig)) return err(400, 'Bad signature');
  const evt = JSON.parse(raw);
  if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
    const pe = evt.payload?.payment?.entity;
    if (pe?.order_id) await activate(env, pe.order_id, pe.id).catch((e) => log({ level: 'warn', msg: 'webhook activate', e: e.message }));
  }
  return json({ ok: true });
}

// ---- Auth routes shared by all products ----
export async function authRoutes(req, env, url) {
  const p = url.pathname;
  if (p === '/api/auth/signup' && req.method === 'POST') {
    if (!(await rateLimit(env, `signup:${clientIp(req)}`, 10, 3600))) return err(429, 'Too many sign-ups from this network. Try again later.');
    const b = await readJson(req);
    if (!(await verifyTurnstile(env, b.turnstile, clientIp(req)))) return err(400, 'Please complete the bot check');
    const email = v.email(b.email);
    const name = v.str(b.name, 'Name', 1, 80);
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 200) return err(400, 'Password must be at least 8 characters');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (exists) return err(409, 'An account with this email already exists. Log in instead.');
    const r = await env.DB.prepare('INSERT INTO users (email, name, password_hash, plan, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
      .bind(email, name, await hashPassword(pw), 'free', now()).first();
    log({ msg: 'signup', user: r.id });
    return json({ ok: true }, 201, { 'set-cookie': await createSession(env, r.id) });
  }
  if (p === '/api/auth/login' && req.method === 'POST') {
    const b = await readJson(req);
    const email = v.email(b.email);
    if (!(await rateLimit(env, `login:${clientIp(req)}:${email}`, 8, 900))) return err(429, 'Too many attempts. Wait 15 minutes and try again.');
    const u = await env.DB.prepare('SELECT id, password_hash FROM users WHERE email = ?').bind(email).first();
    if (!u || !(await verifyPassword(String(b.password || ''), u.password_hash))) return err(401, 'Email or password is wrong');
    return json({ ok: true }, 200, { 'set-cookie': await createSession(env, u.id) });
  }
  if (p === '/api/auth/logout' && req.method === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': await destroySession(env, req) });
  }
  return null;
}

// ---- Shared account, billing and admin routes ----
export async function commonRoutes(req, env, url, product) {
  const p = url.pathname;
  if (p === '/api/config') return json({ name: product.name, turnstile_site_key: env.TURNSTILE_SITE_KEY || null, payments_enabled: billingConfigured(env) });
  if (p === '/api/billing/webhook' && req.method === 'POST') return razorpayWebhook(env, req);
  if (!p.startsWith('/api/me') && !p.startsWith('/api/billing') && !p.startsWith('/api/admin')) return null;
  const user = await currentUser(env, req);
  if (!user) return err(401, 'Please log in');
  const PLANS = product.PLANS;
  if (p === '/api/me' && req.method === 'GET') {
    return json({ ...user, plan_name: PLANS[user.plan]?.name || 'Free', limits: PLANS[user.plan]?.limits, is_admin: isAdmin(env, user) });
  }
  if (p === '/api/me' && req.method === 'PATCH') {
    const b = await readJson(req);
    await env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(v.str(b.name, 'Name', 1, 80), user.id).run();
    return json({ ok: true });
  }
  if (p === '/api/me' && req.method === 'DELETE') {
    await product.deleteUserData?.(env, user.id);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM payments WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ]);
    return json({ ok: true }, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
  }
  if (p === '/api/me/password' && req.method === 'POST') {
    const b = await readJson(req);
    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
    if (!(await verifyPassword(String(b.current || ''), row.password_hash))) return err(400, 'Current password is wrong');
    if (String(b.password || '').length < 8) return err(400, 'New password must be at least 8 characters');
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(String(b.password)), user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    ]);
    return json({ ok: true }, 200, { 'set-cookie': await createSession(env, user.id) });
  }
  if (p === '/api/me/onboarded' && req.method === 'POST') {
    await env.DB.prepare('UPDATE users SET onboarded = 1 WHERE id = ?').bind(user.id).run();
    return json({ ok: true });
  }
  if (p === '/api/billing' && req.method === 'GET') {
    const plans = Object.fromEntries(Object.entries(PLANS).map(([k, x]) => [k, { name: x.name, price: x.price, features: x.features, popular: !!x.popular }]));
    return json({ plans, usage: await product.usage(env, user), payments_enabled: billingConfigured(env) });
  }
  if (p === '/api/billing/checkout' && req.method === 'POST') {
    if (!(await rateLimit(env, `checkout:${user.id}`, 10, 3600))) return err(429, 'Too many attempts');
    const b = await readJson(req);
    return json(await createOrder(env, user, String(b.plan), PLANS));
  }
  if (p === '/api/billing/verify' && req.method === 'POST') return json(await verifyPayment(env, user, await readJson(req)));
  if (p.startsWith('/api/admin')) {
    if (!isAdmin(env, user)) return err(403, 'Admins only');
    if (p === '/api/admin/overview') {
      const c = await env.DB.prepare(`SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM users WHERE plan != 'free' AND plan_expires > ?) AS paying,
          (SELECT COUNT(*) FROM users WHERE created_at > ?) AS new7,
          (SELECT COALESCE(SUM(amount),0) FROM payments WHERE status = 'paid' AND paid_at > ?) AS rev30`).bind(now(), now() - 7 * 86400, now() - 30 * 86400).first();
      const users = (await env.DB.prepare('SELECT id, name, email, plan, created_at FROM users ORDER BY id DESC LIMIT 50').all()).results;
      const extra = (await product.adminStats?.(env)) || [];
      return json({
        stats: [{ label: 'Users', value: c.users }, { label: 'Paying', value: c.paying }, { label: 'New this week', value: c.new7 }, { label: 'Revenue 30 days', value: `₹${c.rev30}` }, ...extra],
        users, plans: PLANS,
      });
    }
    const m = p.match(/^\/api\/admin\/users\/(\d+)$/);
    if (m && req.method === 'PATCH') {
      const b = await readJson(req);
      if (!PLANS[b.plan]) return err(400, 'Unknown plan');
      await env.DB.prepare('UPDATE users SET plan = ?, plan_expires = ? WHERE id = ?').bind(b.plan, b.plan === 'free' ? null : now() + 30 * 86400, Number(m[1])).run();
      log({ msg: 'admin set plan', admin: user.id, target: Number(m[1]), plan: b.plan });
      return json({ ok: true });
    }
  }
  return null;
}

const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
};

// Wraps a product router with logging, error handling, CSRF guard and security headers.
export function makeHandler(product) {
  return {
    async fetch(req, env, ctx) {
      const started = Date.now();
      const url = new URL(req.url);
      const reqId = rid(6);
      let res;
      try {
        if (url.pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !url.pathname.startsWith('/api/public/') && url.pathname !== '/api/billing/webhook' && !sameOrigin(req)) {
          res = err(403, 'Cross-site request blocked');
        } else {
          res = (url.pathname.startsWith('/api/auth/') && (await authRoutes(req, env, url)))
            || (await commonRoutes(req, env, url, product))
            || (await product.route(req, env, url, ctx));
          if (!res) res = url.pathname.startsWith('/api/') ? err(404, 'Not found') : env.ASSETS.fetch(req);
        }
      } catch (e) {
        if (e instanceof HttpError) res = err(e.status, e.message);
        else { log({ level: 'error', reqId, path: url.pathname, msg: e.message, stack: e.stack }); res = err(500, 'Something went wrong on our side. Please try again.'); }
      }
      res = new Response(res.body, res);
      if (!res.headers.has('x-frame-options') && !url.pathname.startsWith('/w/') && !url.pathname.startsWith('/embed')) res.headers.set('x-frame-options', 'DENY');
      for (const [k, val] of Object.entries(SEC_HEADERS)) res.headers.set(k, val);
      res.headers.set('x-request-id', reqId);
      if (url.pathname.startsWith('/api/')) log({ reqId, m: req.method, path: url.pathname, status: res.status, ms: Date.now() - started });
      return res;
    },
    scheduled: product.scheduled,
  };
}
