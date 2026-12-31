// Meta's official Instagram API with Instagram Login (Business Login for Instagram). Nothing else.
import { HttpError, now, log } from './core.js';

const enc = new TextEncoder();
const VER = 'v26.0';
export const SCOPES = 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments';
// IG_GRAPH and IG_API exist only so tests can point at a fake Instagram.
// Two Meta setups: "Unified login" (new apps; IG_CONFIG_ID set) runs on graph.facebook.com with a Facebook Login for
// Business dialog; "Instagram login" (older apps) runs on graph.instagram.com.
export const unified = (env) => !!env.IG_CONFIG_ID;
const graph = (env) => env.IG_GRAPH || (unified(env) ? 'https://graph.facebook.com' : 'https://graph.instagram.com');
const api = (env) => env.IG_API || 'https://api.instagram.com';

export const igConfigured = (env) => !!(env.IG_APP_ID && env.IG_APP_SECRET);

export function authUrl(env, redirectUri, state) {
  if (unified(env)) {
    const u = new URL(`https://www.facebook.com/${VER}/dialog/oauth`);
    u.searchParams.set('client_id', env.IG_APP_ID);
    u.searchParams.set('config_id', env.IG_CONFIG_ID);
    u.searchParams.set('redirect_uri', redirectUri);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('override_default_response_type', 'true');
    u.searchParams.set('state', state);
    return u.toString();
  }
  const u = new URL('https://www.instagram.com/oauth/authorize');
  u.searchParams.set('enable_fb_login', '0');
  u.searchParams.set('force_authentication', '1');
  u.searchParams.set('client_id', env.IG_APP_ID);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', SCOPES);
  u.searchParams.set('state', state);
  return u.toString();
}

async function getJson(r) { return r.json().catch(() => ({})); }

// Unified login: code -> business integration system user token -> the Instagram account(s) the person picked.
async function exchangeUnified(env, code, redirectUri) {
  const u = new URL(`${graph(env)}/${VER}/oauth/access_token`);
  u.searchParams.set('client_id', env.IG_APP_ID);
  u.searchParams.set('client_secret', env.IG_APP_SECRET);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('code', code);
  const r = await fetch(u);
  const d = await getJson(r);
  if (!r.ok || !d.access_token) { log({ level: 'warn', msg: 'unified code exchange failed', status: r.status, e: d.error?.message }); throw new HttpError(400, 'Instagram did not accept the sign-in. Please try connecting again.'); }
  const token = d.access_token;
  const list = await call(env, token, 'GET', '/me/assigned_instagram_accounts', { fields: 'id,username,profile_picture_url' });
  const ig = list.data?.[0];
  if (!ig?.id) throw new HttpError(400, 'No Instagram professional account was shared. Please connect again and pick your Instagram account.');
  const me = await call(env, token, 'GET', '/me', { fields: 'id' }).catch(() => ({}));
  const expires = Number(d.expires_in) ? now() + Number(d.expires_in) : now() + 10 * 365 * 86400;
  return { token, expires, ig_user_id: String(ig.id), oauth_uid: String(me.id || ''), username: ig.username || '', picture: ig.profile_picture_url || '' };
}

// Instagram login: code -> short-lived token -> 60-day token -> profile.
export async function exchangeCode(env, code, redirectUri) {
  if (unified(env)) return exchangeUnified(env, code, redirectUri);
  const form = new URLSearchParams({ client_id: env.IG_APP_ID, client_secret: env.IG_APP_SECRET, grant_type: 'authorization_code', redirect_uri: redirectUri, code });
  const r = await fetch(`${api(env)}/oauth/access_token`, { method: 'POST', body: form });
  const d = await getJson(r);
  const short = d.access_token ? d : d.data?.[0];
  if (!r.ok || !short?.access_token) { log({ level: 'warn', msg: 'ig code exchange failed', status: r.status, e: d.error_message || d.error?.message }); throw new HttpError(400, 'Instagram did not accept the sign-in. Please try connecting again.'); }
  const granted = String(short.permissions || SCOPES);
  for (const s of ['instagram_business_manage_messages', 'instagram_business_manage_comments']) {
    if (!granted.includes(s)) throw new HttpError(400, 'Please allow Jawab to manage your messages and comments, then connect again.');
  }
  const lu = new URL(`${graph(env)}/access_token`);
  lu.searchParams.set('grant_type', 'ig_exchange_token');
  lu.searchParams.set('client_secret', env.IG_APP_SECRET);
  lu.searchParams.set('access_token', short.access_token);
  const r2 = await fetch(lu);
  const d2 = await getJson(r2);
  if (!r2.ok || !d2.access_token) throw new HttpError(400, 'Instagram did not give a lasting sign-in. Please try connecting again.');
  const me = await call(env, d2.access_token, 'GET', '/me', { fields: 'user_id,username,profile_picture_url,account_type' });
  if (!me.user_id) throw new HttpError(400, 'Could not read your Instagram account');
  return { token: d2.access_token, expires: now() + (Number(d2.expires_in) || 60 * 86400), ig_user_id: String(me.user_id), oauth_uid: String(short.user_id || ''), username: me.username || '', picture: me.profile_picture_url || '' };
}

export async function call(env, token, method, path, params = {}, host) {
  const u = new URL(`${host || graph(env)}/${VER}${path}`);
  const init = { method, headers: { authorization: `Bearer ${token}` } };
  if (method === 'GET') for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  else { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(params); }
  const r = await fetch(u, init);
  const d = await getJson(r);
  if (!r.ok || d.error) { const e = new Error(d.error?.message || `Instagram error ${r.status}`); e.code = d.error?.code; throw e; }
  return d;
}

// Ask Meta to send this account's comments and messages to our webhook.
const FIELDS = 'comments,live_comments,messages,messaging_postbacks';
export async function subscribe(env, token, igId) {
  if (!unified(env)) return call(env, token, 'POST', `/me/subscribed_apps?subscribed_fields=${FIELDS}`, {});
  // With Facebook Login (Unified login), Meta delivers Instagram DMs through the Facebook Page linked
  // to the Instagram account, so subscribe the app on that Page with the Page's own token.
  const out = { page: null, ig: null };
  try {
    const pages = await call(env, token, 'GET', '/me/accounts', { fields: 'id,access_token,instagram_business_account{id}', limit: '100' });
    const list = pages.data || [];
    const pg = list.find((x) => x.instagram_business_account?.id === String(igId)) || (list.length === 1 ? list[0] : null);
    if (!pg) out.page = `no linked page found (${list.length} pages visible)`;
    else {
      await call(env, pg.access_token || token, 'POST', `/${pg.id}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,feed`, {});
      out.page = 'subscribed';
    }
  } catch (e) { out.page = `failed: ${e.message}`; }
  try { await call(env, token, 'POST', `/${igId}/subscribed_apps?subscribed_fields=${FIELDS}`, {}); out.ig = 'subscribed'; }
  catch (e) { out.ig = `failed: ${e.message}`; }
  log({ level: out.page === 'subscribed' ? 'info' : 'warn', msg: 'webhook subscribe', page: out.page, ig: out.ig });
  return out;
}
export const sendMessage = (env, token, igUserId, payload) => call(env, token, 'POST', `/${igUserId}/messages`, payload);
// Inbox starters (Meta calls them ice breakers): up to 4 tap-to-ask questions shown when someone opens a chat.
export async function setIceBreakers(env, token, items, igId) {
  const body = items.length
    ? { platform: 'instagram', ice_breakers: [{ locale: 'default', call_to_actions: items.map((x, i) => ({ question: x.q, payload: `IB_${i}` })) }] }
    : { fields: ['ice_breakers'] };
  const method = items.length ? 'POST' : 'DELETE';
  if (!unified(env)) return call(env, token, method, '/me/messenger_profile', body);
  // Meta documents this call for Instagram-login and Page tokens, not yet for Unified-login tokens,
  // so try each documented shape in turn and keep the first one Meta accepts.
  const tries = [
    [graph(env), `/${igId}/messenger_profile?platform=instagram`],
    [graph(env), '/me/messenger_profile?platform=instagram'],
    [env.IG_API_IG || 'https://graph.instagram.com', '/me/messenger_profile'],
  ];
  let last;
  for (const [host, path] of tries) {
    try { return await call(env, token, method, path, body, host); }
    catch (e) { last = e; log({ level: 'warn', msg: 'ice breakers try failed', host, path: path.split('?')[0].replace(igId, '{ig}'), e: e.message, code: e.code }); }
  }
  throw last;
}
export const replyToComment = (env, token, commentId, message) => call(env, token, 'POST', `/${commentId}/replies`, { message });

// 60-day tokens can be refreshed once they are a day old. We refresh weekly, whenever the account is used.
export async function refresh(env, token) {
  if (unified(env)) return null; // system user tokens are not refreshed this way
  const u = new URL(`${graph(env)}/refresh_access_token`);
  u.searchParams.set('grant_type', 'ig_refresh_token');
  u.searchParams.set('access_token', token);
  const d = await getJson(await fetch(u));
  return d.access_token ? { token: d.access_token, expires: now() + (Number(d.expires_in) || 60 * 86400) } : null;
}

// ---- Token encryption at rest (AES-GCM, key derived from TOKEN_KEY or the app secret) ----
const keys = new Map();
async function aesKey(env) {
  const secret = env.TOKEN_KEY || env.IG_APP_SECRET;
  if (!secret) throw new HttpError(503, 'Instagram is not set up yet');
  if (!keys.has(secret)) {
    const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveKey']);
    keys.set(secret, await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('jawab-token-v1'), info: enc.encode('ig') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
  }
  return keys.get(secret);
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(text)));
  return `${b64(iv)}.${b64(ct)}`;
}
export async function open(env, sealed) {
  const [iv, ct] = String(sealed).split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(env), unb64(ct)));
}

// ---- Signatures ----
async function hmac(secret, data) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, typeof data === 'string' ? enc.encode(data) : data));
}
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
export function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function validWebhook(env, raw, header) {
  if (!header || !env.IG_APP_SECRET || !header.startsWith('sha256=')) return false;
  return safeEqual(header.slice(7), hex(await hmac(env.IG_APP_SECRET, raw)));
}
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
// Meta's signed_request (deauthorize and data deletion callbacks).
export async function parseSignedRequest(env, sr) {
  const [sig, payload] = String(sr || '').split('.');
  if (!sig || !payload || !env.IG_APP_SECRET) return null;
  const want = await hmac(env.IG_APP_SECRET, payload);
  if (!safeEqual(b64(want), b64(b64u(sig)))) return null;
  try { return JSON.parse(new TextDecoder().decode(b64u(payload))); } catch { return null; }
}
// Signed OAuth state: user id + expiry, so a callback can't be replayed or forged.
export async function makeState(env, userId) {
  const body = `${userId}.${now() + 600}.${crypto.randomUUID().slice(0, 8)}`;
  return `${body}.${hex(await hmac(env.IG_APP_SECRET, `state:${body}`)).slice(0, 32)}`;
}
export async function readState(env, state) {
  const parts = String(state || '').split('.');
  if (parts.length !== 4) return null;
  const body = parts.slice(0, 3).join('.');
  if (!safeEqual(parts[3], hex(await hmac(env.IG_APP_SECRET, `state:${body}`)).slice(0, 32))) return null;
  if (Number(parts[1]) < now()) return null;
  return Number(parts[0]);
}
