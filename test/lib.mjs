// Tiny HTTP test helper with a cookie jar. Usage: const t = client(base)
export function client(base) {
  const jar = {};
  const cookieStr = () => Object.entries(jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ');
  const results = [];
  async function req(method, path, body, extra = {}) {
    const headers = { origin: base, ...(extra.headers || {}) };
    if (cookieStr()) headers.cookie = cookieStr();
    let payload;
    if (body !== undefined && !extra.raw) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    if (extra.raw) { payload = extra.raw; }
    const r = await fetch(base + path, { method, headers, body: payload, redirect: 'manual' });
    if (!extra.noJar) for (const sc of r.headers.getSetCookie?.() || []) { const m = sc.match(/^([^=;]+)=([^;]*)/); if (m) jar[m[1]] = m[2]; }
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    return { status: r.status, data, headers: r.headers };
  }
  function check(name, cond, info = '') {
    results.push({ name, pass: !!cond });
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + JSON.stringify(info).slice(0, 300)}`);
  }
  return {
    req, check, results,
    get: (p, e) => req('GET', p, undefined, e), post: (p, b, e) => req('POST', p, b, e), patch: (p, b) => req('PATCH', p, b), put: (p, b) => req('PUT', p, b), del: (p) => req('DELETE', p),
    clearCookie() { for (const k in jar) delete jar[k]; }, get cookie() { return jar.sid || ''; },
    summary() { const f = results.filter((r) => !r.pass); console.log(`\n${results.length - f.length}/${results.length} passed`); if (f.length) process.exitCode = 1; },
  };
}

// Checks shared by all three products.
export async function commonTests(t, base, opts = {}) {
  const email = `test+${Date.now()}@example.com`;
  let r = await t.get('/');
  t.check('homepage loads', r.status === 200 && String(r.data).includes('<h1'), r.status);
  t.check('security headers set', r.headers.get('x-content-type-options') === 'nosniff', [...r.headers.keys()]);
  r = await t.get('/app');
  t.check('dashboard shell loads', r.status === 200 && String(r.data).includes('app-core.js'), r.status);
  r = await t.get('/api/me');
  t.check('dashboard API rejects logged-out user', r.status === 401, r);
  r = await t.post('/api/auth/signup', { name: 'Test', email: 'bad', password: 'short' });
  t.check('signup validates email', r.status === 400, r.data);
  r = await t.post('/api/auth/signup', { name: 'Test User', email, password: 'pw12345' });
  t.check('signup rejects short password', r.status === 400, r.data);
  r = await t.post('/api/auth/signup', { name: 'Test User', email, password: 'correct horse 1' });
  t.check('signup creates account', r.status === 201 && t.cookie, r.data);
  r = await t.get('/api/me');
  t.check('session works after signup', r.status === 200 && r.data.email === email, r.data);
  t.check('new account is on free plan', r.data.plan === 'free', r.data);
  r = await t.post('/api/auth/signup', { name: 'Again', email, password: 'correct horse 1' });
  t.check('duplicate email refused', r.status === 409, r.data);
  r = await t.post('/api/auth/logout', {});
  r = await t.get('/api/me');
  t.check('logout ends session', r.status === 401, r.status);
  r = await t.post('/api/auth/login', { email, password: 'wrong password' });
  t.check('wrong password refused', r.status === 401, r.data);
  r = await t.post('/api/auth/login', { email, password: 'correct horse 1' });
  t.check('login works', r.status === 200, r.data);
  r = await t.req('POST', '/api/me/onboarded', {}, { headers: { origin: 'https://evil.example' } });
  t.check('cross-site POST blocked', r.status === 403, r.data);
  r = await t.get('/api/billing');
  t.check('billing endpoint lists plans and usage', r.status === 200 && r.data.plans.free && Array.isArray(r.data.usage), r.data);
  r = await t.post('/api/billing/checkout', { plan: 'pro' });
  t.check('checkout answers (503 until Razorpay keys are set, else an order)', r.status === 503 || (r.status === 200 && r.data.order_id), r);
  r = await t.post('/api/billing/verify', { razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'bad' });
  t.check('fake payment signature refused', r.status === 400 || r.status === 503, r);
  r = await t.get('/api/admin/overview');
  t.check('admin API refuses normal user', r.status === 403, r.status);
  r = await t.get('/api/does-not-exist');
  t.check('unknown API path gives 404 JSON', r.status === 404 && r.data.error, r);
  return { email };
}
