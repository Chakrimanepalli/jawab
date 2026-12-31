// The bot: keyword comments get one private DM; DMs get a keyword answer or a short AI reply from the owner's facts.
// Every account starts switched off. BOT_LIVE must be "1" on the Worker before anything is sent to Instagram.
import { now, log } from './core.js';
import { open, seal, sendMessage, replyToComment, refresh, validWebhook } from './ig.js';

export const BOT_QUESTION = /\b(are|r)\s*(you|u)\s+(a\s+)?(bot|robot|ai|human|real|person|machine)\b|\bis\s+this\s+(a\s+)?(bot|ai|automated|real person)\b|\b(talking|chatting|speaking)\s+(to|with)\s+(a\s+)?(bot|ai|human|real person)\b/i;
export const DEFAULT_BOT_ANSWER = "I'm an automated assistant for this account. The owner reads these chats too.";
export const DEFAULT_FALLBACK = 'Good question! Let me check and get back to you here.';
const MODEL = '@cf/meta/llama-3.1-8b-instruct-fast'; // plain llama-3.1-8b-instruct was retired by Cloudflare on 2026-05-30; -fast stays active

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function matchRule(rules, text, mediaId) {
  const t = String(text || '').toLowerCase();
  return rules.find((r) => r.active && new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(r.keyword)}([^\\p{L}\\p{N}]|$)`, 'u').test(t) && (!r.media_id || r.media_id === mediaId));
}

// Marks: returns true the first time a key is seen.
export async function firstTime(env, k, v = '1') {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO marks (k, v, at) VALUES (?, ?, ?)').bind(k, v, now()).run();
  return r.meta.changes > 0;
}
const getMark = (env, k) => env.DB.prepare('SELECT v, at FROM marks WHERE k = ?').bind(k).first();
const setMark = (env, k, v = '1') => env.DB.prepare('INSERT INTO marks (k, v, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at').bind(k, v, now()).run();

export async function handleWebhook(req, env, ctx, plans) {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    // Trim both sides: a token pasted from a terminal often carries a newline or space.
    const want = String(env.IG_VERIFY_TOKEN || '').trim();
    const got = String(url.searchParams.get('hub.verify_token') || '').trim();
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && want && got === want;
    return ok ? new Response(url.searchParams.get('hub.challenge') || '') : new Response('forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const raw = await req.text();
  if (raw.length > 200000) return new Response('too large', { status: 413 });
  if (!(await validWebhook(env, raw, req.headers.get('x-hub-signature-256')))) return new Response('bad signature', { status: 401 });
  let body;
  try { body = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
  const job = handle(body, env, plans).catch((e) => log({ level: 'error', msg: 'webhook handle failed', e: e.message }));
  if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
  return new Response('EVENT_RECEIVED');
}

async function handle(body, env, plans) {
  for (const entry of body.entry || []) {
    const acct = await env.DB.prepare('SELECT a.*, u.plan, u.plan_expires FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.ig_user_id = ?').bind(String(entry.id)).first();
    if (!acct) { log({ level: 'warn', msg: 'webhook for unknown account', object: body.object, id: String(entry.id) }); continue; }
    acct.plan = acct.plan !== 'free' && acct.plan_expires > now() ? acct.plan : 'free';
    const ctx = { env, acct, limits: plans[acct.plan]?.limits || plans.free.limits, token: null };
    for (const change of entry.changes || []) if (change.field === 'comments' || change.field === 'live_comments') await onComment(ctx, change.value, change.field === 'live_comments' ? 'live' : 'comment');
    for (const event of entry.messaging || []) await onMessage(ctx, event);
  }
}

async function token(c) {
  if (c.token) return c.token;
  let t = await open(c.env, c.acct.token_enc);
  if (now() - c.acct.token_at > 7 * 86400) {
    const fresh = await refresh(c.env, t).catch(() => null);
    if (fresh) {
      t = fresh.token;
      await c.env.DB.prepare('UPDATE accounts SET token_enc = ?, token_at = ?, token_expires = ? WHERE id = ?').bind(await seal(c.env, t), now(), fresh.expires, c.acct.id).run();
    }
  }
  return (c.token = t);
}

// Monthly allowance across the owner's accounts.
async function underLimit(c, kind) {
  const since = now() - 30 * 86400;
  const r = await c.env.DB.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN e.kind = 'ai' THEN 1 ELSE 0 END) ai FROM events e JOIN accounts a ON a.id = e.account_id
    WHERE a.user_id = ? AND e.ok = 1 AND e.created_at > ?`).bind(c.acct.user_id, since).first();
  if ((r.n || 0) >= c.limits.replies) return false;
  if (kind === 'ai' && (r.ai || 0) >= c.limits.ai) return false;
  return true;
}

// Cloudflare's free AI allowance is shared by every customer, so cap AI replies per day for the whole app.
async function aiAllowed(env) {
  const cap = Number(env.AI_DAILY_CAP || 300);
  const day = Math.floor(now() / 86400) * 86400;
  const r = await env.DB.prepare('SELECT COUNT(*) n FROM events WHERE kind = ? AND ok = 1 AND created_at >= ?').bind('ai', day).first();
  return (r.n || 0) < cap;
}

async function send(c, payload, kind, who, got, text) {
  const live = c.env.BOT_LIVE === '1';
  let ok = 0, sentId = null;
  if (live) {
    try {
      if (payload.recipient.id) await setMark(c.env, `busy:${c.acct.id}:${payload.recipient.id}`);
      const r = await sendMessage(c.env, await token(c), c.acct.ig_user_id, payload);
      sentId = r.message_id || null;
      ok = 1;
      if (sentId) await setMark(c.env, `sent:${sentId}`);
    } catch (e) { log({ level: 'warn', msg: 'ig send failed', acct: c.acct.id, e: e.message }); }
  }
  await c.env.DB.prepare('INSERT INTO events (account_id, kind, who, got, sent, ok, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(c.acct.id, live ? kind : 'held', String(who || '').slice(0, 80), String(got || '').slice(0, 300), String(text).slice(0, 1000), ok, now()).run();
  return ok;
}

async function onComment(c, value, kind = 'comment') {
  if (!value?.id || !value?.text) return;
  if (!c.acct.active || c.acct.hold) return;
  if (value.from?.id && String(value.from.id) === c.acct.ig_user_id) return;
  const rules = (await c.env.DB.prepare('SELECT * FROM rules WHERE account_id = ?').bind(c.acct.id).all()).results;
  const rule = matchRule(rules, value.text, value.media?.id);
  if (!rule) return;
  if (!(await firstTime(c.env, `c:${value.id}`))) return;
  if (!(await underLimit(c, 'comment'))) return;
  const ok = await send(c, { recipient: { comment_id: value.id }, message: { text: rule.dm } }, kind, value.from?.username || value.from?.id, value.text, rule.dm);
  await c.env.DB.prepare('UPDATE rules SET hits = hits + 1 WHERE id = ?').bind(rule.id).run();
  if (ok && kind === 'comment' && rule.public_reply && c.limits.publicReply) {
    await replyToComment(c.env, await token(c), value.id, rule.public_reply).catch((e) => log({ level: 'warn', msg: 'public reply failed', e: e.message }));
  }
}

async function onMessage(c, event) {
  const userId = String(event.sender?.id || '');
  if (event.postback) return onPostback(c, event, userId);
  const msg = event.message;
  if (!msg || msg.is_deleted || msg.is_unsupported) return;
  if (msg.is_echo) {
    // The owner typed in this chat themselves: let them talk, and keep the bot out of it for 12 hours.
    const other = String(event.recipient?.id || '');
    if (!other || (msg.mid && (await getMark(c.env, `sent:${msg.mid}`)))) return;
    const busy = await getMark(c.env, `busy:${c.acct.id}:${other}`);
    if (busy && now() - busy.at < 60) return;
    await c.env.DB.prepare(`INSERT INTO convos (account_id, ig_user, paused_until, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(account_id, ig_user) DO UPDATE SET paused_until = excluded.paused_until, updated_at = excluded.updated_at`).bind(c.acct.id, other, now() + 12 * 3600, now()).run();
    return;
  }
  if (!userId || userId === c.acct.ig_user_id) return;
  if (!c.acct.active || c.acct.hold) return;
  const mention = (msg.attachments || []).some((a) => a.type === 'story_mention');
  if (mention && !msg.text) {
    if (!c.acct.mention_reply || !(await firstTime(c.env, `m:${msg.mid || `${userId}:${event.timestamp}`}`))) return;
    if (!(await underLimit(c, 'mention'))) return;
    await send(c, { recipient: { id: userId }, message: { text: c.acct.mention_reply } }, 'mention', userId, '(mentioned you in their story)', c.acct.mention_reply);
    return;
  }
  if (!msg.text) return;
  const story = !!msg.reply_to?.story;
  if (!(await firstTime(c.env, `m:${msg.mid || `${userId}:${event.timestamp}`}`))) return;
  const convo = await c.env.DB.prepare('SELECT * FROM convos WHERE account_id = ? AND ig_user = ?').bind(c.acct.id, userId).first();
  if (convo && convo.paused_until > now()) return;

  const rules = (await c.env.DB.prepare('SELECT * FROM rules WHERE account_id = ?').bind(c.acct.id).all()).results;
  const lower = msg.text.toLowerCase().trim();
  const rule = rules.find((r) => r.active && lower === r.keyword);
  let reply, kind;
  // Instagram can deliver an inbox starter tap as a plain message with the starter's text, so answer it with the saved answer.
  const starter = JSON.parse(c.acct.ice_breakers || '[]').find((i) => i && i.a && String(i.q || '').toLowerCase().trim() === lower);
  if (rule) { reply = rule.dm; kind = 'keyword'; }
  else if (starter) { reply = starter.a; kind = 'starter'; }
  else if (BOT_QUESTION.test(msg.text)) { reply = c.acct.bot_answer || DEFAULT_BOT_ANSWER; kind = 'bot_question'; }
  else if (c.acct.ai_on) {
    kind = 'ai';
    if (!(await underLimit(c, 'ai')) || !(await aiAllowed(c.env))) reply = c.acct.fallback || DEFAULT_FALLBACK, kind = 'fallback';
    else reply = await aiReply(c.env, c.acct, JSON.parse(convo?.history || '[]'), msg.text);
  }
  if (!reply) return;
  if (kind !== 'ai' && !(await underLimit(c, kind))) return;
  if (rule) await c.env.DB.prepare('UPDATE rules SET hits = hits + 1 WHERE id = ?').bind(rule.id).run();
  await send(c, { recipient: { id: userId }, message: { text: reply } }, kind, userId, story ? `(story reply) ${msg.text}` : msg.text, reply);
  const h = JSON.parse(convo?.history || '[]');
  h.push({ role: 'user', content: msg.text.slice(0, 500) }, { role: 'assistant', content: reply });
  await c.env.DB.prepare(`INSERT INTO convos (account_id, ig_user, history, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(account_id, ig_user) DO UPDATE SET history = excluded.history, updated_at = excluded.updated_at`).bind(c.acct.id, userId, JSON.stringify(h.slice(-8)), now()).run();
}

async function onPostback(c, event, userId) {
  if (!userId || userId === c.acct.ig_user_id || !c.acct.active || c.acct.hold) return;
  const m = String(event.postback.payload || '').match(/^IB_(\d)$/);
  if (!m) return;
  const items = JSON.parse(c.acct.ice_breakers || '[]');
  const item = items[Number(m[1])];
  if (!item) return;
  if (!(await firstTime(c.env, `p:${event.postback.mid || `${userId}:${event.timestamp}`}`))) return;
  let reply = item.a, kind = 'starter';
  if (!reply) {
    if (!c.acct.ai_on || !(await underLimit(c, 'ai')) || !(await aiAllowed(c.env))) reply = c.acct.fallback || DEFAULT_FALLBACK;
    else { reply = await aiReply(c.env, c.acct, [], item.q); kind = 'ai'; }
  }
  if (kind !== 'ai' && !(await underLimit(c, kind))) return;
  await send(c, { recipient: { id: userId }, message: { text: reply } }, kind, userId, `(tapped) ${item.q}`, reply);
}

export function systemPrompt(acct) {
  return [
    `You reply to Instagram DMs for ${acct.brand || acct.username || 'this account'}. Write like a friendly person texting: short (1 to 3 sentences), casual, no lists, no emojis unless they used one, and match their language (English, Hindi, Telugu, Tamil, or Hindi/Telugu typed in English letters).`,
    'Use ONLY the facts below. Never invent prices, offers, dates, links or promises. If the answer is not in the facts, say you will check and get back, and stop.',
    'If anyone asks whether they are talking to a bot, AI or a real person, say plainly that you are an automated assistant. Never claim to be human.',
    'Never ask for passwords, card numbers, OTPs, bank details or ID numbers. Do not give medical, legal or financial advice.',
    `FACTS:\n${acct.facts || '(none given)'}`,
  ].join('\n\n');
}

export async function aiReply(env, acct, history, text) {
  const fallback = acct.fallback || DEFAULT_FALLBACK;
  if (env.MOCK_AI === '1') return `AI: ${text.slice(0, 60)}`;
  if (!env.AI) return fallback;
  try {
    const out = await env.AI.run(MODEL, { messages: [{ role: 'system', content: systemPrompt(acct) }, ...history, { role: 'user', content: String(text).slice(0, 1000) }], max_tokens: 180 });
    const s = String(out?.response || out?.choices?.[0]?.message?.content || '').replace(/[\u2014\u2013]/g, ',').replace(/^["']|["']$/g, '').trim().slice(0, 900);
    return s || fallback;
  } catch (e) { log({ level: 'warn', msg: 'ai failed', e: e.message }); return fallback; }
}
