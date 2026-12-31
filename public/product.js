window.PRODUCT = {
  name: 'Jawab',
  logo: '<img src="/favicon.svg" width="28" height="28" alt="">',
  authArt: { title: 'Instagram DMs that answer themselves.', points: ['Comment a keyword, get the link in DMs', 'AI replies from your own facts, never pretending to be human', 'Pauses the moment you reply yourself'] },
  nav: [
    { id: 'overview', label: 'Overview', icon: 'home' },
    { id: 'accounts', label: 'Instagram', icon: 'list' },
    { id: 'rules', label: 'Keyword rules', icon: 'list' },
    { id: 'activity', label: 'Activity', icon: 'list' },
  ],
  views: {},
};
(() => {
  const V = window.PRODUCT.views;
  const KIND = { comment: 'Comment → DM', live: 'Live comment → DM', mention: 'Story mention reply', starter: 'Inbox starter answer', keyword: 'Keyword DM', ai: 'AI reply', bot_question: 'Said it is automated', fallback: 'Fallback reply', held: 'Not sent (sending paused)' };
  const NOTE = {
    connected: ['ok', 'Instagram connected. Add a keyword rule, then switch the bot on.'],
    denied: ['warn', 'You cancelled the Instagram sign-in. Nothing was connected.'],
    expired: ['warn', 'That sign-in link expired. Please press Connect again.'],
    taken: ['bad', 'That Instagram account is already connected to another Jawab account.'],
    limit: ['warn', 'Your plan has no room for another Instagram account. Upgrade to connect more.'],
    failed: ['bad', 'Instagram did not finish the connection. Please try again, and allow messages and comments.'],
  };
  const first = async (A) => (await A.api('/api/accounts')).accounts;
  const liveNote = (d) => (d.live ? '' : '<div class="card" style="margin-bottom:16px;background:var(--warn-bg);border-color:transparent"><strong>Sending is paused for now.</strong> <span class="small">Jawab is finishing Meta approval. Your rules work, and the Activity page shows what would have been sent.</span></div>');

  async function connect(A, reconnect) {
    try { const r = await A.api('/api/ig/connect', { method: 'POST', body: { reconnect: !!reconnect } }); location.href = r.url; }
    catch (e) { A.toast(e.message); }
  }

  V.overview = async (el, A) => {
    el.innerHTML = `<div class="topbar"><h1>Overview</h1></div>${A.skeleton(4)}`;
    const d = await A.api('/api/overview');
    const a = d.accounts[0];
    const steps = [
      { label: 'Connect your Instagram professional account', done: !!a, href: '#/app/accounts' },
      { label: 'Add a keyword rule, like LINK', done: d.rules > 0, href: '#/app/rules' },
      { label: 'Add facts for AI replies (prices, timings, links)', done: !!a?.facts, href: '#/app/accounts' },
      { label: 'Switch the bot on', done: !!a?.active, href: '#/app/accounts' },
    ];
    const n = steps.filter((s) => s.done).length;
    const days = Array.from({ length: 14 }, (_, i) => { const dt = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10); return { d: dt, c: d.days.find((x) => x.d === dt)?.c || 0 }; });
    const max = Math.max(1, ...days.map((x) => x.c));
    el.innerHTML = `<div class="topbar"><h1>Hi ${A.esc(A.me.name.split(' ')[0])}</h1></div>${liveNote(d)}
      ${n < 4 ? `<div class="card" style="margin-bottom:18px"><div class="row"><h3 style="margin:0">Get set up</h3><span class="muted small">${n} of 4 done</span></div><div class="progress" style="margin:12px 0"><i style="width:${(n / 4) * 100}%"></i></div>
        ${steps.map((s) => `<a class="check ${s.done ? 'done' : ''}" href="${s.href}" style="color:inherit;text-decoration:none"><span class="box">${s.done ? '✓' : ''}</span><span>${s.label}</span></a>`).join('')}</div>` : ''}
      <div class="grid g4" style="margin-bottom:18px">
        <div class="card stat"><div class="k">Accounts</div><div class="v">${d.accounts.length}</div></div>
        <div class="card stat"><div class="k">Keyword rules</div><div class="v">${d.rules}</div></div>
        <div class="card stat"><div class="k">DMs sent (30 days)</div><div class="v">${d.usage.replies}<span class="small muted"> / ${d.limits.replies}</span></div></div>
        <div class="card stat"><div class="k">AI replies (30 days)</div><div class="v">${d.usage.ai}<span class="small muted"> / ${d.limits.ai}</span></div></div></div>
      <div class="card"><h3>DMs sent per day</h3><svg viewBox="0 0 280 110" width="100%" height="140" role="img" aria-label="DMs sent per day">${days.map((x, i) => `<rect x="${i * 20 + 3}" y="${100 - (x.c / max) * 90}" width="14" height="${Math.max(2, (x.c / max) * 90)}" rx="3" fill="${x.c ? 'var(--brand)' : 'var(--line)'}"><title>${x.d}: ${x.c}</title></rect>`).join('')}</svg></div>`;
  };

  V.accounts = async (el, A, param) => {
    el.innerHTML = `<div class="topbar"><h1>Instagram</h1></div>${A.skeleton()}`;
    const d = await A.api('/api/accounts');
    const note = NOTE[param];
    el.innerHTML = `<div class="topbar"><h1>Instagram</h1><span class="badge">${d.accounts.length} of ${d.limits.accounts}</span><div class="spacer"></div>${d.ig_ready && d.accounts.length && d.accounts.length < d.limits.accounts ? '<button class="btn btn-primary" id="cn">Connect Instagram</button>' : ''}</div>
      ${note ? `<div class="card" style="margin-bottom:16px"><span class="badge ${note[0]}">${note[0] === 'ok' ? 'Done' : 'Heads up'}</span> ${note[1]}</div>` : ''}${liveNote(d)}
      ${d.accounts.length ? d.accounts.map((a) => `<div class="card" style="margin-bottom:16px" data-a="${a.id}">
        <div class="row">${a.picture ? `<img src="${A.esc(a.picture)}" width="44" height="44" style="border-radius:50%" alt="">` : ''}<div><strong>@${A.esc(a.username)}</strong><div class="small muted">${a.needs_reconnect ? '<span class="badge bad">Sign-in expired</span>' : a.active ? (a.hold ? '<span class="badge warn">On hold</span>' : '<span class="badge ok">Bot on</span>') : '<span class="badge">Bot off</span>'}</div></div>
          <span class="spacer"></span>${a.needs_reconnect ? '<button class="btn btn-primary btn-sm" data-rc>Reconnect</button>' : ''}<button class="btn btn-sm ${a.active ? 'btn-ghost' : 'btn-primary'}" data-on>${a.active ? 'Switch off' : 'Switch bot on'}</button>${a.active ? `<button class="btn btn-ghost btn-sm" data-hold>${a.hold ? 'Resume' : 'Hold'}</button>` : ''}</div>
        <form data-f style="margin-top:16px">
          <div class="field"><label>Name the bot uses for you</label><input name="brand" maxlength="80" value="${A.esc(a.brand)}" placeholder="Priya's Bakery"></div>
          <div class="field"><label>Facts for AI replies</label><textarea name="facts" rows="6" maxlength="6000" placeholder="We deliver in Hyderabad only. Cakes from ₹450. Order at least 2 days ahead. Menu: https://...">${A.esc(a.facts)}</textarea><div class="hint">The AI uses only these facts. If a question isn't covered, it sends your fallback line.</div></div>
          <label class="row" style="font-weight:500"><input type="checkbox" name="ai_on" ${a.ai_on ? 'checked' : ''} style="width:auto"> Answer other DMs with AI</label>
          <div class="field" style="margin-top:12px"><label>Fallback line</label><input name="fallback" maxlength="300" value="${A.esc(a.fallback)}" placeholder="Good question! Let me check and get back to you here."></div>
          <div class="field"><label>Answer to "are you a bot?"</label><input name="bot_answer" maxlength="300" value="${A.esc(a.bot_answer)}" placeholder="I'm an automated assistant for this account. The owner reads these chats too."><div class="hint">Must say it is automated. Jawab never claims to be a person.</div></div>
          <div class="field"><label>Reply when someone mentions you in their story</label><input name="mention_reply" maxlength="500" value="${A.esc(a.mention_reply)}" placeholder="Thank you so much for the shoutout! 💜"><div class="hint">Leave empty to stay quiet. Replies to your own stories are answered like any DM.</div></div>
          <div class="row"><button class="btn btn-danger btn-sm" type="button" data-del>Disconnect</button><span class="spacer"></span><button class="btn btn-ghost" type="button" data-try>Try a message</button><button class="btn btn-primary">Save</button></div>
        </form>
        <form data-ib style="margin-top:20px;border-top:1px solid var(--line);padding-top:16px"><h3 style="margin:0 0 4px">Inbox starters</h3><p class="small muted" style="margin:0 0 12px">Up to 4 questions people can tap when they open a chat with you. Leave an answer empty to let AI answer from your facts.</p>
          ${[0, 1, 2, 3].map((i) => `<div class="grid g2" style="margin-bottom:8px"><input name="q${i}" maxlength="80" value="${A.esc(a.ice_breakers[i]?.q || '')}" placeholder="${['What are your prices?', 'Do you deliver to my city?', 'How do I order?', 'Is COD available?'][i]}"><input name="a${i}" maxlength="1000" value="${A.esc(a.ice_breakers[i]?.a || '')}" placeholder="Answer (optional)"></div>`).join('')}
          <div class="row"><span class="spacer"></span><button class="btn btn-ghost">Save inbox starters</button></div></form></div>`).join('')
      : `<div class="empty"><h3>Connect your Instagram</h3><p>You need a professional (Business or Creator) account. You sign in on Instagram itself; Jawab never sees your password.</p><p class="small">In the Instagram app, turn on Settings › Messages and story replies › Message controls › Connected tools › Allow access to messages.</p>${d.ig_ready ? '<button class="btn btn-primary" id="cn2">Connect Instagram</button>' : '<p class="badge warn">Instagram connect opens soon</p>'}</div>`}`;
    el.querySelector('#cn')?.addEventListener('click', () => connect(A));
    el.querySelector('#cn2')?.addEventListener('click', () => connect(A));
    for (const card of el.querySelectorAll('[data-a]')) {
      const id = card.dataset.a, a = d.accounts.find((x) => String(x.id) === id);
      const save = async (body, msg) => { try { await A.api(`/api/accounts/${id}`, { method: 'PATCH', body }); A.toast(msg); V.accounts(el, A); } catch (e) { A.toast(e.message); } };
      card.querySelector('[data-rc]')?.addEventListener('click', () => connect(A, true));
      card.querySelector('[data-on]').onclick = () => save({ active: !a.active, hold: false }, a.active ? 'Bot switched off' : 'Bot switched on');
      card.querySelector('[data-hold]')?.addEventListener('click', () => save({ hold: !a.hold }, a.hold ? 'Bot resumed' : 'Bot on hold'));
      card.querySelector('[data-f]').onsubmit = (e) => { e.preventDefault(); const b = A.formData(e.target); b.ai_on = !!b.ai_on; save(b, 'Saved'); };
      card.querySelector('[data-ib]').onsubmit = async (e) => { e.preventDefault(); const f = A.formData(e.target); const items = [0, 1, 2, 3].map((i) => ({ q: f[`q${i}`] || '', a: f[`a${i}`] || '' })).filter((x) => x.q.trim());
        try { await A.api(`/api/accounts/${id}/ice-breakers`, { method: 'PUT', body: { items } }); A.toast(items.length ? 'Inbox starters are on your Instagram' : 'Inbox starters removed'); } catch (er) { A.toast(er.message); } };
      card.querySelector('[data-del]').onclick = async () => { if (!confirm(`Disconnect @${a.username}? Its rules and history are deleted.`)) return; await A.api(`/api/accounts/${id}`, { method: 'DELETE' }); A.toast('Disconnected'); V.accounts(el, A); };
      card.querySelector('[data-try]').onclick = () => A.modal(`<h3>Try a message</h3><p class="small muted">Nothing is sent to Instagram.</p><form id="tf"><div class="field"><label>It arrives as</label><select name="kind"><option value="dm">A DM</option><option value="comment">A comment</option></select></div><div class="field"><label>Message</label><input name="text" required maxlength="1000" placeholder="price?"></div><div id="to"></div><div class="row"><span class="spacer"></span><button type="button" class="btn btn-ghost" data-close>Close</button><button class="btn btn-primary">Try</button></div></form>`, (m) => {
        m.querySelector('#tf').onsubmit = async (e) => { e.preventDefault(); const out = m.querySelector('#to'); out.innerHTML = '<p class="muted small">Thinking…</p>';
          try { const r = await A.api(`/api/accounts/${id}/try`, { method: 'POST', body: A.formData(e.target) }); out.innerHTML = `<div class="card" style="margin-bottom:12px;background:var(--surface-2)">${r.reply ? `<p style="margin:0 0 6px">${A.esc(r.reply)}</p>` : ''}${r.public_reply ? `<p class="small" style="margin:0 0 6px">Public reply: ${A.esc(r.public_reply)}</p>` : ''}<p class="small muted" style="margin:0">${A.esc(r.why)}</p></div>`; }
          catch (er) { out.innerHTML = A.errorBox(er); } };
      });
    }
  };

  function ruleModal(A, acc, r, pro, done) {
    A.modal(`<h3>${r ? 'Edit rule' : 'New keyword rule'}</h3><div id="rm"></div><form id="rf">
      <div class="field"><label for="rk">Keyword</label><input id="rk" name="keyword" required maxlength="40" value="${A.esc(r?.keyword || '')}" placeholder="link"><div class="hint">A comment containing this word gets your DM. A DM that is exactly this word gets it too.</div></div>
      <div class="field"><label for="rd">DM to send</label><textarea id="rd" name="dm" required rows="4" maxlength="1000" placeholder="Hey! Here's the link: https://...">${A.esc(r?.dm || '')}</textarea></div>
      <div class="field"><label for="rp">Public reply under the comment${pro ? '' : ' (Pro)'}</label><input id="rp" name="public_reply" maxlength="200" value="${A.esc(r?.public_reply || '')}" placeholder="Sent you a DM!" ${pro ? '' : 'disabled'}></div>
      <div class="field"><label for="rmid">Only on this post or reel (media ID)${pro ? '' : ' (Pro)'}</label><input id="rmid" name="media_id" maxlength="40" value="${A.esc(r?.media_id || '')}" placeholder="Leave empty for every post" ${pro ? '' : 'disabled'}></div>
      ${r ? `<label class="row" style="font-weight:500"><input type="checkbox" name="active" ${r.active ? 'checked' : ''} style="width:auto"> Rule is on</label>` : ''}
      <div class="row" style="margin-top:16px">${r ? '<button type="button" class="btn btn-danger" id="rdel">Delete</button>' : ''}<span class="spacer"></span><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">${r ? 'Save' : 'Add rule'}</button></div></form>`, (m, close) => {
      m.querySelector('#rf').onsubmit = async (e) => {
        e.preventDefault(); const b = A.formData(e.target); if (r) b.active = !!b.active; if (!pro) { delete b.public_reply; delete b.media_id; }
        try { await A.api(r ? `/api/rules/${r.id}` : `/api/accounts/${acc.id}/rules`, { method: r ? 'PATCH' : 'POST', body: b }); close(); A.toast(r ? 'Saved' : 'Rule added'); done(); }
        catch (er) { m.querySelector('#rm').innerHTML = A.errorBox(er); }
      };
      m.querySelector('#rdel')?.addEventListener('click', async () => { if (!confirm('Delete this rule?')) return; await A.api(`/api/rules/${r.id}`, { method: 'DELETE' }); close(); A.toast('Rule deleted'); done(); });
    });
  }

  V.rules = async (el, A) => {
    el.innerHTML = `<div class="topbar"><h1>Keyword rules</h1></div>${A.skeleton()}`;
    const accs = await first(A);
    if (!accs.length) { el.innerHTML = '<div class="topbar"><h1>Keyword rules</h1></div><div class="empty"><h3>Connect Instagram first</h3><p>Rules belong to an Instagram account.</p><a class="btn btn-primary" href="#/app/accounts">Connect Instagram</a></div>'; return; }
    const parts = await Promise.all(accs.map(async (a) => ({ a, ...(await A.api(`/api/accounts/${a.id}/rules`)) })));
    const pro = A.me.plan !== 'free';
    el.innerHTML = `<div class="topbar"><h1>Keyword rules</h1></div>${parts.map(({ a, rules }) => `<div class="card" style="margin-bottom:16px;padding:0"><div class="row" style="padding:16px 18px"><strong>@${A.esc(a.username)}</strong><span class="spacer"></span><button class="btn btn-primary btn-sm" data-new="${a.id}">+ New rule</button></div>
      ${rules.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Keyword</th><th>DM</th><th>Used</th><th></th></tr></thead><tbody>${rules.map((r) => `<tr><td><span class="badge ${r.active ? 'ok' : ''}">${A.esc(r.keyword.toUpperCase())}</span></td><td class="small">${A.esc(r.dm.slice(0, 90))}${r.dm.length > 90 ? '…' : ''}</td><td>${r.hits}</td><td style="text-align:right"><button class="btn btn-ghost btn-sm" data-edit="${r.id}" data-acc="${a.id}">Edit</button></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted" style="padding:0 18px 18px">No rules yet. Try LINK, PRICE or MENU, and say "Comment LINK" in your next reel.</p>'}</div>`).join('')}`;
    const re = () => V.rules(el, A);
    el.querySelectorAll('[data-new]').forEach((b) => b.onclick = () => ruleModal(A, accs.find((x) => String(x.id) === b.dataset.new), null, pro, re));
    el.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => { const p = parts.find((x) => String(x.a.id) === b.dataset.acc); ruleModal(A, p.a, p.rules.find((r) => String(r.id) === b.dataset.edit), pro, re); });
  };

  V.activity = async (el, A) => {
    el.innerHTML = `<div class="topbar"><h1>Activity</h1></div>${A.skeleton()}`;
    const accs = await first(A);
    if (!accs.length) { el.innerHTML = '<div class="topbar"><h1>Activity</h1></div><div class="empty"><h3>Nothing yet</h3><p>Connect Instagram to see every DM the bot sends.</p></div>'; return; }
    const parts = await Promise.all(accs.map(async (a) => ({ a, ...(await A.api(`/api/accounts/${a.id}/events`)) })));
    el.innerHTML = `<div class="topbar"><h1>Activity</h1><span class="muted small">Last 100 per account</span></div>${parts.map(({ a, events }) => `<div class="card" style="margin-bottom:16px;padding:0"><div style="padding:16px 18px"><strong>@${A.esc(a.username)}</strong></div>
      ${events.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>When</th><th>What</th><th>They wrote</th><th>Bot sent</th></tr></thead><tbody>${events.map((e) => `<tr><td class="small muted">${A.ago(e.created_at)}</td><td><span class="badge ${e.ok ? 'ok' : e.kind === 'held' ? 'warn' : 'bad'}">${KIND[e.kind] || A.esc(e.kind)}${e.ok || e.kind === 'held' ? '' : ' · failed'}</span></td><td class="small">${A.esc(e.got)}</td><td class="small">${A.esc(e.sent)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="padding:0 18px 18px">No messages yet.</p>'}</div>`).join('')}`;
  };
})();
