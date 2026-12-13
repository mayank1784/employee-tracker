// Jainco Work Tracker — frontend (vanilla JS, no build step)
'use strict';

const S = { cfg: null, me: null, tab: null, ql: { platform: null, account: null, category: null, mode: 'quick' },
  taskFilter: 'open', logRange: 'today', dashRange: 'today', tick: null, aiPreview: null };

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IST = 330 * 60000;
const today = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const fmtDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const istDayOf = (iso) => new Date(Date.parse(iso) + IST).toISOString().slice(0, 10);
const fmtMin = (m) => { m = Math.round(m || 0); const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h ${r ? r + 'm' : ''}`.trim() : `${r}m`; };
const STATUS_LABEL = { todo: 'Shuru nahi', in_progress: 'Chal raha', blocked: 'Atka hua', done: 'Done' };
const PRIO_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
const options = (list, sel, empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') +
  list.map((v) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
const statusOptions = (sel) => Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v}</option>`).join('');

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  let d = null;
  try { d = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 401 && S.me) { S.me = null; render(); }
    throw new Error(d?.error || 'Error ' + r.status);
  }
  return d;
}

function toast(msg, err) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? 4500 : 2500);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

function modal(html, mount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  const close = () => bg.remove();
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
  document.body.appendChild(bg);
  mount && mount($('.modal', bg), close);
  const first = $('input,textarea,select', bg); first && first.focus();
  return close;
}

function chips(name, list, sel) {
  return `<div class="chips" data-chips="${name}">${list.map((v) =>
    `<button type="button" class="chip ${v === sel ? 'on' : ''}" data-val="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
}
function bindChips(root, onPick) {
  $$('[data-chips]', root).forEach((g) => g.addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    $$('.chip', g).forEach((c) => c.classList.toggle('on', c === b));
    onPick(g.dataset.chips, b.dataset.val);
  }));
}

// ---------- boot ----------
async function boot() {
  try {
    S.cfg = await api('/config');
    if (!S.cfg.needsSetup) { try { S.me = await api('/me'); } catch { S.me = null; } }
  } catch (e) {
    $('#app').innerHTML = `<div class="center"><div class="card">Server se connect nahi ho paya: ${esc(e.message)}</div></div>`;
    return;
  }
  render();
}

function render() {
  clearInterval(S.tick);
  if (S.cfg.needsSetup) return renderSetup();
  if (!S.me) return renderLogin();
  if (!S.tab) S.tab = S.me.role === 'owner' ? 'dash' : 'today';
  renderShell();
}

// ---------- setup ----------
function renderSetup() {
  $('#app').innerHTML = `<div class="center"><div class="card login">
    <h1>Pehli baar setup</h1><p>Aapka aur employee ka naam + PIN set karo</p>
    <form id="setup" style="text-align:left">
      <label class="f">Aapka naam (owner)</label><input type="text" name="ownerName" value="Mayank" required>
      <label class="f">Aapka PIN (4–8 digit)</label><input type="password" inputmode="numeric" name="ownerPin" required>
      <label class="f">Employee ka naam</label><input type="text" name="employeeName" required>
      <label class="f">Employee ka PIN (4–8 digit)</label><input type="password" inputmode="numeric" name="employeePin" required>
      <div class="spacer"></div><button class="btn primary" style="width:100%">Setup karo</button>
    </form></div></div>`;
  $('#setup').onsubmit = guard(async (e) => {
    e.preventDefault();
    await api('/setup', { body: Object.fromEntries(new FormData(e.target)) });
    S.cfg.needsSetup = false;
    toast('Setup ho gaya. Ab login karo.');
    render();
  });
}

// ---------- login ----------
async function renderLogin() {
  const users = await api('/users/public');
  let sel = users.find((u) => u.role === 'employee')?.id || users[0]?.id;
  $('#app').innerHTML = `<div class="center"><div class="card login">
    <h1>Jainco Work Tracker</h1><p>Apna naam chuno aur PIN daalo</p>
    <div class="users">${users.map((u) => `<button class="user ${u.id === sel ? 'on' : ''}" data-id="${u.id}">${esc(u.name)}<small>${u.role === 'owner' ? 'Owner' : 'Employee'}</small></button>`).join('')}</div>
    <form id="login"><input class="pin" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN" maxlength="8" required>
    <div class="spacer"></div><button class="btn primary" style="width:100%">Login</button></form></div></div>`;
  $('.users').onclick = (e) => {
    const b = e.target.closest('.user'); if (!b) return;
    sel = Number(b.dataset.id);
    $$('.user').forEach((x) => x.classList.toggle('on', x === b));
    $('.pin').focus();
  };
  $('.pin').focus();
  $('#login').onsubmit = guard(async (e) => {
    e.preventDefault();
    S.me = await api('/login', { body: { userId: sel, pin: $('.pin').value } });
    S.tab = null;
    render();
  });
}

// ---------- shell ----------
function renderShell() {
  const tabs = S.me.role === 'owner'
    ? [['dash', 'Dashboard'], ['tasks', 'Tasks'], ['logs', 'Logs'], ['settings', 'Settings']]
    : [['today', 'Aaj'], ['tasks', 'Tasks'], ['logs', 'Mera log']];
  $('#app').innerHTML = `<header class="topbar">
      <div class="brand">Jainco Work Tracker<small>Kaam ki visibility</small></div>
      <nav class="tabs">${tabs.map(([k, v]) => `<button class="tab ${k === S.tab ? 'active' : ''}" data-tab="${k}">${v}</button>`).join('')}</nav>
      <div class="who">${esc(S.me.name)}
        ${S.me.role !== 'owner' ? '<button class="btn small ghost" id="mypin">PIN badlo</button>' : ''}
        <button class="btn small" id="logout">Logout</button></div>
    </header><main id="view"><div class="muted">Load ho raha hai…</div></main>`;
  $('.tabs').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { S.tab = b.dataset.tab; render(); } };
  $('#logout').onclick = guard(async () => { await api('/logout', { body: {} }); S.me = null; render(); });
  const mp = $('#mypin'); if (mp) mp.onclick = () => changePin(S.me.id, 'Apna naya PIN');
  const views = { today: viewToday, tasks: viewTasks, logs: viewLogs, dash: viewDash, settings: viewSettings };
  guard(views[S.tab])();
}
const view = () => $('#view');

function changePin(userId, title) {
  modal(`<h2>${esc(title)}</h2><label class="f">Naya PIN (4–8 digit)</label>
    <input type="password" inputmode="numeric" id="np" maxlength="8"><div class="actions">
    <button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Save</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-ok]', m).onclick = guard(async () => { await api('/users/' + userId, { method: 'PATCH', body: { pin: $('#np', m).value } }); close(); toast('PIN badal gaya'); });
  });
}

// ---------- AAJ (employee home) ----------
async function viewToday() {
  const t = today();
  const [timer, logs, tasks] = await Promise.all([api('/timer'), api(`/logs?from=${t}&to=${t}`), api('/tasks?status=open')]);
  S.openTasks = tasks;
  const total = logs.reduce((a, l) => a + (l.live_minutes || 0), 0);
  const focus = tasks.filter((x) => x.start_date <= t);
  const late = focus.filter((x) => x.due_date < t), dueToday = focus.filter((x) => x.due_date === t), running = focus.filter((x) => x.due_date > t);
  const q = S.ql;
  q.platform ||= S.cfg.platforms[0]; q.account ||= S.cfg.accounts[0]; q.category ||= S.cfg.categories[0];

  view().innerHTML = `
    <div class="pagehead"><div><h1>Aaj · ${fmtDate(t)}</h1><p>Aaj ka total: <b>${fmtMin(total)}</b> · ${logs.length} entries</p></div>
      <button class="btn primary" id="closeday">Din band karo</button></div>
    ${timer ? `<div class="timer" style="margin-bottom:16px">
        <div class="clock" id="clock">0:00:00</div>
        <div class="what"><b>${esc(timer.description)}</b><div style="opacity:.85;font-size:13px">${esc(timer.platform)} · ${esc(timer.account)} · ${esc(timer.category)}${timer.task_title ? ' · ' + esc(timer.task_title) : ''}</div></div>
        <input type="text" id="tproof" placeholder="Proof: SKU / ASIN / campaign" value="${esc(timer.proof || '')}" style="max-width:260px">
        <button class="btn" id="tstop">Stop</button></div>` : ''}
    <div class="grid g2">
      <div class="card">
        <h2>Kaam log karo <span class="seg" id="mode"><button data-m="quick" class="${q.mode === 'quick' ? 'on' : ''}">Quick log</button><button data-m="ai" class="${q.mode === 'ai' ? 'on' : ''}">AI note</button></span></h2>
        <div id="logbox"></div>
      </div>
      <div class="grid" style="align-content:start">
        <div class="card"><h2>Mere tasks</h2>
          ${taskMini('Late', late, true)}${taskMini('Aaj due', dueToday)}${taskMini('Chal rahe', running)}
          ${!focus.length ? '<div class="empty">Koi open task nahi. Tasks tab se add karo.</div>' : ''}</div>
        <div class="card"><h2>Aaj ki entries</h2><div class="list">${logs.length ? logs.map(logItem).join('') : '<div class="empty">Abhi tak kuch log nahi hua</div>'}</div></div>
      </div>
    </div>`;

  if (timer) {
    const clock = $('#clock'), start = Date.parse(timer.started_at);
    const upd = () => { const s = Math.max(0, Math.floor((Date.now() - start) / 1000)); clock.textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    upd(); S.tick = setInterval(upd, 1000);
    $('#tstop').onclick = guard(async () => { const r = await api('/timer/stop', { body: { proof: $('#tproof').value } }); toast(`Save ho gaya: ${fmtMin(r.minutes)}`); render(); });
  }
  $('#mode').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; q.mode = b.dataset.m; $$('#mode button').forEach((x) => x.classList.toggle('on', x === b)); drawLogBox(); };
  $('#closeday').onclick = () => closeDay(focus);
  bindLogActions(view());
  bindTaskMini(view());
  drawLogBox();
}

function taskMini(title, list, isLate) {
  if (!list.length) return '';
  return `<div class="group-title">${title} (${list.length})</div><div class="list">${list.map((t) => `
    <div class="item"><div class="top"><div class="title">${esc(t.title)}</div>
      <select class="auto" data-tstatus="${t.id}" style="width:auto">${statusOptions(t.status)}</select></div>
      <div class="meta">${isLate ? `<span class="badge late">${daysBetween(t.due_date, today())} din late</span>` : ''}
      <span class="badge ${t.priority}">${PRIO_LABEL[t.priority]}</span>
      ${t.platform ? `<span class="badge">${esc(t.platform)}${t.account ? ' · ' + esc(t.account) : ''}</span>` : ''}
      <span>Deadline ${fmtDate(t.due_date)}</span>${t.minutes_spent ? `<span>· ${fmtMin(t.minutes_spent)} laga</span>` : ''}</div></div>`).join('')}</div>`;
}
function bindTaskMini(root) {
  $$('[data-tstatus]', root).forEach((s) => s.onchange = guard(async () => {
    let reason;
    if (s.value === 'blocked') { reason = prompt('Kyun atka hai?'); if (!reason) { render(); return; } }
    await api('/tasks/' + s.dataset.tstatus, { method: 'PATCH', body: { status: s.value, blocked_reason: reason } });
    toast('Status update ho gaya'); render();
  }));
}

function drawLogBox() {
  const q = S.ql, box = $('#logbox');
  const taskOpts = (S.openTasks || []).map((t) => `<option value="${t.id}" ${String(t.id) === String(q.taskId) ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
  if (q.mode === 'quick') {
    box.innerHTML = `
      <label class="f">Platform</label>${chips('platform', S.cfg.platforms, q.platform)}
      <label class="f">Account</label>${chips('account', S.cfg.accounts, q.account)}
      <label class="f">Kaam ka type</label>${chips('category', S.cfg.categories, q.category)}
      <label class="f">Task (optional)</label><select id="qtask"><option value="">— Kisi task se nahi —</option>${taskOpts}</select>
      <label class="f">Kya kiya / kar rahe ho</label><input type="text" id="qdesc" placeholder="Jaise: 5 table cover listings ke bullets update kiye">
      <label class="f">Proof</label><input type="text" id="qproof" placeholder="SKU / ASIN / FSN / campaign name / link">
      <div class="spacer"></div>
      <div class="row"><button class="btn primary auto" id="qstart">▶ Timer shuru</button>
        <span class="auto muted">ya ho chuka kaam:</span>
        <input type="number" id="qmin" min="1" max="720" placeholder="Minutes" style="max-width:110px">
        <button class="btn auto" id="qsave">Save</button></div>`;
    bindChips(box, (k, v) => { q[k] = v; });
    $('#qtask').onchange = (e) => {
      q.taskId = e.target.value;
      const t = (S.openTasks || []).find((x) => String(x.id) === e.target.value);
      if (t) { // pre-fill from task
        if (t.platform) q.platform = t.platform; if (t.account) q.account = t.account; if (t.category) q.category = t.category;
        const d = $('#qdesc').value, p = $('#qproof').value; drawLogBox(); $('#qdesc').value = d || t.title; $('#qproof').value = p;
      }
    };
    const payload = () => ({ platform: q.platform, account: q.account, category: q.category, taskId: $('#qtask').value || null,
      description: $('#qdesc').value, proof: $('#qproof').value });
    $('#qstart').onclick = guard(async () => { await api('/timer/start', { body: payload() }); toast('Timer chalu'); render(); });
    $('#qsave').onclick = guard(async () => { await api('/logs', { body: { ...payload(), minutes: $('#qmin').value } }); toast('Entry save ho gayi'); render(); });
  } else {
    box.innerHTML = `
      <p class="muted" style="margin-top:0">Jaise bolte ho waise likho. AI alag-alag entries bana dega, aap check karke save karo.</p>
      <textarea id="ainote" rows="5" placeholder="Jaise: MVNK Flipkart pe 3 table cover listings live ki, 40 min laga. Meesho Jainco pe 2 campaign ka budget badhaya 20 min. Amazon pe return claim dala order 408-123"></textarea>
      <div class="spacer"></div><button class="btn primary" id="aigo">AI se samjho</button>
      <div id="aiprev"></div>`;
    $('#aigo').onclick = guard(async () => {
      const btn = $('#aigo'); btn.disabled = true; btn.textContent = 'Samajh raha hai…';
      try { const r = await api('/ai/parse', { body: { text: $('#ainote').value } }); S.aiPreview = r.entries; drawPreview(); }
      finally { btn.disabled = false; btn.textContent = 'AI se samjho'; }
    });
    if (S.aiPreview) drawPreview();
  }
}

function drawPreview() {
  const box = $('#aiprev'); if (!box) return;
  const taskOpts = (sel) => `<option value="">— Task nahi —</option>` + (S.openTasks || []).map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
  box.innerHTML = `<h3>Check karo (${S.aiPreview.length})</h3>` + S.aiPreview.map((e, i) => `
    <div class="preview-row ${e.unsure ? 'unsure' : ''}" data-i="${i}">
      ${e.unsure ? '<div class="muted" style="font-size:13px;margin-bottom:6px">AI sure nahi hai, platform/account check karo</div>' : ''}
      <input type="text" data-k="description" value="${esc(e.description)}">
      <div class="row" style="margin-top:6px">
        <select data-k="platform">${options(S.cfg.platforms, e.platform)}</select>
        <select data-k="account">${options(S.cfg.accounts, e.account)}</select>
        <select data-k="category">${options(S.cfg.categories, e.category)}</select></div>
      <div class="row" style="margin-top:6px">
        <input type="text" data-k="proof" placeholder="Proof" value="${esc(e.proof || '')}">
        <input type="number" data-k="minutes" placeholder="Minutes*" min="1" max="720" value="${e.minutes || ''}" style="max-width:110px">
        <select data-k="taskId">${taskOpts(e.taskId)}</select>
        <button class="btn small danger auto" data-del="${i}">Hatao</button></div></div>`).join('') +
    `<div class="spacer"></div><div class="row"><button class="btn primary auto" id="aisave">Sab save karo</button><button class="btn auto" id="aicancel">Cancel</button></div>`;
  box.oninput = box.onchange = (ev) => {
    const row = ev.target.closest('[data-i]'), k = ev.target.dataset.k; if (!row || !k) return;
    const e = S.aiPreview[row.dataset.i]; e[k] = k === 'taskId' ? (ev.target.value ? Number(ev.target.value) : null) : ev.target.value;
  };
  box.onclick = (ev) => {
    const d = ev.target.closest('[data-del]');
    if (d) { S.aiPreview.splice(Number(d.dataset.del), 1); S.aiPreview.length ? drawPreview() : (S.aiPreview = null, box.innerHTML = ''); }
  };
  $('#aicancel').onclick = () => { S.aiPreview = null; box.innerHTML = ''; };
  $('#aisave').onclick = guard(async () => {
    const missing = S.aiPreview.findIndex((e) => !(Number(e.minutes) >= 1));
    if (missing >= 0) throw new Error(`Entry ${missing + 1} mein minutes daalo`);
    await api('/logs', { body: { entries: S.aiPreview.map((e) => ({ ...e, source: 'ai' })) } });
    toast(`${S.aiPreview.length} entries save ho gayi`); S.aiPreview = null; render();
  });
}

function closeDay(tasks) {
  if (!tasks.length) { toast('Koi open task nahi. Din band!'); return; }
  modal(`<h2>Din band karo</h2><p class="muted" style="margin-top:0">Har task ka aaj ka status batao. Atke hue task ka reason zaroori hai.</p>
    <div class="list">${tasks.map((t) => `<div class="item" data-id="${t.id}">
      <div class="title">${esc(t.title)}</div>
      <div class="meta">Deadline ${fmtDate(t.due_date)}${t.due_date < today() ? ' <span class="badge late">Late</span>' : ''}</div>
      <div class="row" style="margin-top:8px"><select class="auto" style="width:auto" data-s>${statusOptions(t.status === 'todo' ? 'in_progress' : t.status)}</select>
      <input type="text" data-n placeholder="Short note: kya hua, kya baaki hai"></div></div>`).join('')}</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Submit</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-ok]', m).onclick = guard(async () => {
      const updates = $$('[data-id]', m).map((r) => ({ taskId: Number(r.dataset.id), status: $('[data-s]', r).value, note: $('[data-n]', r).value }));
      await api('/tasks/close-day', { body: { updates } });
      close(); toast('Din band. Shabaash!'); render();
    });
  });
}

// ---------- log items ----------
function logItem(l) {
  const running = !l.ended_at;
  return `<div class="item"><div class="top"><div><div class="title">${esc(l.description)}</div>
    <div class="meta"><span>${fmtTime(l.started_at)}${l.ended_at ? '–' + fmtTime(l.ended_at) : ' se'}</span>
    <span class="badge">${esc(l.platform)} · ${esc(l.account)}</span><span class="badge">${esc(l.category)}</span>
    ${l.task_title ? `<span>Task: ${esc(l.task_title)}</span>` : ''}
    ${l.proof ? `<span>Proof: ${linkify(l.proof)}</span>` : '<span class="badge medium">Proof nahi</span>'}
    ${l.source === 'ai' ? '<span class="badge emp">AI</span>' : ''}${S.me.role === 'owner' && l.user_name ? `<span>${esc(l.user_name)}</span>` : ''}</div></div>
    <div class="right" style="white-space:nowrap"><b>${running ? '<span class="badge ok">Chal raha</span> ' : ''}${fmtMin(l.live_minutes)}</b>
    ${running ? '' : `<div><button class="btn small ghost" data-edit-log='${esc(JSON.stringify(l))}'>Edit</button></div>`}</div></div></div>`;
}
function linkify(p) {
  return /^https?:\/\//i.test(p) ? `<a href="${esc(p)}" target="_blank" rel="noopener">link</a>` : esc(p);
}
function bindLogActions(root) {
  $$('[data-edit-log]', root).forEach((b) => b.onclick = () => editLog(JSON.parse(b.dataset.editLog)));
}
function editLog(l) {
  modal(`<h2>Entry edit karo</h2>
    <label class="f">Kya kiya</label><input type="text" id="ed" value="${esc(l.description)}">
    <div class="row"><div><label class="f">Platform</label><select id="ep">${options(S.cfg.platforms, l.platform)}</select></div>
    <div><label class="f">Account</label><select id="ea">${options(S.cfg.accounts, l.account)}</select></div>
    <div><label class="f">Type</label><select id="ec">${options(S.cfg.categories, l.category)}</select></div></div>
    <div class="row"><div><label class="f">Proof</label><input type="text" id="epr" value="${esc(l.proof || '')}"></div>
    <div class="auto"><label class="f">Minutes</label><input type="number" id="em" value="${l.minutes}" min="1" max="720" style="width:110px"></div></div>
    <div class="actions"><button class="btn danger" data-del style="margin-right:auto">Delete</button><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Save</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-del]', m).onclick = guard(async () => { if (!confirm('Ye entry delete karni hai?')) return; await api('/logs/' + l.id, { method: 'DELETE' }); close(); render(); });
    $('[data-ok]', m).onclick = guard(async () => {
      await api('/logs/' + l.id, { method: 'PATCH', body: { description: $('#ed', m).value, platform: $('#ep', m).value, account: $('#ea', m).value,
        category: $('#ec', m).value, proof: $('#epr', m).value, minutes: $('#em', m).value } });
      close(); toast('Update ho gaya'); render();
    });
  });
}

// ---------- TASKS ----------
async function viewTasks() {
  const f = S.taskFilter;
  const tasks = await api('/tasks' + (f === 'open' ? '?status=open' : f === 'done' ? '?status=done' : ''));
  const t = today(), week = addDays(t, 6);
  const groups = f === 'done' ? [['Done', tasks]] : [
    ['Late', tasks.filter((x) => x.status !== 'done' && x.due_date < t)],
    ['Aaj due', tasks.filter((x) => x.status !== 'done' && x.due_date === t)],
    ['Is hafte', tasks.filter((x) => x.status !== 'done' && x.due_date > t && x.due_date <= week)],
    ['Baad mein', tasks.filter((x) => x.status !== 'done' && x.due_date > week)],
    ...(f === 'all' ? [['Done', tasks.filter((x) => x.status === 'done')]] : []),
  ];
  view().innerHTML = `<div class="pagehead"><div><h1>Tasks</h1><p>Task 1 din, 3 din ya 1 hafte ka. ${S.me.role === 'owner' ? 'Employee ke add kiye task pe tag dikhega.' : 'Aap bhi khud task add kar sakte ho.'}</p></div>
    <div class="row auto" style="flex:0 0 auto"><span class="seg auto" id="tf">${[['open', 'Open'], ['done', 'Done'], ['all', 'Sab']].map(([k, v]) => `<button data-f="${k}" class="${k === f ? 'on' : ''}">${v}</button>`).join('')}</span>
    <button class="btn primary auto" id="newtask">+ Naya task</button></div></div>
    ${groups.map(([g, list]) => list.length ? `<div class="group-title">${g} (${list.length})</div><div class="list">${list.map(taskCard).join('')}</div>` : '').join('')}
    ${!tasks.length ? '<div class="card empty">Koi task nahi. "+ Naya task" se shuru karo.</div>' : ''}`;
  $('#tf').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.taskFilter = b.dataset.f; render(); } };
  $('#newtask').onclick = () => taskForm();
  bindTaskMini(view());
  $$('[data-open-task]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('select,button,a')) return;
    taskDetail(tasks.find((x) => x.id === Number(el.dataset.openTask)));
  }));
}

function taskCard(t) {
  const td = today();
  const left = daysBetween(td, t.due_date);
  const when = t.status === 'done' ? `Done ${t.completed_at ? fmtDate(istDayOf(t.completed_at)) : ''}`
    : left < 0 ? `<span class="badge late">${-left} din late</span>` : left === 0 ? '<b>Aaj due</b>' : `${left} din bache`;
  return `<div class="item clickable" data-open-task="${t.id}"><div class="top">
    <div><div class="title">${esc(t.title)}</div>
    <div class="meta"><span class="badge ${t.priority}">${PRIO_LABEL[t.priority]}</span>
      ${t.platform ? `<span class="badge">${esc(t.platform)}${t.account ? ' · ' + esc(t.account) : ''}</span>` : ''}
      ${t.category ? `<span class="badge">${esc(t.category)}</span>` : ''}
      ${t.created_by_role === 'employee' ? '<span class="badge emp">Employee ne add kiya</span>' : ''}
      <span>${fmtDate(t.start_date)} → ${fmtDate(t.due_date)}</span><span>· ${when}</span>
      ${t.minutes_spent ? `<span>· ${fmtMin(t.minutes_spent)} laga</span>` : ''}</div>
    ${t.status === 'blocked' && t.blocked_reason ? `<div class="meta st-blocked">Atka: ${esc(t.blocked_reason)}</div>` : t.last_note ? `<div class="meta">Last note: ${esc(t.last_note)}</div>` : ''}
    </div><select class="auto st-${t.status}" data-tstatus="${t.id}" style="width:auto">${statusOptions(t.status)}</select></div></div>`;
}

function taskForm(t) {
  const isNew = !t;
  t = t || { title: '', priority: 'medium', start_date: today(), due_date: today(), platform: '', account: '', category: '', notes: '' };
  const users = S.users || [];
  modal(`<h2>${isNew ? 'Naya task' : 'Task edit karo'}</h2>
    <label class="f">Task</label><input type="text" id="tt" value="${esc(t.title)}" placeholder="Jaise: MVNK Flipkart pe 10 bath mat listings live karo">
    <label class="f">Kitne din ka?</label>${chips('dur', ['1 din', '3 din', '1 hafta', 'Custom'], isNew ? '1 din' : 'Custom')}
    <div class="row"><div><label class="f">Start</label><input type="date" id="ts" value="${t.start_date}"></div>
    <div><label class="f">Deadline</label><input type="date" id="tdue" value="${t.due_date}"></div></div>
    <label class="f">Priority</label>${chips('prio', ['high', 'medium', 'low'], t.priority)}
    <div class="row"><div><label class="f">Platform</label><select id="tp">${options(S.cfg.platforms, t.platform, '—')}</select></div>
    <div><label class="f">Account</label><select id="ta">${options(S.cfg.accounts, t.account, '—')}</select></div>
    <div><label class="f">Type</label><select id="tc">${options(S.cfg.categories, t.category, '—')}</select></div></div>
    ${S.me.role === 'owner' && users.length ? `<label class="f">Kiske liye</label><select id="tas">${users.filter((u) => u.active).map((u) => `<option value="${u.id}" ${u.id === t.assigned_to || (!t.assigned_to && u.role === 'employee') ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>` : ''}
    <label class="f">Notes</label><textarea id="tn" rows="3" placeholder="Detail, link, SKU list…">${esc(t.notes || '')}</textarea>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${isNew ? 'Add karo' : 'Save'}</button></div>`, (m, close) => {
    let prio = t.priority;
    const setDur = (v) => { const n = { '1 din': 0, '3 din': 2, '1 hafta': 6 }[v]; if (n !== undefined) $('#tdue', m).value = addDays($('#ts', m).value || today(), n); };
    bindChips(m, (k, v) => { if (k === 'dur') setDur(v); if (k === 'prio') prio = v; });
    $('#ts', m).onchange = () => { const on = $('[data-chips=dur] .on', m)?.dataset.val; setDur(on); };
    $('#tdue', m).oninput = () => $$('[data-chips=dur] .chip', m).forEach((c) => c.classList.toggle('on', c.dataset.val === 'Custom'));
    $('[data-x]', m).onclick = close;
    $('[data-ok]', m).onclick = guard(async () => {
      const b = { title: $('#tt', m).value, start_date: $('#ts', m).value, due_date: $('#tdue', m).value, priority: prio,
        platform: $('#tp', m).value || null, account: $('#ta', m).value || null, category: $('#tc', m).value || null, notes: $('#tn', m).value };
      if ($('#tas', m)) b.assigned_to = Number($('#tas', m).value);
      if (isNew) await api('/tasks', { body: b }); else await api('/tasks/' + t.id, { method: 'PATCH', body: b });
      close(); toast(isNew ? 'Task add ho gaya' : 'Task update ho gaya'); render();
    });
  });
}

async function taskDetail(t) {
  const updates = await api(`/tasks/${t.id}/updates`);
  const canDelete = S.me.role === 'owner' || t.created_by === S.me.id;
  modal(`<h2>${esc(t.title)}</h2>
    <div class="meta" style="display:flex;gap:6px;flex-wrap:wrap;color:var(--muted);font-size:13px">
      <span class="badge ${t.priority}">${PRIO_LABEL[t.priority]}</span><span class="st-${t.status}"><b>${STATUS_LABEL[t.status]}</b></span>
      <span>${fmtDate(t.start_date)} → ${fmtDate(t.due_date)}</span><span>· Banaya: ${esc(t.created_by_name || '')}</span>
      ${t.assigned_to_name ? `<span>· Kiske liye: ${esc(t.assigned_to_name)}</span>` : ''}<span>· Time laga: ${fmtMin(t.minutes_spent)} (${t.log_count} entries)</span></div>
    ${t.notes ? `<p style="white-space:pre-wrap">${esc(t.notes)}</p>` : ''}
    ${t.blocked_reason ? `<p class="st-blocked">Atka: ${esc(t.blocked_reason)}</p>` : ''}
    <h3 style="font-size:13px;color:var(--muted);text-transform:uppercase">Status history</h3>
    <div class="list">${updates.length ? updates.map((u) => `<div class="item"><span class="st-${u.status}"><b>${STATUS_LABEL[u.status] || u.status}</b></span>
      <span class="muted" style="font-size:13px"> · ${esc(u.user_name)} · ${fmtDate(istDayOf(u.created_at))} ${fmtTime(u.created_at)}</span>
      ${u.note ? `<div>${esc(u.note)}</div>` : ''}</div>`).join('') : '<div class="empty">Abhi koi update nahi</div>'}</div>
    <div class="actions">${canDelete ? '<button class="btn danger" data-del style="margin-right:auto">Delete</button>' : ''}
      <button class="btn" data-x>Band karo</button><button class="btn primary" data-edit>Edit</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-edit]', m).onclick = () => { close(); taskForm(t); };
    const d = $('[data-del]', m);
    if (d) d.onclick = guard(async () => { if (!confirm('Task delete karna hai? Iski entries rahengi, bas task se link hat jayega.')) return; await api('/tasks/' + t.id, { method: 'DELETE' }); close(); render(); });
  });
}

// ---------- LOGS ----------
function rangeOf(key) {
  const t = today();
  const dow = (new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7; // Mon=0
  return { today: [t, t], yesterday: [addDays(t, -1), addDays(t, -1)], week: [addDays(t, -dow), t],
    last7: [addDays(t, -6), t], month: [t.slice(0, 8) + '01', t] }[key] || [t, t];
}
const RANGES = [['today', 'Aaj'], ['yesterday', 'Kal'], ['week', 'Ye hafta'], ['last7', '7 din'], ['month', 'Ye mahina']];

async function viewLogs() {
  const [from, to] = rangeOf(S.logRange);
  const logs = await api(`/logs?from=${from}&to=${to}`);
  const byDay = {};
  logs.forEach((l) => { const d = istDayOf(l.started_at); (byDay[d] ||= []).push(l); });
  const total = logs.reduce((a, l) => a + (l.live_minutes || 0), 0);
  view().innerHTML = `<div class="pagehead"><div><h1>${S.me.role === 'owner' ? 'Logs' : 'Mera log'}</h1><p>${fmtDate(from)}${from !== to ? ' – ' + fmtDate(to) : ''} · ${fmtMin(total)} · ${logs.length} entries</p></div>
    <div class="row" style="flex:0 0 auto"><span class="seg auto" id="lr">${RANGES.map(([k, v]) => `<button data-r="${k}" class="${k === S.logRange ? 'on' : ''}">${v}</button>`).join('')}</span>
    <button class="btn auto" id="csv">CSV</button></div></div>
    ${Object.keys(byDay).sort().reverse().map((d) => `<div class="group-title">${fmtDate(d)} · ${fmtMin(byDay[d].reduce((a, l) => a + l.live_minutes, 0))}</div>
      <div class="list">${byDay[d].map(logItem).join('')}</div>`).join('') || '<div class="card empty">Is period mein koi entry nahi</div>'}`;
  $('#lr').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.logRange = b.dataset.r; render(); } };
  $('#csv').onclick = () => downloadCsv(logs, `work-log-${from}-to-${to}.csv`);
  bindLogActions(view());
}

function downloadCsv(logs, name) {
  const cols = ['Date', 'Start', 'End', 'Minutes', 'Person', 'Platform', 'Account', 'Category', 'Description', 'Proof', 'Task', 'Source'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = logs.map((l) => [istDayOf(l.started_at), fmtTime(l.started_at), l.ended_at ? fmtTime(l.ended_at) : '', l.live_minutes, l.user_name,
    l.platform, l.account, l.category, l.description, l.proof, l.task_title, l.source].map(q).join(','));
  const blob = new Blob(['﻿' + [cols.join(','), ...rows].join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- DASHBOARD (owner) ----------
async function viewDash() {
  const [from, to] = rangeOf(S.dashRange);
  const single = from === to;
  const [d, logs, summary] = await Promise.all([api(`/dashboard?from=${from}&to=${to}`), api(`/logs?from=${from}&to=${to}`),
    single ? api('/summaries?date=' + from) : Promise.resolve(null)]);
  const catMax = Math.max(1, ...Object.values(d.byCategory));
  const cellMax = Math.max(1, ...Object.values(d.byCell));
  const flags = [];
  d.flags.overdue.forEach((t) => flags.push(`Late: <b>${esc(t.title)}</b> (deadline ${fmtDate(t.due_date)})`));
  d.flags.blocked.forEach((t) => flags.push(`Atka: <b>${esc(t.title)}</b>${t.blocked_reason ? ' — ' + esc(t.blocked_reason) : ''}`));
  d.flags.stale.forEach((t) => flags.push(`2 din se koi update nahi: <b>${esc(t.title)}</b>`));
  if (d.flags.quiet.length) flags.push(`3 din se koi kaam nahi: ${d.flags.quiet.map((q) => `<b>${esc(q.platform)} · ${esc(q.account)}</b>`).join(', ')}`);
  if (d.flags.noProof) flags.push(`${d.flags.noProof} entries bina proof ke`);

  view().innerHTML = `<div class="pagehead"><div><h1>Dashboard</h1><p>${fmtDate(from)}${single ? '' : ' – ' + fmtDate(to)}</p></div>
    <span class="seg" id="dr">${RANGES.map(([k, v]) => `<button data-r="${k}" class="${k === S.dashRange ? 'on' : ''}">${v}</button>`).join('')}</span></div>
    <div class="kpis">
      <div class="kpi"><div class="v">${fmtMin(d.totalMinutes)}</div><div class="l">Total kaam log hua</div></div>
      <div class="kpi"><div class="v">${d.logCount}</div><div class="l">Entries</div></div>
      <div class="kpi"><div class="v">${d.proofPct === null ? '—' : d.proofPct + '%'}</div><div class="l">Entries jinme proof hai</div></div>
      <div class="kpi"><div class="v">${d.tasksDone}</div><div class="l">Tasks done</div></div>
      <div class="kpi"><div class="v">${d.doneDueInRange}/${d.dueInRange}</div><div class="l">Due tasks done</div></div>
    </div>
    ${d.running.length ? `<div class="timer" style="margin-bottom:16px"><div class="what"><div style="font-size:13px;opacity:.85">Abhi chal raha</div>
      ${d.running.map((r) => `<div><b>${esc(r.user_name)}:</b> ${esc(r.description)} · ${esc(r.platform)} · ${esc(r.account)} · ${fmtMin(r.live_minutes)}</div>`).join('')}</div></div>` : ''}
    <div class="grid g2">
      <div class="grid" style="align-content:start">
        ${single ? `<div class="card"><h2>AI summary <button class="btn small" id="gensum">${summary ? 'Dobara banao' : 'Banao'}</button></h2>
          ${summary ? `<div class="summary">${esc(summary.content)}</div>` : '<div class="muted">Roz 8:30 PM pe apne aap banta hai. Abhi chahiye to "Banao" dabao.</div>'}</div>` : ''}
        <div class="card"><h2>Time kahan gaya</h2><div class="bars">${S.cfg.categories.filter((c) => d.byCategory[c]).sort((a, b) => d.byCategory[b] - d.byCategory[a]).map((c) =>
          `<div class="bar"><span>${esc(c)}</span><div class="track"><div class="fill" style="width:${(d.byCategory[c] / catMax) * 100}%"></div></div><span class="n">${fmtMin(d.byCategory[c])}</span></div>`).join('') || '<div class="empty">Data nahi</div>'}</div></div>
        <div class="card"><h2>Platform × Account</h2><table class="heat"><tr><th></th>${S.cfg.accounts.map((a) => `<th>${esc(a)}</th>`).join('')}</tr>
          ${S.cfg.platforms.map((p) => `<tr><th>${esc(p)}</th>${S.cfg.accounts.map((a) => { const v = d.byCell[`${p}|${a}`] || 0; const al = v ? 0.12 + 0.78 * (v / cellMax) : 0;
            return `<td style="background:${v ? `rgba(15,118,110,${al.toFixed(2)})` : '#f6f7f9'};color:${al > 0.5 ? '#fff' : v ? '#16181d' : '#c0c4cc'}">${v ? fmtMin(v) : '0'}</td>`; }).join('')}</tr>`).join('')}</table></div>
        ${!single ? `<div class="card"><h2>Din-wise</h2><div class="bars">${daysList(from, to).map((day) => { const v = d.byDay[day] || 0; const mx = Math.max(1, ...Object.values(d.byDay));
          return `<div class="bar"><span>${fmtDate(day)}</span><div class="track"><div class="fill" style="width:${(v / mx) * 100}%"></div></div><span class="n">${fmtMin(v)}</span></div>`; }).join('')}</div></div>` : ''}
      </div>
      <div class="grid" style="align-content:start">
        <div class="card"><h2>Dhyan do ${flags.length ? `<span class="badge high">${flags.length}</span>` : '<span class="badge ok">Sab theek</span>'}</h2>
          ${flags.map((f) => `<div class="flag"><span class="dot"></span><div>${f}</div></div>`).join('') || '<div class="muted">Koi red flag nahi</div>'}
          ${d.employeeAdded ? `<div class="muted" style="margin-top:10px;font-size:13px">Is period mein employee ne ${d.employeeAdded} task khud add kiye</div>` : ''}</div>
        <div class="card"><h2>Kaam ki list</h2><div class="list">${logs.slice(0, 40).map(logItem).join('') || '<div class="empty">Koi entry nahi</div>'}</div></div>
      </div>
    </div>`;
  $('#dr').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.dashRange = b.dataset.r; render(); } };
  const g = $('#gensum');
  if (g) g.onclick = guard(async () => { g.disabled = true; g.textContent = 'Ban raha hai…'; try { await api('/ai/summary', { body: { date: from } }); render(); } finally { g.disabled = false; } });
  bindLogActions(view());
}
function daysList(from, to) { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }

// ---------- SETTINGS (owner) ----------
async function viewSettings() {
  const users = await api('/users');
  S.users = users;
  view().innerHTML = `<div class="pagehead"><div><h1>Settings</h1></div></div>
    <div class="grid g2"><div class="card"><h2>Users</h2><div class="list">${users.map((u) => `<div class="item"><div class="top">
      <div><div class="title">${esc(u.name)}</div><div class="meta">${u.role === 'owner' ? 'Owner' : 'Employee'}${u.active ? '' : ' · Band'}</div></div>
      <div class="row auto" style="flex:0 0 auto"><button class="btn small" data-pin="${u.id}" data-name="${esc(u.name)}">PIN badlo</button>
      ${u.role !== 'owner' ? `<button class="btn small" data-act="${u.id}" data-on="${u.active ? 0 : 1}">${u.active ? 'Band karo' : 'Chalu karo'}</button>` : ''}</div></div></div>`).join('')}</div></div>
    <div class="card"><h2>Naya employee</h2><label class="f">Naam</label><input type="text" id="nu">
      <label class="f">PIN (4–8 digit)</label><input type="password" inputmode="numeric" id="npn" maxlength="8">
      <div class="spacer"></div><button class="btn primary" id="adduser">Add karo</button></div></div>`;
  $$('[data-pin]').forEach((b) => b.onclick = () => changePin(Number(b.dataset.pin), `${b.dataset.name} ka naya PIN`));
  $$('[data-act]').forEach((b) => b.onclick = guard(async () => { await api('/users/' + b.dataset.act, { method: 'PATCH', body: { active: b.dataset.on === '1' } }); render(); }));
  $('#adduser').onclick = guard(async () => { await api('/users', { body: { name: $('#nu').value, pin: $('#npn').value } }); toast('Employee add ho gaya'); render(); });
}

// users list for owner task assignment
async function loadUsers() { if (S.me?.role === 'owner' && !S.users) { try { S.users = await api('/users'); } catch {} } }
const _render = render;
render = function () { _render(); loadUsers(); };

boot();
