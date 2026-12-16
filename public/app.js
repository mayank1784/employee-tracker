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
  if (S.me) relinkPush();
  const nId = new URLSearchParams(location.search).get('n');
  if (nId) { history.replaceState(null, '', '/'); if (S.me) openNotifById(nId); }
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
    relinkPush();
  });
}

// ---------- shell ----------
function renderShell() {
  const tabs = S.me.role === 'owner'
    ? [['dash', 'Dashboard'], ['tasks', 'Tasks'], ['logs', 'Logs'], ['settings', 'Settings'], ['guide', 'Guide']]
    : [['today', 'Aaj'], ['tasks', 'Tasks'], ['logs', 'Mera log'], ['guide', 'Guide']];
  $('#app').innerHTML = `<header class="topbar">
      <div class="brand">Jainco Work Tracker<small>Kaam ki visibility</small></div>
      <nav class="tabs">${tabs.map(([k, v]) => `<button class="tab ${k === S.tab ? 'active' : ''}" data-tab="${k}">${ICONS[k] || ''}<span>${v}</span></button>`).join('')}</nav>
      <div class="who"><button class="bell" id="bell" aria-label="Notifications"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg><span class="bcount hidden" id="bellcount">0</span></button><span class="wname">${esc(S.me.name)}</span>
        ${S.me.role !== 'owner' ? '<button class="btn small ghost" id="mypin">PIN badlo</button>' : ''}
        <button class="btn small" id="logout">Logout</button></div>
    </header><main id="view"><div class="muted">Load ho raha hai…</div></main>`;
  $('.tabs').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { S.tab = b.dataset.tab; render(); window.scrollTo(0, 0); } };
  $('#logout').onclick = guard(async () => {
    const sub = await pushSub().catch(() => null); // stop this user's pushes on this device
    if (sub) await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
    await api('/logout', { body: {} }); S.me = null; render();
  });
  $('#bell').onclick = guard(notifPanel);
  refreshBadge();
  const mp = $('#mypin'); if (mp) mp.onclick = () => changePin(S.me.id, 'Apna naya PIN');
  const views = { today: viewToday, tasks: viewTasks, logs: viewLogs, dash: viewDash, settings: viewSettings, guide: viewGuide };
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

// ---------- VOICE + AI ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

// Renders mic + textbox + "Samjho" into `box`. After saving, calls onSaved().
function voiceBox(box, { placeholder, onSaved }) {
  const lang = store.get('jwt_lang', 'hi-IN');
  box.innerHTML = `
    <div class="voice">
      ${SR ? `<button type="button" class="mic" aria-label="Bolna shuru karo"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg></button>` : ''}
      <div class="vmain">
        <textarea rows="3" class="vtext" placeholder="${esc(placeholder)}"></textarea>
        <div class="vbar">
          ${SR ? `<span class="vstatus muted">Mic dabao aur bolo</span>
            <select class="vlang auto" title="Bolne ki bhasha"><option value="hi-IN" ${lang === 'hi-IN' ? 'selected' : ''}>Hindi/Hinglish</option><option value="en-IN" ${lang === 'en-IN' ? 'selected' : ''}>English</option></select>`
          : '<span class="vstatus muted">Phone keyboard ka mic dabake bolo, ya type karo</span>'}
          <button type="button" class="btn primary vgo">Samjho →</button>
        </div>
      </div>
    </div>
    <div class="vpreview"></div>`;
  const ta = $('.vtext', box), status = $('.vstatus', box), mic = $('.mic', box), prev = $('.vpreview', box);
  let rec = null;
  const stop = () => { const r = rec; rec = null; if (r) try { r.stop(); } catch {} if (mic) mic.classList.remove('on'); if (status) status.textContent = 'Ruk gaya. Text check karo, phir "Samjho" dabao.'; };
  if (mic) {
    $('.vlang', box).onchange = (e) => store.set('jwt_lang', e.target.value);
    mic.onclick = () => {
      if (rec) return stop();
      const r = new SR();
      r.lang = $('.vlang', box).value; r.continuous = true; r.interimResults = true;
      let base = ta.value.trim() ? ta.value.trim() + ' ' : '';
      r.onresult = (e) => {
        let fin = '', interim = '';
        for (let i = 0; i < e.results.length; i++) (e.results[i].isFinal ? (fin += e.results[i][0].transcript + ' ') : (interim += e.results[i][0].transcript));
        ta.value = base + fin + interim;
      };
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('Mic ki permission do (browser ke address bar me 🔒 → Microphone)', true); stop(); }
        else if (e.error === 'network') { toast('Voice ke liye internet chahiye', true); stop(); }
      };
      r.onend = () => { if (rec === r) { base = ta.value.trim() ? ta.value.trim() + ' ' : ''; try { r.start(); } catch { stop(); } } }; // Chrome stops on silence; keep going
      try { r.start(); } catch (err) { toast('Mic shuru nahi hua: ' + err.message, true); return; }
      rec = r; mic.classList.add('on'); status.textContent = 'Sun raha hoon… bolte raho, ruk ke mic dobara dabao';
    };
  }
  $('.vgo', box).onclick = guard(async () => {
    stop();
    const text = ta.value.trim();
    if (!text) throw new Error('Pehle bolo ya likho');
    const btn = $('.vgo', box); btn.disabled = true; btn.textContent = 'Samajh raha hai…';
    try {
      const res = await api('/ai/understand', { body: { text } });
      reviewItems(prev, res, async () => { ta.value = ''; prev.innerHTML = ''; onSaved && onSaved(); });
    } finally { btn.disabled = false; btn.textContent = 'Samjho →'; }
  });
}

// Shows what AI understood, grouped. Each item is a one-line summary; "Badlo" opens its fields.
function reviewItems(box, res, onDone) {
  const tasks = S.openTasks || [];
  const tTitle = (id) => tasks.find((t) => t.id === id)?.title;
  const taskSel = (sel) => `<select data-k="taskId"><option value="">— Kisi task se nahi —</option>${tasks.map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select>`;
  res.logs.forEach((e) => { if (e.unsure) e._open = true; });
  res.updates.forEach((e) => { if (e.status === 'blocked' && !e.note) e._open = true; });
  const bdg = (v, cls = '') => (v ? `<span class="badge ${cls}">${esc(v)}</span>` : '');
  const head = (e, text) => `<div class="rline"><div class="grow"><div class="rtext">${text}</div></div>
      <button class="btn small ghost auto" data-edit>${e._open ? 'Theek hai' : 'Badlo'}</button><button class="x" data-del title="Hatao">✕</button></div>`;
  const draw = () => {
    const n = res.logs.length + res.newTasks.length + res.updates.length;
    if (!n) { box.innerHTML = ''; return; }
    box.innerHTML = `
      ${res.unclear ? `<div class="warn">AI ka sawaal: ${esc(res.unclear)}</div>` : ''}
      ${res.logs.length ? `<div class="rgroup"><div class="rhead"><span class="dot log"></span>Kaam kiya (${res.logs.length})</div>${res.logs.map((e, i) => `
        <div class="ritem ${e.unsure ? 'unsure' : ''}" data-g="logs" data-i="${i}">
          ${head(e, `<b>${esc(e.description)}</b><div class="rmeta">${bdg(e.platform)}${bdg(e.account)}${bdg(e.category)}${e.proof ? bdg(e.proof, 'ok') : bdg('Proof nahi', 'medium')}${e.minutes ? bdg(fmtMin(e.minutes)) : ''}${e.taskId ? `<span class="muted">→ ${esc(tTitle(e.taskId) || '')}</span>` : ''}</div>`)}
          ${e._open ? `<div class="redit"><input type="text" data-k="description" value="${esc(e.description)}">
            <div class="rsel"><select data-k="platform">${options(S.cfg.platforms, e.platform)}</select><select data-k="account">${options(S.cfg.accounts, e.account)}</select><select data-k="category">${options(S.cfg.categories, e.category)}</select></div>
            <div class="rsel"><input type="text" data-k="proof" placeholder="Proof (SKU/ASIN/campaign)" value="${esc(e.proof || '')}"><input type="number" data-k="minutes" placeholder="Min (optional)" min="1" max="720" value="${e.minutes || ''}" class="mins"></div>
            <div class="rsel">${taskSel(e.taskId)}</div>
            ${e.unsure ? '<div class="hint">AI sure nahi tha — platform/account check kar lo</div>' : ''}</div>` : ''}</div>`).join('')}</div>` : ''}
      ${res.newTasks.length ? `<div class="rgroup"><div class="rhead"><span class="dot task"></span>Naye tasks (${res.newTasks.length})</div>${res.newTasks.map((e, i) => `
        <div class="ritem" data-g="newTasks" data-i="${i}">
          ${head(e, `<b>${esc(e.title)}</b><div class="rmeta">${bdg(PRIO_LABEL[e.priority], e.priority)}${bdg(e.platform)}${bdg(e.account)}<span class="muted">Deadline ${fmtDate(e.due_date)}${e.due_date !== e.start_date ? ` (${daysBetween(e.start_date, e.due_date) + 1} din)` : ''}</span></div>`)}
          ${e._open ? `<div class="redit"><input type="text" data-k="title" value="${esc(e.title)}">
            <div class="rsel"><label class="mini">Start<input type="date" data-k="start_date" value="${e.start_date}"></label><label class="mini">Deadline<input type="date" data-k="due_date" value="${e.due_date}"></label>
              <select data-k="priority">${['high', 'medium', 'low'].map((p) => `<option value="${p}" ${p === e.priority ? 'selected' : ''}>${PRIO_LABEL[p]}</option>`).join('')}</select></div>
            <div class="rsel"><select data-k="platform">${options(S.cfg.platforms, e.platform, '— Platform —')}</select><select data-k="account">${options(S.cfg.accounts, e.account, '— Account —')}</select><select data-k="category">${options(S.cfg.categories, e.category, '— Type —')}</select></div></div>` : ''}</div>`).join('')}</div>` : ''}
      ${res.updates.length ? `<div class="rgroup"><div class="rhead"><span class="dot upd"></span>Task updates (${res.updates.length})</div>${res.updates.map((e, i) => `
        <div class="ritem" data-g="updates" data-i="${i}">
          ${head(e, `<b>${esc(e.title)}</b><div class="rmeta"><span class="muted">${STATUS_LABEL[e.from] || ''} →</span> <b class="st-${e.status}">${STATUS_LABEL[e.status]}</b>${e.note ? `<span class="muted">· ${esc(e.note)}</span>` : e.status === 'blocked' ? '<span class="badge high">Reason likho</span>' : ''}</div>`)}
          ${e._open ? `<div class="redit"><div class="rsel"><select data-k="status">${statusOptions(e.status)}</select>
            <input type="text" data-k="note" placeholder="${e.status === 'blocked' ? 'Kyun atka? (zaroori)' : 'Note: kya hua / kya baaki'}" value="${esc(e.note || '')}"></div></div>` : ''}</div>`).join('')}</div>` : ''}
      <div class="row rsave"><button class="btn primary auto" data-save>✓ Sab save karo (${n})</button><button class="btn auto" data-cancel>Cancel</button></div>`;
  };
  draw();
  box.oninput = box.onchange = (ev) => {
    const it = ev.target.closest('[data-i]'), k = ev.target.dataset.k; if (!it || !k) return;
    const obj = res[it.dataset.g][Number(it.dataset.i)];
    let v = ev.target.value;
    if (k === 'taskId' || k === 'minutes') v = v ? Number(v) : null;
    if (['platform', 'account', 'category'].includes(k) && it.dataset.g === 'newTasks') v = v || null;
    obj[k] = v;
    if (ev.type === 'change' && ['platform', 'account', 'category', 'status', 'priority', 'taskId'].includes(k)) { if (k !== 'status') obj.unsure = false; draw(); }
  };
  box.onclick = guard(async (ev) => {
    const it = ev.target.closest('[data-i]');
    if (ev.target.closest('[data-del]')) { res[it.dataset.g].splice(Number(it.dataset.i), 1); draw(); return; }
    if (ev.target.closest('[data-edit]')) { const o = res[it.dataset.g][Number(it.dataset.i)]; o._open = !o._open; if (!o._open) o.unsure = false; draw(); return; }
    if (ev.target.closest('[data-cancel]')) { box.innerHTML = ''; return; }
    const sv = ev.target.closest('[data-save]');
    if (sv) {
      const bad = res.updates.find((u) => u.status === 'blocked' && !(u.note || '').trim());
      if (bad) { bad._open = true; draw(); throw new Error(`"${bad.title}" kyun atka hai, wo likho`); }
      sv.disabled = true;
      try {
        const strip = (a) => a.map(({ _open, unsure, title: _t, from, ...rest }) => rest);
        const r = await api('/apply', { body: { logs: strip(res.logs), newTasks: res.newTasks.map(({ _open, ...rest }) => rest), updates: strip(res.updates) } });
        toast(`Save: ${[r.logs && r.logs + ' kaam', r.newTasks && r.newTasks + ' naye task', r.updates && r.updates + ' update'].filter(Boolean).join(', ')}`);
        await onDone();
      } finally { sv.disabled = false; }
    }
  });
}

function voiceModal(title, placeholder) {
  modal(`<h2>${esc(title)}</h2><div id="vm"></div><div class="actions"><button class="btn" data-x>Band karo</button></div>`, async (m, close) => {
    $('[data-x]', m).onclick = close;
    if (!S.openTasks) { try { S.openTasks = await api('/tasks?status=open'); } catch {} }
    voiceBox($('#vm', m), { placeholder, onSaved: () => { close(); render(); } });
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
    <div class="pagehead"><div><h1>Aaj · ${fmtDate(t)}</h1><p>${logs.length} kaam log hue${total ? ' · ' + fmtMin(total) : ''}</p></div>
      <button class="btn primary" id="closeday">Din band karo</button></div>
    ${timer ? `<div class="timer" style="margin-bottom:16px">
        <div class="clock" id="clock">0:00:00</div>
        <div class="what"><b>${esc(timer.description)}</b><div style="opacity:.85;font-size:13px">${esc(timer.platform)} · ${esc(timer.account)} · ${esc(timer.category)}${timer.task_title ? ' · ' + esc(timer.task_title) : ''}</div></div>
        <input type="text" id="tproof" placeholder="Proof: SKU / ASIN / campaign" value="${esc(timer.proof || '')}">
        <button class="btn" id="tstop">Stop</button></div>` : ''}
    <div class="card" style="margin-bottom:16px"><h2>Bolo kya kiya</h2><div id="voice"></div>
      <details class="manual"><summary>Manual entry / Timer</summary><div id="logbox"></div></details></div>
    <div class="grid g2">
      <div class="card"><h2>Mere tasks <button class="btn small" id="addtask">+ Task</button></h2>
        ${taskMini('Late', late, true)}${taskMini('Aaj due', dueToday)}${taskMini('Chal rahe', running)}
        ${!focus.length ? '<div class="empty">Koi open task nahi</div>' : ''}</div>
      <div class="card"><h2>Aaj ki entries</h2><div class="list">${logs.length ? logs.map(logItem).join('') : '<div class="empty">Abhi tak kuch log nahi hua</div>'}</div></div>
    </div>`;

  voiceBox($('#voice'), { placeholder: 'Jaise: "MVNK Flipkart pe 3 bath mat listing live ki, FSN BMTH4K6. Meesho Jainco ke 2 campaign ka budget badhaya. Return claim wala abhi bhi atka hai, support ka reply nahi aaya. Kal tak Amazon A+ ka banner banana hai."', onSaved: render });
  if (timer) {
    const clock = $('#clock'), start = Date.parse(timer.started_at);
    const upd = () => { const s = Math.max(0, Math.floor((Date.now() - start) / 1000)); clock.textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    upd(); S.tick = setInterval(upd, 1000);
    $('#tstop').onclick = guard(async () => { const r = await api('/timer/stop', { body: { proof: $('#tproof').value } }); toast(`Save ho gaya: ${fmtMin(r.minutes)}`); render(); });
  }
  $('#closeday').onclick = () => closeDay(focus);
  $('#addtask').onclick = () => taskForm();
  bindLogActions(view());
  bindTaskMini(view());
  drawLogBox();
}

function taskMini(title, list, isLate) {
  if (!list.length) return '';
  return `<div class="group-title">${title} (${list.length})</div><div class="list">${list.map((t) => `
    <div class="item"><div class="top"><div class="title">${esc(t.title)}</div>
      <select class="auto st-${t.status}" data-tstatus="${t.id}" style="width:auto">${statusOptions(t.status)}</select></div>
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
  const q = S.ql, box = $('#logbox'); if (!box) return;
  const taskOpts = (S.openTasks || []).map((t) => `<option value="${t.id}" ${String(t.id) === String(q.taskId) ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
  box.innerHTML = `
    <label class="f">Platform</label>${chips('platform', S.cfg.platforms, q.platform)}
    <label class="f">Account</label>${chips('account', S.cfg.accounts, q.account)}
    <label class="f">Kaam ka type</label>${chips('category', S.cfg.categories, q.category)}
    <label class="f">Task (optional)</label><select id="qtask"><option value="">— Kisi task se nahi —</option>${taskOpts}</select>
    <label class="f">Kya kiya / kar rahe ho</label><input type="text" id="qdesc" placeholder="Jaise: 5 table cover listings ke bullets update kiye">
    <label class="f">Proof</label><input type="text" id="qproof" placeholder="SKU / ASIN / FSN / campaign name / link">
    <div class="spacer"></div>
    <div class="row"><button class="btn primary auto" id="qstart">▶ Timer shuru</button>
      <input type="number" id="qmin" min="1" max="720" placeholder="Min (optional)" style="max-width:140px">
      <button class="btn auto" id="qsave">Save</button></div>`;
  bindChips(box, (k, v) => { q[k] = v; });
  $('#qtask').onchange = (e) => {
    q.taskId = e.target.value;
    const t = (S.openTasks || []).find((x) => String(x.id) === e.target.value);
    if (t) {
      if (t.platform) q.platform = t.platform; if (t.account) q.account = t.account; if (t.category) q.category = t.category;
      const d = $('#qdesc').value, p = $('#qproof').value; drawLogBox(); $('#qdesc').value = d || t.title; $('#qproof').value = p;
    }
  };
  const payload = () => ({ platform: q.platform, account: q.account, category: q.category, taskId: $('#qtask').value || null,
    description: $('#qdesc').value, proof: $('#qproof').value });
  $('#qstart').onclick = guard(async () => { await api('/timer/start', { body: payload() }); toast('Timer chalu'); render(); });
  $('#qsave').onclick = guard(async () => { await api('/logs', { body: { ...payload(), minutes: $('#qmin').value || null } }); toast('Entry save ho gayi'); render(); });
}

function closeDay(tasks) {
  if (!tasks.length) { toast('Koi open task nahi. Din band!'); return; }
  modal(`<h2>Din band karo</h2><p class="muted" style="margin-top:0">Har task ka aaj ka status batao. Atke hue task ka reason zaroori hai. Tip: ye "Bolo" box mein bhi bol sakte ho — "bath mat wala 8 ho gaye, return claim atka hai".</p>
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
    <div class="right" style="white-space:nowrap"><b>${running ? '<span class="badge ok">Chal raha</span> ' : ''}${l.ended_at && l.minutes == null ? '<span class="muted" style="font-weight:500">—</span>' : fmtMin(l.live_minutes)}</b>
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
    <div class="auto"><label class="f">Minutes</label><input type="number" id="em" value="${l.minutes ?? ''}" min="1" max="720" placeholder="optional" style="width:110px"></div></div>
    <div class="actions"><button class="btn danger" data-del style="margin-right:auto">Delete</button><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Save</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-del]', m).onclick = guard(async () => { if (!confirm('Ye entry delete karni hai?')) return; await api('/logs/' + l.id, { method: 'DELETE' }); close(); render(); });
    $('[data-ok]', m).onclick = guard(async () => {
      await api('/logs/' + l.id, { method: 'PATCH', body: { description: $('#ed', m).value, platform: $('#ep', m).value, account: $('#ea', m).value,
        category: $('#ec', m).value, proof: $('#epr', m).value, minutes: $('#em', m).value || null } });
      close(); toast('Update ho gaya'); render();
    });
  });
}

// ---------- TASKS ----------
async function viewTasks() {
  const f = S.taskFilter;
  const tasks = await api('/tasks' + (f === 'open' ? '?status=open' : f === 'done' ? '?status=done' : ''));
  if (f === 'open') S.openTasks = tasks;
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
    <button class="btn auto" id="voicetask">🎤 Bolo</button><button class="btn primary auto" id="newtask">+ Naya task</button></div></div>
    ${groups.map(([g, list]) => list.length ? `<div class="group-title">${g} (${list.length})</div><div class="list">${list.map(taskCard).join('')}</div>` : '').join('')}
    ${!tasks.length ? '<div class="card empty">Koi task nahi. "+ Naya task" se shuru karo.</div>' : ''}`;
  $('#tf').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.taskFilter = b.dataset.f; render(); } };
  $('#newtask').onclick = () => taskForm();
  $('#voicetask').onclick = () => voiceModal('Bolke task do / update karo', 'Jaise: "Kal tak Meesho MVNK pe 5 curtain listing live karni hai, high priority. Bath mat wala task done."');
  bindTaskMini(view());
  $$('[data-open-task]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('select,button,a')) return;
    taskDetail(tasks.find((x) => x.id === Number(el.dataset.openTask)));
  }));
  if (S.openTaskId) {
    const t = tasks.find((x) => x.id === S.openTaskId); S.openTaskId = null;
    if (t) { $(`[data-open-task="${t.id}"]`)?.scrollIntoView({ block: 'center' }); taskDetail(t); } else toast('Ye task ab nahi hai (delete ho gaya)', true);
  }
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
    <div class="ping"><input type="text" data-msg placeholder="${S.me.role === 'owner' ? 'Employee ko is task pe message…' : 'Mayank ko is task pe message…'}" maxlength="400"><button class="btn small" data-send>Bhejo</button><button class="btn small sos" data-sos title="Emergency alert">🚨</button></div>
    <div class="actions">${canDelete ? '<button class="btn danger" data-del style="margin-right:auto">Delete</button>' : ''}
      <button class="btn" data-x>Band karo</button><button class="btn primary" data-edit>Edit</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    $('[data-edit]', m).onclick = () => { close(); taskForm(t); };
    $('[data-send]', m).onclick = guard(async () => {
      const text = $('[data-msg]', m).value.trim(); if (!text) throw new Error('Message likho');
      await api('/ping', { body: { taskId: t.id, text } }); $('[data-msg]', m).value = ''; toast('Message bhej diya');
    });
    $('[data-sos]', m).onclick = () => { close(); emergencyForm(t); };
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
    <div class="row" style="flex:0 0 auto"><span class="seg auto scroll" id="lr">${RANGES.map(([k, v]) => `<button data-r="${k}" class="${k === S.logRange ? 'on' : ''}">${v}</button>`).join('')}</span>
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
    <button class="btn primary" id="dvoice">🎤 Bolke task do</button>
    <span class="seg scroll" id="dr">${RANGES.map(([k, v]) => `<button data-r="${k}" class="${k === S.dashRange ? 'on' : ''}">${v}</button>`).join('')}</span></div>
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
          ${summary ? `<div class="summary">${esc(summary.content)}</div>` : '<div class="muted">8:30 PM ke baad Dashboard kholte hi apne aap banega. Abhi chahiye to "Banao" dabao.</div>'}</div>` : ''}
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
  $('#dvoice').onclick = () => voiceModal('Bolke task do', 'Jaise: "Rahul, is hafte Amazon JE ke 5 table cover ka A+ content banana hai. Kal tak Flipkart ke return claims ka follow-up karo, urgent."');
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
      <div class="spacer"></div><button class="btn primary" id="adduser">Add karo</button></div></div>
    <div class="grid g2" style="margin-top:16px"><div class="card" id="ntimes"><div class="muted">Load ho raha hai…</div></div>
      <div class="card"><h2>Aapke notifications</h2><p class="muted" style="margin-top:0">Is phone/PC pe push chalu karna, test bhejna, aur kaunse type aayein — sab yahan.</p>
        <button class="btn primary" id="myprefs">Notification settings kholo</button></div></div>`;
  settingsNotifCard($('#ntimes')).catch((e) => toast(e.message, true));
  $('#myprefs').onclick = guard(notifPrefs);
  $$('[data-pin]').forEach((b) => b.onclick = () => changePin(Number(b.dataset.pin), `${b.dataset.name} ka naya PIN`));
  $$('[data-act]').forEach((b) => b.onclick = guard(async () => { await api('/users/' + b.dataset.act, { method: 'PATCH', body: { active: b.dataset.on === '1' } }); render(); }));
  $('#adduser').onclick = guard(async () => { await api('/users', { body: { name: $('#nu').value, pin: $('#npn').value } }); toast('Employee add ho gaya'); render(); });
}

// ---------- ICONS (bottom nav on phone) ----------
const ic = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  today: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  dash: ic('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  tasks: ic('<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>'),
  logs: ic('<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/>'),
  settings: ic('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  guide: ic('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>'),
};

// ---------- GUIDE ----------
function viewGuide() {
  const emp = `<div class="card"><h2>Employee ka din: 3 kaam</h2>
    <ol class="steps">
      <li><b>Subah:</b> <i>Aaj</i> tab kholo. <i>Mere tasks</i> mein Late aur Aaj due pehle dekho.</li>
      <li><b>Din bhar:</b> jab bhi 1–2 kaam khatam ho, <b>🎤 mic</b> dabao aur bol do. Phir <i>Samjho</i> dabao. AI teen hisse banayega:
        <ul><li><span class="dot log"></span> <b>Kaam kiya</b>: aapka log</li><li><span class="dot task"></span> <b>Naye tasks</b>: jo aage karna hai</li><li><span class="dot upd"></span> <b>Task updates</b>: kisi task ka status (done / atka / chal raha)</li></ul>
        Ek baar check karo, galat ho to wahin theek karo, phir <i>Sab save karo</i>. Bas.</li>
      <li><b>Shaam:</b> <i>Din band karo</i> dabao. Har task ka status chuno. Atka hai to reason likhna zaroori hai.</li>
    </ol>
    <p class="muted">Lamba kaam ho (jaise 2 ghante cataloging) to <i>Manual entry / Timer</i> kholo → Timer shuru → kaam ke baad Stop.</p></div>`;
  const own = `<div class="card"><h2>Mayank (owner) ka din</h2>
    <ol class="steps">
      <li><b>Task dena:</b> Dashboard pe <b>🎤 Bolke task do</b>. Jaise "is hafte Amazon JE ke 5 ASIN ka A+ banana hai". Ya Tasks → + Naya task (1 din / 3 din / 1 hafta).</li>
      <li><b>Din mein 1–2 baar:</b> Dashboard ka <b>Dhyan do</b> box dekho: late, atke hue, 2 din se update nahi, 3 din se koi account chhoota hua.</li>
      <li><b>Raat 8:30 ke baad:</b> Dashboard kholo, AI summary apne aap ban jayega. 5 line mein poora din.</li>
      <li><b>Hafte mein 1 baar:</b> range <i>Ye hafta</i> → Time kahan gaya + Platform × Account. Kaunsa account neglect ho raha hai, wahi baat karo.</li>
    </ol></div>`;
  view().innerHTML = `<div class="pagehead"><div><h1>Kaise use karein</h1><p>5 minute mein samjho. Employee ke saath ek baar saath baith ke padh lo.</p></div></div>
    <div class="grid g2">${S.me.role === 'owner' ? own + emp : emp + own}</div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><h2>Kaise bolein taaki AI sahi samjhe</h2>
        <p>Har kaam mein ye 4 cheez bolo: <b>platform + account + kya kiya (number ke saath) + proof</b>. Time optional hai.</p>
        <div class="say">"Flipkart MVNK pe 3 bath mat listing live ki, FSN BMTH4K6, aadha ghanta laga"</div>
        <div class="say">"Meesho Jainco ke 2 campaign pause kiye, ROI 3 se kam tha, campaign 0398 aur 0401"</div>
        <div class="say">"Return claim wala task atka hai, Flipkart support ka reply nahi aaya"</div>
        <div class="say">"Bath mat wala task done"</div>
        <div class="say">"Kal tak Amazon JE ke 5 table cover ka A+ banana hai, urgent"</div>
        <p class="muted">Ek saath 3–4 kaam bol sakte ho. "MVNK", "JE / Jainco", "dono" — sab samajh aata hai.</p></div>
      <div class="card"><h2>Rules (simple)</h2>
        <ul class="plain">
          <li><b>Proof</b> jahan ho sake daalo: SKU, ASIN, FSN, campaign ID, order ID, link. Dashboard pe dikhta hai kitne % kaam mein proof hai.</li>
          <li><b>Atka hua</b> task ka reason hamesha likho, taaki pata ho kisse baat karni hai.</li>
          <li>Employee khud task add kar sakta hai. Approval nahi chahiye, bas uspe <span class="badge emp">Employee ne add kiya</span> tag lagta hai.</li>
          <li>Galti ho gayi? Entry pe <i>Edit</i> dabao. Task pe click karke edit / delete.</li>
          <li>Koi screen tracking ya screenshot nahi. Jo log hota hai, wahi dikhta hai.</li>
        </ul>
        <h3>Status ka matlab</h3>
        <div class="list"><div><b class="st-todo">Shuru nahi</b> — abhi haath nahi lagaya</div><div><b class="st-in_progress">Chal raha</b> — kaam ho raha hai</div>
        <div><b class="st-blocked">Atka hua</b> — kisi aur pe ruka hai (reason ke saath)</div><div><b class="st-done">Done</b> — poora ho gaya</div></div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>🔔 Notifications</h2>
      <ul class="plain"><li>Upar 🔔 dabao: saare notifications, naye wale bold. Kisi pe click karo to seedha us task / page pe pahunchoge.</li>
      <li><b>Phone pe pop-up</b> ke liye 🔔 → <i>Chalu karo</i>. iPhone pe pehle app ko Home Screen pe add karna zaroori hai. Har phone / PC pe ek baar chalu karna padta hai.</li>
      <li><b>Employee ko:</b> naya task, deadline badli, subah ki list, aaj due, "din band karo", timer bhool gaye, Mayank ka message.</li>
      <li><b>Mayank ko:</b> employee ne task add kiya, task atka (reason ke saath), task done, din band hua / nahi hua, dopahar tak koi entry nahi, late tasks, raat ka AI summary, galat PIN.</li>
      <li>Kisi task pe click karke neeche <i>message</i> bhej sakte ho — dusre ko notification jayega.</li>
      <li><b>🚨 Emergency</b> (task ke andar ya 🔔 mein): dusre ka screen laal ho jayega aur "Dekh liya" dabane tak hatega nahi. Phone pe bhi zor se aata hai, mute nahi hota, 10 min mein jawab na aaye to dobara bajta hai (3 baar tak). Dekhne pe bhejne wale ko "✓ dekh li" aata hai. Sirf asli emergency ke liye — account warning, listing band, payment ruka.</li>
      <li>⚙︎ se chuno kaunse phone pe aayein. Timings (subah report kab, din band reminder kab) Mayank Settings mein badal sakte hain.</li></ul></div>
    <div class="card" style="margin-top:16px"><h2>Phone pe app install karo</h2>
      <ul class="plain"><li><b>Android (Chrome):</b> app kholo → ⋮ menu → <i>Install app</i> / <i>Add to Home screen</i>.</li>
      <li><b>iPhone (Safari):</b> Share button → <i>Add to Home Screen</i>.</li>
      <li>Pehli baar mic dabane pe <b>Allow</b> karna. Voice ke liye internet chahiye. Agar mic button na dikhe to keyboard ka 🎤 use karo, wo bhi chalega.</li></ul></div>`;
}

// PWA: service worker (offline shell + installable)
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

// ---------- NOTIFICATIONS ----------
const NOTIF_GROUP = { task_assigned: 'task', task_changed: 'task', staff_task: 'task', task_removed: 'task', task_status: 'task',
  task_done: 'ok', day_closed: 'ok', task_blocked: 'bad', overdue: 'bad', security: 'bad', no_activity: 'bad', close_missing: 'bad',
  digest: 'rem', due_today: 'rem', close_reminder: 'rem', long_timer: 'rem', summary_ready: 'rem', ping: 'msg' };
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'abhi'; if (m < 60) return `${m} min`; if (m < 1440) return `${Math.floor(m / 60)} ghante`;
  return fmtDate(istDayOf(iso));
};
const b64uBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function refreshBadge() {
  if (!S.me) return;
  try {
    const { unread, emergencies } = await api('/notifications/count');
    S.unread = unread;
    showEmergencies(emergencies);
    const b = $('#bellcount');
    if (b) { b.textContent = unread > 99 ? '99+' : unread; b.classList.toggle('hidden', !unread); }
    if (navigator.setAppBadge) (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge()).catch(() => {});
  } catch {}
}
setInterval(() => { if (document.visibilityState === 'visible') refreshBadge(); }, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshBadge(); });

async function pushSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function enablePush() {
  if (!pushSupported()) throw new Error(isIOS && !standalone() ? 'iPhone pe pehle Share → "Add to Home Screen" karo, phir wahan se app kholke chalu karo' : 'Ye browser push notifications support nahi karta');
  if (!S.cfg.vapidPublicKey) throw new Error('Server pe push abhi set nahi hai (VAPID_JWK secret daalna hai)');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permission nahi mili. Browser settings → Notifications → Allow karo.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(S.cfg.vapidPublicKey) });
  await api('/push/subscribe', { body: sub.toJSON() });
}
async function disablePush() {
  const sub = await pushSub();
  if (sub) { await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
}
// after login: if this device already allowed push, link it to whoever just logged in
async function relinkPush() {
  try { if (pushSupported() && Notification.permission === 'granted') { const s = await pushSub(); if (s) await api('/push/subscribe', { body: s.toJSON() }); } } catch {}
}

function goTo(n) {
  if (n.task_id) { S.tab = 'tasks'; S.taskFilter = 'all'; S.openTaskId = n.task_id; return render(); }
  const own = S.me.role === 'owner';
  let tab = n.link || (own ? 'dash' : 'today');
  if (own && tab === 'today') tab = 'dash';
  if (!own && (tab === 'dash' || tab === 'settings')) tab = 'today';
  S.tab = tab; render(); window.scrollTo(0, 0);
}

async function openNotifById(id) {
  try {
    const { items } = await api('/notifications');
    const n = items.find((x) => x.id === Number(id));
    await api('/notifications/read', { body: { ids: [Number(id)] } });
    if (n) goTo(n); else refreshBadge();
  } catch (e) { toast(e.message, true); }
}

async function notifPanel() {
  const { items, unread } = await api('/notifications');
  const sub = await pushSub().catch(() => null);
  const showPushBanner = S.cfg.vapidPublicKey && !sub && (pushSupported() || isIOS);
  modal(`<h2 class="nhead">Notifications ${unread ? `<span class="badge high">${unread} naye</span>` : ''}
      <span class="row auto" style="flex:0 0 auto;gap:6px">${unread ? '<button class="btn small" data-all>Sab padh liya</button>' : ''}<button class="btn small" data-prefs>⚙︎</button></span></h2>
    <button class="btn sos small" data-sos style="margin-bottom:8px">🚨 Emergency bhejo ${S.me.role === 'owner' ? 'employee ko' : 'Mayank ko'}</button>
    ${showPushBanner ? `<div class="pushbar"><div><b>Phone / PC pe bhi notification chahiye?</b><div class="muted" style="font-size:13px">${isIOS && !standalone() ? 'iPhone: pehle Share → Add to Home Screen, phir wahan se app kholo.' : 'App band ho tab bhi aayega.'}</div></div><button class="btn primary small" data-push>Chalu karo</button></div>` : ''}
    <div class="nlist">${items.length ? items.map((n) => `<button class="nitem ${n.read_at ? '' : 'unread'}" data-n="${n.id}">
        <span class="ndot ${NOTIF_GROUP[n.type] || 'task'}"></span>
        <span class="nbody"><span class="ntitle">${esc(n.title)}</span>${n.body ? `<span class="ntext">${esc(n.body)}</span>` : ''}<span class="ntime">${ago(n.created_at)}</span></span>
      </button>`).join('') : '<div class="empty">Abhi koi notification nahi</div>'}</div>
    <div class="actions"><button class="btn" data-x>Band karo</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    const all = $('[data-all]', m);
    if (all) all.onclick = guard(async () => { await api('/notifications/read', { body: { all: true } }); close(); refreshBadge(); });
    $('[data-prefs]', m).onclick = () => { close(); notifPrefs(); };
    $('[data-sos]', m).onclick = async () => { close(); if (!S.openTasks) { try { S.openTasks = await api('/tasks?status=open'); } catch {} } emergencyForm(null); };
    const p = $('[data-push]', m);
    if (p) p.onclick = guard(async () => { await enablePush(); toast('Notifications chalu ✓'); close(); notifPanel(); });
    $('.nlist', m).onclick = guard(async (e) => {
      const b = e.target.closest('[data-n]'); if (!b) return;
      const n = items.find((x) => x.id === Number(b.dataset.n));
      if (!n.read_at) await api('/notifications/read', { body: { ids: [n.id] } });
      close(); refreshBadge(); goTo(n);
    });
  });
}

async function notifPrefs() {
  const prefs = await api('/prefs');
  const sub = await pushSub().catch(() => null);
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const state = !pushSupported() ? (isIOS && !standalone() ? 'iPhone pe Home Screen wale app se hi chalega' : 'Ye browser support nahi karta')
    : !prefs.pushReady ? 'Server pe push set nahi hai (VAPID_JWK)'
    : perm === 'denied' ? 'Browser ne block kiya hai — browser settings se Allow karo' : sub ? 'Is device pe chalu hai ✓' : 'Is device pe band hai';
  const off = new Set(prefs.pushOff);
  modal(`<h2>Notification settings</h2>
    <div class="pushbar"><div><b>Is device pe push</b><div class="muted" style="font-size:13px">${esc(state)}${prefs.devices ? ` · ${prefs.devices} device(s) jude` : ''}</div></div>
      <div class="row auto" style="flex:0 0 auto;gap:6px">${sub ? '<button class="btn small" data-test>Test bhejo</button><button class="btn small" data-off>Band karo</button>' : (pushSupported() && prefs.pushReady && perm !== 'denied' ? '<button class="btn primary small" data-on>Chalu karo</button>' : '')}</div></div>
    <h3>Phone pe kaunse aayein</h3>
    <p class="muted" style="margin-top:0;font-size:13px">App ke andar 🔔 list mein sab dikhenge. Yahan sirf phone/PC pop-up chuno.</p>
    <div class="toggles">${prefs.types.map((t) => `<label class="tog"><input type="checkbox" data-type="${t.key}" ${off.has(t.key) ? '' : 'checked'}><span>${esc(t.label)}</span></label>`).join('')}</div>
    <div class="actions"><button class="btn" data-x>Band karo</button></div>`, (m, close) => {
    $('[data-x]', m).onclick = close;
    const on = $('[data-on]', m), offB = $('[data-off]', m), test = $('[data-test]', m);
    if (on) on.onclick = guard(async () => { await enablePush(); toast('Chalu ✓'); close(); notifPrefs(); });
    if (offB) offB.onclick = guard(async () => { await disablePush(); toast('Is device pe band'); close(); notifPrefs(); });
    if (test) test.onclick = guard(async () => { await api('/push/test', { body: {} }); toast('Bheja — 5–10 second mein aana chahiye'); setTimeout(refreshBadge, 1500); });
    $('.toggles', m).onchange = guard(async () => {
      const pushOff = $$('[data-type]', m).filter((c) => !c.checked).map((c) => c.dataset.type);
      await api('/prefs', { method: 'PUT', body: { pushOff } });
      toast('Save ho gaya');
    });
  });
}

if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
  if (e.data?.type === 'open-notif' && S.me) openNotifById(e.data.id);
});

// ---------- EMERGENCY ----------
const EMERG_REASONS = {
  employee: ['Account pe warning / suspension', 'Listing band / suppressed', 'Payment / settlement issue', 'Ads budget khatam', 'Stock khatam', 'Customer complaint / escalation'],
  owner: ['Abhi call karo', 'Ye turant karo, baaki rok do', 'Is task pe kaam band karo'],
};
function emergencyForm(task) {
  const reasons = EMERG_REASONS[S.me.role === 'owner' ? 'owner' : 'employee'];
  const to = S.me.role === 'owner' ? (task?.assigned_to_name || 'employee') : 'Mayank';
  const tasks = S.openTasks || [];
  modal(`<h2 class="st-blocked">🚨 Emergency bhejo</h2>
    <p class="muted" style="margin-top:0">${esc(to)} ke phone pe laal alert jayega jo "Dekh liya" dabane tak hatega nahi, aur 10 min mein jawab na aaye to dobara bajega. Sirf asli emergency ke liye.</p>
    ${task ? `<div class="item" style="margin-bottom:8px"><b>${esc(task.title)}</b></div>` : `<label class="f">Task (optional)</label><select id="etask"><option value="">— Kisi task se nahi —</option>${tasks.map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}</select>`}
    <label class="f">Kya hua?</label>${chips('reason', reasons, null)}
    <textarea id="enote" rows="3" style="margin-top:8px" placeholder="Short mein likho: kya hua, kya chahiye" maxlength="500"></textarea>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn sos" data-ok>🚨 Bhejo</button></div>`, (m, close) => {
    bindChips(m, (k, v) => { const n = $('#enote', m); if (!n.value.trim()) n.value = v + ' — '; n.focus(); });
    $('[data-x]', m).onclick = close;
    $('[data-ok]', m).onclick = guard(async () => {
      const note = $('#enote', m).value.trim().replace(/\s*—\s*$/, '');
      if (!note) throw new Error('Kya hua, likho');
      const taskId = task ? task.id : ($('#etask', m).value || null);
      const r = await api('/emergency', { body: { taskId, note } });
      close(); toast(`🚨 Bhej diya (${r.sent}). Jab wo dekhenge, aapko pata chal jayega.`);
    });
  });
}

let emergEl = null;
function showEmergencies(list) {
  if (!list?.length) { if (emergEl) { emergEl.remove(); emergEl = null; } return; }
  const e = list[list.length - 1]; // oldest first
  if (emergEl && emergEl.dataset.id === String(e.id)) return;
  if (emergEl) emergEl.remove();
  if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 600]);
  emergEl = document.createElement('div');
  emergEl.className = 'sos-bg'; emergEl.dataset.id = e.id;
  emergEl.innerHTML = `<div class="sos-card" role="alertdialog" aria-labelledby="sos-t">
    <div class="sos-icon">🚨</div>
    <div class="sos-from">${esc(e.from_name)} · ${ago(e.created_at)} pehle${e.repushes ? ` · ${e.repushes + 1} baar bheja` : ''}</div>
    <h2 id="sos-t">${e.task_title ? esc(e.task_title) : 'Emergency'}</h2>
    <p class="sos-note">${esc(e.note)}</p>
    ${list.length > 1 ? `<div class="sos-more">+${list.length - 1} aur emergency</div>` : ''}
    <input type="text" id="sosreply" placeholder="Jawab (optional): jaise 'call kar raha hoon'" maxlength="300">
    <div class="sos-actions">${e.task_id ? '<button class="btn" data-task>Task kholo</button>' : ''}<button class="btn sos-ok" data-ack>✓ Dekh liya</button></div></div>`;
  document.body.appendChild(emergEl);
  $('[data-ack]', emergEl).onclick = guard(async () => {
    await api(`/emergency/${e.id}/ack`, { body: { reply: $('#sosreply', emergEl).value } });
    emergEl.remove(); emergEl = null; toast('Unhe bata diya ki aapne dekh liya'); refreshBadge();
  });
  const tb = $('[data-task]', emergEl);
  if (tb) tb.onclick = () => { emergEl.remove(); emergEl = null; S.tab = 'tasks'; S.taskFilter = 'all'; S.openTaskId = e.task_id; render(); }; // comes back on next check until acknowledged
}

// owner: notification timings card (rendered inside Settings)
async function settingsNotifCard(box) {
  const s = await api('/settings');
  const days = s.work_days.split(',');
  const DAYS = [['1', 'Som'], ['2', 'Mangal'], ['3', 'Budh'], ['4', 'Guru'], ['5', 'Shukra'], ['6', 'Shani'], ['0', 'Ravi']];
  const row = (k, label, hint) => `<div class="trow"><div><b>${label}</b><div class="muted" style="font-size:12px">${hint}</div></div><input type="time" data-k="${k}" value="${s[k]}"></div>`;
  box.innerHTML = `<h2>Notification timings</h2>
    ${row('digest_time', 'Subah ki report', 'Dono ko: aaj kya due / late; aapko kal ka hisaab')}
    ${row('inactivity_time', 'Koi entry nahi?', 'Tab tak kuch log nahi hua to dono ko')}
    ${row('due_time', 'Aaj due reminder', 'Employee ko: aaj ke open tasks')}
    ${row('close_time', '"Din band karo"', 'Employee ko, agar status nahi bataya')}
    ${row('summary_time', 'Raat ka summary', 'Aapko: AI summary + din band nahi hua')}
    <div class="trow"><div><b>Timer reminder</b><div class="muted" style="font-size:12px">Itne ghante se timer chal raha ho to</div></div><input type="number" min="1" max="12" data-k="long_timer_hours" value="${s.long_timer_hours}" style="width:90px"></div>
    <label class="f">Kaam ke din (in din hi time wale reminders aayenge)</label>
    <div class="chips" id="wdays">${DAYS.map(([v, l]) => `<button type="button" class="chip ${days.includes(v) ? 'on' : ''}" data-d="${v}">${l}</button>`).join('')}</div>
    <div class="spacer"></div>
    <div class="row"><button class="btn primary auto" data-save>Save</button><button class="btn auto" data-run title="Jo reminder ka time ho chuka hai aur aaj nahi gaya, wo abhi bhejo">Abhi check chalao</button></div>`;
  $('#wdays', box).onclick = (e) => { const c = e.target.closest('.chip'); if (c) c.classList.toggle('on'); };
  $('[data-save]', box).onclick = guard(async () => {
    const b = {}; $$('[data-k]', box).forEach((i) => { b[i.dataset.k] = i.value; });
    b.work_days = $$('#wdays .chip.on', box).map((c) => c.dataset.d).join(',');
    await api('/settings', { method: 'PUT', body: b }); toast('Timings save ho gayi');
  });
  $('[data-run]', box).onclick = guard(async () => {
    const r = await api('/admin/run-checks', { body: {} });
    toast(r.jobs.length ? `Chala: ${r.jobs.join(', ')} · ${r.notified} logon ko bheja` : (r.workday ? 'Abhi koi naya reminder due nahi' : 'Aaj chhutti ka din hai (settings)'));
    refreshBadge();
  });
}

// users list for owner task assignment
async function loadUsers() { if (S.me?.role === 'owner' && !S.users) { try { S.users = await api('/users'); } catch {} } }
const _render = render;
render = function () { _render(); loadUsers(); };

boot();
