// A stand-in for Instagram's API so the whole flow can be tested without touching real accounts.
import http from 'node:http';
const port = Number(process.argv[2] || 9999);
export const sent = [];
let n = 0;
let m0;
const ids = { abc: '17841400000000001', other: '17841400000000002' };
http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const u = new URL(req.url, 'http://x');
  const out = (d, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
  if (u.pathname === '/sent') return out(sent);
  if (u.pathname === '/oauth/access_token') { const code = new URLSearchParams(body).get('code'); if (!ids[code]) return out({ error_message: 'bad code' }, 400); return out({ access_token: `short-${code}`, user_id: `9${ids[code].slice(-3)}`, permissions: 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments' }); }
  if (u.pathname === '/access_token') return out({ access_token: u.searchParams.get('access_token').replace('short', 'long'), expires_in: 5184000 });
  if (u.pathname === '/refresh_access_token') return out({ access_token: u.searchParams.get('access_token') + '-r', expires_in: 5184000 });
  if (u.pathname.match(/^\/v\d+\.\d+\/oauth\/access_token$/)) { const code = u.searchParams.get('code'); if (!ids[code] || u.searchParams.get('client_secret') !== 'testsecret') return out({ error: { message: 'bad code' } }, 400); return out({ access_token: `bisu-${code}`, token_type: 'bearer' }); }
  const auth = (req.headers.authorization || '').replace('Bearer ', '');
  u.pathname = u.pathname.replace(/^\/v\d+\.\d+/, '/vX');
  if (u.pathname === '/vX/me/assigned_instagram_accounts') { const code = auth.split('-')[1]; return out({ data: [{ id: ids[code], username: code === 'abc' ? 'testshop' : 'othershop' }] }); }
  if (u.pathname === '/vX/me' && auth.startsWith('bisu-')) return out({ id: `9${ids[auth.split('-')[1]].slice(-3)}` });
  if ((m0 = u.pathname.match(/^\/vX\/(\d+)\/subscribed_apps$/))) { sent.push({ type: 'subscribe', auth, fields: u.searchParams.get('subscribed_fields'), id: m0[1] }); return out({ success: true }); }
  if ((m0 = u.pathname.match(/^\/vX\/(\d+)\/messenger_profile$/))) { sent.push({ type: 'profile', method: req.method, id: m0[1], ...JSON.parse(body || '{}') }); return out({ success: true }); }
  if (u.pathname === '/vX/me') { const code = auth.split('-')[1]; return out({ user_id: ids[code], username: code === 'abc' ? 'testshop' : 'othershop' }); }
  if (u.pathname === '/vX/me/subscribed_apps') { sent.push({ type: 'subscribe', auth, fields: u.searchParams.get('subscribed_fields') }); return out({ success: true }); }
  let m;
  if ((m = u.pathname.match(/^\/vX\/(\d+)\/messages$/))) { const d = JSON.parse(body); sent.push({ type: 'dm', from: m[1], auth, ...d }); return out({ recipient_id: '1', message_id: `mid.${++n}` }); }
  if ((m = u.pathname.match(/^\/vX\/([\w.]+)\/replies$/))) { sent.push({ type: 'reply', comment: m[1], ...JSON.parse(body) }); return out({ id: 'r1' }); }
  if (u.pathname === '/vX/me/messenger_profile') { sent.push({ type: 'profile', method: req.method, ...JSON.parse(body || '{}') }); return out({ success: true }); }
  out({ error: { message: 'unknown ' + u.pathname } }, 404);
}).listen(port, '127.0.0.1');
console.log('fake instagram on', port);
