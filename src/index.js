import { makeHandler, json, err, html, esc, now, readJson, v, currentUser, rateLimit, HttpError, log, rid } from './core.js';
import { igConfigured, authUrl, exchangeCode, subscribe, seal, open, refresh, makeState, readState, parseSignedRequest, setIceBreakers } from './ig.js';
import { handleWebhook, matchRule, aiReply, BOT_QUESTION, DEFAULT_BOT_ANSWER, DEFAULT_FALLBACK } from './bot.js';

// Pro ₹299 confirmed by the owner (Dec 31 2026). Nothing is charged until Razorpay keys are added.
const PLANS = {
  free: { name: 'Free', price: 0, limits: { accounts: 1, rules: 3, replies: 300, ai: 50, publicReply: false }, features: ['1 Instagram account', '3 keyword rules', '300 automatic DMs a month', '50 AI replies a month', 'Pauses when you reply yourself'] },
  pro: { name: 'Pro', price: 299, popular: true, limits: { accounts: 2, rules: 25, replies: 3000, ai: 1000, publicReply: true }, features: ['2 Instagram accounts', '25 keyword rules', '3,000 automatic DMs a month', '1,000 AI replies a month', 'Public "check your DMs" comment reply', 'Rules for one post or reel'] },
  business: { name: 'Business', price: 799, limits: { accounts: 5, rules: 100, replies: 15000, ai: 4000, publicReply: true }, features: ['5 Instagram accounts', '100 keyword rules', '15,000 automatic DMs a month', '4,000 AI replies a month', 'Everything in Pro'] },
};
const lim = (plan) => PLANS[plan]?.limits || PLANS.free.limits;

async function auth(env, req) {
  const u = await currentUser(env, req);
  if (!u) throw new HttpError(401, 'Please log in');
  return u;
}
async function ownAccount(env, u, id) {
  const a = await env.DB.prepare('SELECT * FROM accounts WHERE id = ? AND user_id = ?').bind(Number(id), u.id).first();
  if (!a) throw new HttpError(404, 'Instagram account not found');
  return a;
}
const publicAccount = (a) => ({ id: a.id, username: a.username, picture: a.picture, active: !!a.active, hold: !!a.hold, ai_on: !!a.ai_on, brand: a.brand || '', facts: a.facts || '', fallback: a.fallback || '', bot_answer: a.bot_answer || '', mention_reply: a.mention_reply || '', ice_breakers: JSON.parse(a.ice_breakers || '[]'), needs_reconnect: a.token_expires < now(), connected_at: a.created_at });
const redirectUri = (req) => `${new URL(req.url).origin}/ig/callback`;

async function usage(env, u) {
  const r = await env.DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN e.kind = 'ai' THEN 1 ELSE 0 END),0) ai FROM events e JOIN accounts a ON a.id = e.account_id WHERE a.user_id = ? AND e.ok = 1 AND e.created_at > ?`).bind(u.id, now() - 30 * 86400).first();
  const a = await env.DB.prepare('SELECT COUNT(*) c FROM accounts WHERE user_id = ?').bind(u.id).first();
  return { accounts: a.c, replies: r.n || 0, ai: r.ai || 0 };
}

const cleanKeyword = (s) => v.str(s, 'Keyword', 1, 40).toLowerCase().replace(/\s+/g, ' ');

async function route(req, env, url, ctx) {
  const p = url.pathname, M = req.method;
  let m;
  // ---- Meta callbacks (public) ----
  if (p === '/api/public/meta/webhook') return handleWebhook(req, env, ctx, PLANS);
  if ((p === '/api/public/meta/deauth' || p === '/api/public/meta/delete') && M === 'POST') {
    const form = await req.formData().catch(() => null);
    const data = await parseSignedRequest(env, form?.get('signed_request'));
    if (!data?.user_id) return err(400, 'Bad signed request');
    const uid = String(data.user_id);
    const r = await env.DB.prepare('DELETE FROM accounts WHERE ig_user_id = ? OR oauth_uid = ?').bind(uid, uid).run();
    log({ msg: p.endsWith('delete') ? 'meta data deletion' : 'meta deauth', removed: r.meta.changes });
    if (p.endsWith('deauth')) return json({ ok: true });
    const code = rid(8);
    await env.DB.prepare('INSERT INTO marks (k, v, at) VALUES (?, ?, ?)').bind(`del:${code}`, String(r.meta.changes), now()).run();
    return json({ url: `${url.origin}/data-deletion?code=${code}`, confirmation_code: code });
  }
  if (p === '/data-deletion' && M === 'GET') {
    const code = url.searchParams.get('code') || '';
    const row = code ? await env.DB.prepare('SELECT at FROM marks WHERE k = ?').bind(`del:${code}`).first() : null;
    const msg = row ? `Done. Every Instagram token, rule, message log and chat history linked to that account was deleted on ${new Date(row.at * 1000).toUTCString()}.` : 'To delete your data, remove Jawab under Instagram > Settings > Apps and websites, or delete your Jawab account under Settings. We delete everything linked to it straight away.';
    return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Data deletion · Jawab</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/app.css"></head><body style="padding:40px 20px"><main class="card" style="max-width:600px;margin:auto"><h1 style="font-size:24px">Data deletion</h1>${code ? `<p class="small muted">Confirmation code ${esc(code)}</p>` : ''}<p>${esc(msg)}</p><p class="small muted">Questions: support.c2cv@gmail.com</p></main></body></html>`);
  }

  // ---- Instagram connect ----
  if (p === '/ig/callback' && M === 'GET') {
    const back = (q) => Response.redirect(`${url.origin}/app#/app/accounts/${q}`, 302);
    const u = await currentUser(env, req);
    if (!u) return Response.redirect(`${url.origin}/app#/login`, 302);
    if (url.searchParams.get('error')) return back("denied");
    const sid = await readState(env, url.searchParams.get('state'));
    if (!sid || sid !== u.id) return back("expired");
    try {
      const t = await exchangeCode(env, url.searchParams.get('code') || '', redirectUri(req));
      const existing = await env.DB.prepare('SELECT id, user_id FROM accounts WHERE ig_user_id = ?').bind(t.ig_user_id).first();
      if (existing && existing.user_id !== u.id) return back("taken");
      if (!existing) {
        const c = await env.DB.prepare('SELECT COUNT(*) c FROM accounts WHERE user_id = ?').bind(u.id).first();
        if (c.c >= lim(u.plan).accounts) return back("limit");
      }
      await subscribe(env, t.token, t.ig_user_id).catch((e) => log({ level: 'warn', msg: 'subscribe failed', e: e.message }));
      const sealed = await seal(env, t.token);
      if (existing) await env.DB.prepare('UPDATE accounts SET token_enc = ?, token_at = ?, token_expires = ?, username = ?, picture = ?, oauth_uid = ? WHERE id = ?').bind(sealed, now(), t.expires, t.username, t.picture, t.oauth_uid, existing.id).run();
      else await env.DB.prepare('INSERT INTO accounts (user_id, ig_user_id, oauth_uid, username, picture, token_enc, token_at, token_expires, brand, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(u.id, t.ig_user_id, t.oauth_uid, t.username, t.picture, sealed, now(), t.expires, t.username, now()).run();
      log({ msg: 'ig connected', user: u.id });
      return back("connected");
    } catch (e) {
      log({ level: 'warn', msg: 'ig connect failed', e: e.message });
      return back("failed");
    }
  }

  if (!p.startsWith('/api/')) return null;
  const u = await auth(env, req);

  if (p === '/api/ig/connect' && M === 'POST') {
    if (!igConfigured(env)) return err(503, 'Instagram connect is being set up. Please check back soon.');
    const c = await env.DB.prepare('SELECT COUNT(*) c FROM accounts WHERE user_id = ?').bind(u.id).first();
    const b = await readJson(req);
    if (!b.reconnect && c.c >= lim(u.plan).accounts) return err(402, `Your plan allows ${lim(u.plan).accounts} Instagram account${lim(u.plan).accounts > 1 ? 's' : ''}. Upgrade to connect more.`);
    return json({ url: authUrl(env, redirectUri(req), await makeState(env, u.id)) });
  }

  if (p === '/api/overview' && M === 'GET') {
    const accounts = (await env.DB.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').bind(u.id).all()).results;
    const days = (await env.DB.prepare(`SELECT date(e.created_at, 'unixepoch') d, COUNT(*) c FROM events e JOIN accounts a ON a.id = e.account_id WHERE a.user_id = ? AND e.ok = 1 AND e.created_at > ? GROUP BY d`).bind(u.id, now() - 14 * 86400).all()).results;
    const rules = await env.DB.prepare('SELECT COUNT(*) c FROM rules r JOIN accounts a ON a.id = r.account_id WHERE a.user_id = ?').bind(u.id).first();
    // Keep the 60-day Instagram sign-in fresh while the owner uses the dashboard.
    for (const a of accounts) if (now() - a.token_at > 7 * 86400 && a.token_expires > now()) ctx?.waitUntil?.(refreshAccount(env, a));
    return json({ accounts: accounts.map(publicAccount), rules: rules.c, days, usage: await usage(env, u), limits: lim(u.plan), ig_ready: igConfigured(env), live: env.BOT_LIVE === '1' });
  }
  if (p === '/api/accounts' && M === 'GET') {
    const accounts = (await env.DB.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').bind(u.id).all()).results;
    return json({ accounts: accounts.map(publicAccount), limits: lim(u.plan), ig_ready: igConfigured(env), live: env.BOT_LIVE === '1' });
  }
  if ((m = p.match(/^\/api\/accounts\/(\d+)$/))) {
    const a = await ownAccount(env, u, m[1]);
    if (M === 'GET') return json({ account: publicAccount(a) });
    if (M === 'PATCH') {
      const b = await readJson(req, 30000);
      const f = {
        active: b.active === undefined ? a.active : (b.active ? 1 : 0),
        hold: b.hold === undefined ? a.hold : (b.hold ? 1 : 0),
        ai_on: b.ai_on === undefined ? a.ai_on : (b.ai_on ? 1 : 0),
        brand: b.brand === undefined ? a.brand : v.optStr(b.brand, 80),
        facts: b.facts === undefined ? a.facts : v.optStr(b.facts, 6000),
        fallback: b.fallback === undefined ? a.fallback : v.optStr(b.fallback, 300),
        bot_answer: b.bot_answer === undefined ? a.bot_answer : v.optStr(b.bot_answer, 300),
        mention_reply: b.mention_reply === undefined ? a.mention_reply : v.optStr(b.mention_reply, 500),
      };
      if (f.bot_answer && !/\b(automated|bot|ai|assistant)\b/i.test(f.bot_answer)) return err(400, 'Your answer to "are you a bot?" must say it is automated, for example "I\'m an automated assistant".');
      if (f.active && !a.active) await subscribe(env, await open(env, a.token_enc), a.ig_user_id).catch((e) => log({ level: 'warn', msg: 'subscribe failed', e: e.message }));
      await env.DB.prepare('UPDATE accounts SET active = ?, hold = ?, ai_on = ?, brand = ?, facts = ?, fallback = ?, bot_answer = ?, mention_reply = ? WHERE id = ?').bind(f.active, f.hold, f.ai_on, f.brand, f.facts, f.fallback, f.bot_answer, f.mention_reply, a.id).run();
      return json({ account: publicAccount({ ...a, ...f }) });
    }
    if (M === 'DELETE') {
      await env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(a.id).run();
      return json({ ok: true });
    }
  }
  if ((m = p.match(/^\/api\/accounts\/(\d+)\/ice-breakers$/)) && M === 'PUT') {
    const a = await ownAccount(env, u, m[1]);
    const b = await readJson(req);
    const items = (Array.isArray(b.items) ? b.items : []).map((x) => ({ q: v.optStr(x?.q, 80), a: v.optStr(x?.a, 1000) })).filter((x) => x.q);
    if (items.length > 4) return err(400, 'Instagram allows up to 4 inbox starters');
    try { await setIceBreakers(env, await open(env, a.token_enc), items, a.ig_user_id); }
    catch (e) { log({ level: 'warn', msg: 'ice breakers failed', e: e.message }); return err(502, `Instagram did not accept the inbox starters: ${String(e.message).slice(0, 120)}`); }
    await env.DB.prepare('UPDATE accounts SET ice_breakers = ? WHERE id = ?').bind(JSON.stringify(items), a.id).run();
    return json({ ice_breakers: items });
  }
  if ((m = p.match(/^\/api\/accounts\/(\d+)\/rules$/))) {
    const a = await ownAccount(env, u, m[1]);
    if (M === 'GET') return json({ rules: (await env.DB.prepare('SELECT * FROM rules WHERE account_id = ? ORDER BY id').bind(a.id).all()).results, limits: lim(u.plan) });
    if (M === 'POST') {
      const b = await readJson(req);
      const c = await env.DB.prepare('SELECT COUNT(*) c FROM rules r JOIN accounts a ON a.id = r.account_id WHERE a.user_id = ?').bind(u.id).first();
      if (c.c >= lim(u.plan).rules) return err(402, `Your plan allows ${lim(u.plan).rules} keyword rules. Upgrade for more.`);
      const keyword = cleanKeyword(b.keyword);
      if (await env.DB.prepare('SELECT 1 FROM rules WHERE account_id = ? AND keyword = ?').bind(a.id, keyword).first()) return err(409, 'You already have a rule for that keyword');
      const pub = v.optStr(b.public_reply, 200) || null;
      const media = v.optStr(b.media_id, 40) || null;
      if ((pub || media) && !lim(u.plan).publicReply) return err(402, 'Comment replies and per-post rules are on the Pro plan');
      const r = await env.DB.prepare('INSERT INTO rules (account_id, keyword, dm, public_reply, media_id, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
        .bind(a.id, keyword, v.str(b.dm, 'Message', 1, 1000), pub, media, now()).first();
      return json({ rule: r }, 201);
    }
  }
  if ((m = p.match(/^\/api\/rules\/(\d+)$/))) {
    const r = await env.DB.prepare('SELECT r.* FROM rules r JOIN accounts a ON a.id = r.account_id WHERE r.id = ? AND a.user_id = ?').bind(Number(m[1]), u.id).first();
    if (!r) return err(404, 'Rule not found');
    if (M === 'PATCH') {
      const b = await readJson(req);
      const keyword = b.keyword === undefined ? r.keyword : cleanKeyword(b.keyword);
      const pub = b.public_reply === undefined ? r.public_reply : (v.optStr(b.public_reply, 200) || null);
      const media = b.media_id === undefined ? r.media_id : (v.optStr(b.media_id, 40) || null);
      if ((pub || media) && !lim(u.plan).publicReply && (pub !== r.public_reply || media !== r.media_id)) return err(402, 'Comment replies and per-post rules are on the Pro plan');
      const dm = b.dm === undefined ? r.dm : v.str(b.dm, 'Message', 1, 1000);
      const active = b.active === undefined ? r.active : (b.active ? 1 : 0);
      await env.DB.prepare('UPDATE rules SET keyword = ?, dm = ?, public_reply = ?, media_id = ?, active = ? WHERE id = ?').bind(keyword, dm, pub, media, active, r.id).run();
      return json({ rule: { ...r, keyword, dm, public_reply: pub, media_id: media, active } });
    }
    if (M === 'DELETE') { await env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(r.id).run(); return json({ ok: true }); }
  }
  if ((m = p.match(/^\/api\/accounts\/(\d+)\/events$/)) && M === 'GET') {
    const a = await ownAccount(env, u, m[1]);
    return json({ events: (await env.DB.prepare('SELECT id, kind, who, got, sent, ok, created_at FROM events WHERE account_id = ? ORDER BY id DESC LIMIT 100').bind(a.id).all()).results });
  }
  // Preview what the bot would answer. Sends nothing to Instagram.
  if ((m = p.match(/^\/api\/accounts\/(\d+)\/try$/)) && M === 'POST') {
    const a = await ownAccount(env, u, m[1]);
    if (!(await rateLimit(env, `try:${u.id}`, 30, 3600))) return err(429, 'Too many tries this hour. Try again later.');
    const b = await readJson(req);
    const text = v.str(b.text, 'Message', 1, 1000);
    const rules = (await env.DB.prepare('SELECT * FROM rules WHERE account_id = ?').bind(a.id).all()).results;
    if (b.kind === 'comment') {
      const r = matchRule(rules, text, null);
      return json({ reply: r ? r.dm : null, public_reply: r?.public_reply || null, why: r ? `Matched keyword "${r.keyword}"` : 'No keyword matched, so nothing is sent.' });
    }
    const r = rules.find((x) => x.active && text.toLowerCase().trim() === x.keyword);
    if (r) return json({ reply: r.dm, why: `Exact keyword "${r.keyword}"` });
    if (BOT_QUESTION.test(text)) return json({ reply: a.bot_answer || DEFAULT_BOT_ANSWER, why: 'Asked if it is a bot, so it says it is automated' });
    if (!a.ai_on) return json({ reply: null, why: 'AI replies are off, so nothing is sent.' });
    return json({ reply: await aiReply(env, a, [], text), why: 'AI reply from your facts' });
  }
  return null;
}

async function refreshAccount(env, a) {
  try {
    const fresh = await refresh(env, await open(env, a.token_enc));
    if (fresh) await env.DB.prepare('UPDATE accounts SET token_enc = ?, token_at = ?, token_expires = ? WHERE id = ?').bind(await seal(env, fresh.token), now(), fresh.expires, a.id).run();
  } catch (e) { log({ level: 'warn', msg: 'token refresh failed', e: e.message }); }
}

const product = {
  name: 'Jawab',
  PLANS,
  async route(req, env, url, ctx) {
    if (Math.random() < 0.01) ctx?.waitUntil?.(product.cleanup(env));
    return route(req, env, url, ctx);
  },
  async cleanup(env) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now() - 86400),
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
      env.DB.prepare("DELETE FROM marks WHERE at < ? AND k NOT LIKE 'del:%'").bind(now() - 8 * 86400),
      env.DB.prepare('DELETE FROM events WHERE created_at < ?').bind(now() - 60 * 86400),
      env.DB.prepare('DELETE FROM convos WHERE updated_at < ?').bind(now() - 7 * 86400),
    ]);
  },
  async usage(env, u) {
    const x = await usage(env, u), l = lim(u.plan);
    return [{ label: 'Instagram accounts', used: x.accounts, limit: l.accounts }, { label: 'Automatic DMs (30 days)', used: x.replies, limit: l.replies }, { label: 'AI replies (30 days)', used: x.ai, limit: l.ai }];
  },
  async adminStats(env) {
    const t = now(), day = Math.floor(t / 86400) * 86400, m30 = t - 30 * 86400;
    const c = await env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM accounts) a, (SELECT COUNT(*) FROM accounts WHERE active = 1) on1,
        (SELECT COUNT(*) FROM users WHERE plan = 'pro' AND plan_expires > ?1) pro, (SELECT COUNT(*) FROM users WHERE plan = 'business' AND plan_expires > ?1) biz,
        (SELECT COUNT(*) FROM users WHERE created_at >= ?2) newToday,
        (SELECT COUNT(*) FROM events WHERE ok = 1 AND created_at > ?1 - 86400) s24,
        (SELECT COUNT(*) FROM events WHERE ok = 1 AND created_at > ?3) s30,
        (SELECT COUNT(DISTINCT who) FROM events WHERE ok = 1 AND created_at > ?3) people30,
        (SELECT COUNT(*) FROM events WHERE ok = 1 AND kind = 'ai' AND created_at >= ?2) aiToday,
        (SELECT COUNT(*) FROM events WHERE ok = 0 AND created_at > ?3) failed30,
        (SELECT COUNT(*) FROM rules WHERE active = 1) rules`).bind(t, day, m30).first();
    const kinds = (await env.DB.prepare('SELECT kind, COUNT(*) n FROM events WHERE ok = 1 AND created_at > ? GROUP BY kind ORDER BY n DESC').bind(m30).all()).results;
    const names = { keyword: 'Keyword DMs', starter: 'Inbox starter answers', ai: 'AI replies', fallback: 'Fallback lines', bot_question: 'Bot question answers', mention: 'Story mention replies', comment: 'Comment keyword DMs', live: 'Live comment DMs', held: 'Held (bot not live)' };
    return [
      { label: 'Signups today', value: c.newToday },
      { label: 'Pro / Business', value: `${c.pro} / ${c.biz}` },
      { label: 'Instagram accounts', value: c.a },
      { label: 'Bots switched on', value: c.on1 },
      { label: 'Active keyword rules', value: c.rules },
      { label: 'DMs sent 24h', value: c.s24 },
      { label: 'DMs sent 30 days', value: c.s30 },
      { label: 'People replied to 30 days', value: c.people30 },
      { label: 'AI replies today', value: `${c.aiToday} of ${Number(env.AI_DAILY_CAP || 300)}` },
      { label: 'Failed sends 30 days', value: c.failed30 },
      ...kinds.map((k) => ({ label: `${names[k.kind] || k.kind} (30 days)`, value: k.n })),
    ];
  },
  async deleteUserData(env, uid) {
    await env.DB.prepare('DELETE FROM accounts WHERE user_id = ?').bind(uid).run();
  },
};
export default makeHandler(product);
