/* App shell: routing, auth screens, billing, settings, admin. Product views come from window.PRODUCT. */
(() => {
  const P = window.PRODUCT;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const root = document.getElementById('root');
  let me = null, config = {};

  async function api(path, opts = {}) {
    const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
    if (opts.body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    let r;
    try { r = await fetch(path, init); } catch { throw new Error('Network error. Check your connection and try again.'); }
    const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
    if (!r.ok) { const e = new Error(data?.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
    return data;
  }
  function toast(msg) {
    let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    const d = document.createElement('div'); d.textContent = msg; t.append(d); setTimeout(() => d.remove(), 3200);
  }
  function modal(innerHtml, onMount) {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${innerHtml}</div>`;
    const close = () => bg.remove();
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
    document.body.append(bg); onMount?.(bg.firstElementChild, close);
    bg.querySelector('input,textarea,select,button')?.focus();
    return close;
  }
  const fmtDate = (ts) => ts ? new Date(ts * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const ago = (ts) => {
    if (!ts) return 'never'; const s = Math.floor(Date.now() / 1000) - ts;
    if (s < 60) return `${s}s ago`; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return `${Math.floor(s / 86400)}d ago`;
  };
  function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
  async function submitting(btn, fn) {
    const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = 'Working…';
    try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = label; }
  }
  const skeleton = (n = 3) => `<div class="card">${Array.from({ length: n }, () => '<div class="skel" style="margin:10px 0"></div>').join('')}</div>`;
  const errorBox = (e) => `<div class="alert" role="alert">${esc(e.message || e)}</div>`;

  const ctx = { api, toast, modal, esc, fmtDate, ago, formData, submitting, skeleton, errorBox, go: (h) => (location.hash = h), get me() { return me; }, get config() { return config; } };
  window.App = ctx;

  function turnstileHtml() {
    return config.turnstile_site_key ? `<div class="cf-turnstile" data-sitekey="${esc(config.turnstile_site_key)}" style="margin-bottom:14px"></div>` : '';
  }
  function loadTurnstile() {
    if (config.turnstile_site_key && !document.getElementById('ts')) {
      const s = document.createElement('script'); s.id = 'ts'; s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; s.async = true; document.head.append(s);
    } else if (window.turnstile) { document.querySelectorAll('.cf-turnstile').forEach((el) => window.turnstile.render(el)); }
  }

  function authView(mode) {
    const signup = mode === 'signup';
    root.innerHTML = `<div class="auth">
      <div class="art"><div class="row" style="gap:10px">${P.logo}<strong style="font:700 20px var(--font-display)">${esc(P.name)}</strong></div>
        <div><h2>${esc(P.authArt.title)}</h2><ul style="padding-left:18px;opacity:.9;line-height:1.9">${P.authArt.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
        <div class="small" style="opacity:.7">© ${new Date().getFullYear()} ${esc(P.name)}</div></div>
      <div class="form"><div class="box">
        <a href="/" class="row small muted" style="margin-bottom:28px">← Back to home</a>
        <h1 style="font-size:28px">${signup ? 'Create your account' : 'Welcome back'}</h1>
        <p class="muted" style="margin-top:-4px">${signup ? 'Free forever plan. No card needed.' : `Log in to ${esc(P.name)}.`}</p>
        <div id="msg"></div>
        <form id="f" novalidate>
          ${signup ? '<div class="field"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" required></div>' : ''}
          <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required></div>
          <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="8" required>${signup ? '<div class="hint">At least 8 characters.</div>' : ''}</div>
          ${signup ? turnstileHtml() : ''}
          <button class="btn btn-primary" style="width:100%" type="submit">${signup ? 'Create account' : 'Log in'}</button>
        </form>
        <a class="btn" style="width:100%;margin-top:12px;justify-content:center" href="https://c2cv.com/sso?next=${encodeURIComponent(location.origin + '/app#/app')}">Continue with your C2CV account</a>
        <p class="small muted" style="margin-top:18px">${signup ? 'Already have an account? <a href="#/login">Log in</a>' : 'New here? <a href="#/signup">Create a free account</a>'}</p>
      </div></div></div>`;
    if (signup) loadTurnstile();
    $('#f').addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = formData(e.target);
      body.turnstile = body['cf-turnstile-response'];
      await submitting(e.submitter || $('#f button'), async () => {
        try { await api(`/api/auth/${signup ? 'signup' : 'login'}`, { method: 'POST', body }); await boot('#/app'); }
        catch (er) { $('#msg').innerHTML = errorBox(er); window.turnstile?.reset(); }
      });
    });
  }

  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V21H3z"/>', list: '<path d="M4 6h16M4 12h16M4 18h16"/>', card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>', shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    inbox: '<path d="M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z"/>', code: '<path d="m8 8-5 4 5 4M16 8l5 4-5 4"/>', bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 21h4"/>',
  };
  const icon = (n) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ICONS.list}</svg>`;
  ctx.icon = icon;

  function shell(view, param) {
    const nav = [...P.nav, { id: 'billing', label: 'Plan & billing', icon: 'card' }, { id: 'settings', label: 'Settings', icon: 'gear' }];
    if (me.is_admin) nav.push({ id: 'admin', label: 'Admin', icon: 'shield' });
    root.innerHTML = `<div class="mobilebar"><button class="btn btn-ghost btn-sm" id="menu" aria-label="Open menu">☰</button>${P.logo}<strong>${esc(P.name)}</strong></div>
      <div class="shell"><nav class="side" id="side" aria-label="Main">
        <a class="logo" href="#/app">${P.logo}<span>${esc(P.name)}</span></a>
        ${nav.map((n) => `<a class="nav ${n.id === view ? 'on' : ''}" href="#/app/${n.id}">${icon(n.icon)}${esc(n.label)}</a>`).join('')}
        <div class="foot"><div style="color:var(--side-ink);font-weight:600">${esc(me.name)}</div><div class="small">${esc(me.email)}</div>
          <div class="row" style="margin-top:8px"><span class="badge">${esc(me.plan_name)}</span><a href="#" id="logout" style="color:var(--side-muted)" class="small">Log out</a></div></div>
      </nav><main class="main" id="main" tabindex="-1"></main></div>`;
    $('#menu').onclick = () => $('#side').classList.toggle('open');
    $('#logout').onclick = async (e) => { e.preventDefault(); await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); me = null; location.href = 'https://c2cv.com/api/auth/signout?next=' + encodeURIComponent(location.origin + '/'); };
    const main = $('#main');
    const views = { ...P.views, billing: billingView, settings: settingsView, admin: adminView };
    const fn = views[view] || views[P.nav[0].id];
    Promise.resolve(fn(main, ctx, param)).catch((e) => { main.innerHTML = errorBox(e); });
  }

  async function billingView(el) {
    el.innerHTML = `<div class="topbar"><h1>Plan & billing</h1></div>${skeleton()}`;
    try {
      const d = await api('/api/billing');
      const plans = Object.entries(d.plans);
      el.innerHTML = `<div class="topbar"><h1>Plan & billing</h1></div>
        <div class="card" style="margin-bottom:18px"><div class="row"><div><div class="muted small">Current plan</div><div style="font:700 22px var(--font-display)">${esc(d.plans[me.plan]?.name || 'Free')}</div>
          ${me.plan_expires && me.plan !== 'free' ? `<div class="small muted">Paid until ${fmtDate(me.plan_expires)}</div>` : ''}</div><div class="spacer"></div>
          ${d.usage.map((u) => `<div style="min-width:180px"><div class="small muted">${esc(u.label)}: ${u.used} of ${u.limit}</div><div class="progress"><i style="width:${Math.min(100, (u.used / u.limit) * 100)}%"></i></div></div>`).join('')}</div></div>
        ${d.payments_enabled ? '' : '<div class="alert info">Online payments are being set up. Paid plans will open here soon.</div>'}
        <div class="grid g3">${plans.map(([id, p]) => `<div class="card plan ${p.popular ? 'pop' : ''}">
          ${p.popular ? '<span class="badge ok" style="position:absolute;top:16px;right:16px">Most popular</span>' : ''}
          <h3>${esc(p.name)}</h3><div class="price">₹${p.price}<span class="small muted" style="font-weight:500"> /month</span></div>
          <ul>${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
          ${id === me.plan ? '<button class="btn btn-ghost" disabled style="width:100%">Current plan</button>' : p.price ? `<button class="btn btn-primary" style="width:100%" data-buy="${id}" ${d.payments_enabled ? '' : 'disabled'}>Upgrade to ${esc(p.name)}</button>` : ''}
        </div>`).join('')}</div>
        <p class="small muted" style="margin-top:16px">Plans are billed monthly through Razorpay (UPI, cards, netbanking). Each payment gives 30 days. Prices include all charges. Questions? Write to <a href="mailto:support.c2cv@gmail.com">support.c2cv@gmail.com</a>.</p>`;
      el.querySelectorAll('[data-buy]').forEach((b) => b.onclick = () => buy(b.dataset.buy, b));
    } catch (e) { el.innerHTML = errorBox(e); }
  }
  async function buy(plan, btn) {
    await submitting(btn, async () => {
      try {
        const o = await api('/api/billing/checkout', { method: 'POST', body: { plan } });
        await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the payment window')); document.head.append(s); });
        const rz = new window.Razorpay({ key: o.key_id, order_id: o.order_id, amount: o.amount, currency: o.currency, name: P.name, description: `${o.name} plan, 30 days`,
          prefill: { email: me.email, name: me.name }, theme: { color: getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() },
          handler: async (resp) => { try { await api('/api/billing/verify', { method: 'POST', body: resp }); toast('Payment received. Your plan is active.'); await boot('#/app/billing'); } catch (e) { toast(e.message); } } });
        rz.open();
      } catch (e) { toast(e.message); }
    });
  }
  function settingsView(el) {
    el.innerHTML = `<div class="topbar"><h1>Settings</h1></div><div class="grid g2">
      <form class="card" id="pf"><h3>Profile</h3><p class="muted small">Your name shows on emails and invoices.</p>
        <div class="field"><label for="sn">Name</label><input id="sn" name="name" value="${esc(me.name)}" required maxlength="80"></div>
        <div class="field"><label>Email</label><input value="${esc(me.email)}" disabled></div><button class="btn btn-primary">Save</button></form>
      <form class="card" id="pw"><h3>Password</h3><p class="muted small">Changing it signs out your other devices.</p>
        <div class="field"><label for="cp">Current password</label><input id="cp" name="current" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="np">New password</label><input id="np" name="password" type="password" minlength="8" autocomplete="new-password" required></div><button class="btn btn-primary">Change password</button></form>
      ${P.settingsExtra ? P.settingsExtra(ctx) : ''}
      <div class="card"><h3>Delete account</h3><p class="muted small">Removes your account and all its data for good.</p><button class="btn btn-danger" id="del">Delete my account</button></div></div>`;
    $('#pf').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/me', { method: 'PATCH', body: formData(e.target) }); toast('Saved'); await refreshMe(); } catch (er) { toast(er.message); } };
    $('#pw').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/me/password', { method: 'POST', body: formData(e.target) }); toast('Password changed'); e.target.reset(); } catch (er) { toast(er.message); } };
    $('#del').onclick = () => modal(`<h3>Delete your account?</h3><p class="muted">This can't be undone. Type DELETE to confirm.</p><input id="dc" aria-label="Type DELETE"><div class="row" style="margin-top:16px;justify-content:flex-end"><button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger" id="dgo">Delete</button></div>`,
      (m, close) => { $('#dgo', m).onclick = async () => { if ($('#dc', m).value !== 'DELETE') return toast('Type DELETE to confirm'); await api('/api/me', { method: 'DELETE' }); close(); location.href = '/'; }; });
    P.settingsMount?.(el, ctx);
  }
  async function adminView(el) {
    el.innerHTML = `<div class="topbar"><h1>Admin</h1></div>${skeleton()}`;
    try {
      const d = await api('/api/admin/overview');
      el.innerHTML = `<div class="topbar"><h1>Admin</h1></div>
        <div class="grid g4" style="margin-bottom:18px">${d.stats.map((s) => `<div class="card stat"><div class="k">${esc(s.label)}</div><div class="v">${esc(s.value)}</div></div>`).join('')}</div>
        <div class="card"><h3>Latest users</h3><div class="table-wrap"><table class="t"><thead><tr><th>User</th><th>Plan</th><th>Joined</th><th></th></tr></thead><tbody>
        ${d.users.map((u) => `<tr><td><strong>${esc(u.name)}</strong><div class="small muted">${esc(u.email)}</div></td><td><span class="badge">${esc(u.plan)}</span></td><td class="small">${fmtDate(u.created_at)}</td>
          <td><select data-u="${u.id}" aria-label="Plan for ${esc(u.email)}">${Object.keys(d.plans).map((p) => `<option ${p === u.plan ? 'selected' : ''}>${p}</option>`).join('')}</select></td></tr>`).join('')}
        </tbody></table></div></div>`;
      el.querySelectorAll('select[data-u]').forEach((s) => s.onchange = async () => { try { await api(`/api/admin/users/${s.dataset.u}`, { method: 'PATCH', body: { plan: s.value } }); toast('Plan updated'); } catch (e) { toast(e.message); } });
    } catch (e) { el.innerHTML = errorBox(e); }
  }

  async function refreshMe() { me = await api('/api/me'); return me; }
  async function boot(target) {
    if (target) history.replaceState(null, '', target);
    const h = location.hash || '#/app';
    const [, area, view, param] = h.split('/');
    if (area === 'login' || area === 'signup') {
      try { await refreshMe(); location.hash = '#/app'; return; } catch { return authView(area); }
    }
    try { await refreshMe(); } catch (e) { if (e.status === 401) { location.hash = '#/login'; return; } root.innerHTML = `<div class="main">${errorBox(e)}</div>`; return; }
    shell(view, param);
  }
  window.addEventListener('hashchange', () => boot());
  api('/api/config').then((c) => { config = c; }).catch(() => {}).finally(() => boot());
})();
