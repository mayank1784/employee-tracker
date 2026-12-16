// Jainco Work Tracker — Cloudflare Worker API
import { DurableObject } from 'cloudflare:workers';
import { NOTIF_TYPES, notify, statusNotifs, createdNotifs, activeUsers, getSettings, cleanSettings, vapidPublicKey, runChecks, fmtDay } from './notify.js';
// Routes: /api/*  (everything else is served from ./public)

const PLATFORMS = ['Amazon', 'Flipkart', 'Meesho', 'Other'];
const ACCOUNTS = ['Jain Enterprises', 'MVNK Group', 'Both'];
const CATEGORIES = ['Ads', 'Cataloging', 'Pricing', 'Orders/Returns', 'Account Health', 'Images', 'Other'];
const STATUSES = ['todo', 'in_progress', 'blocked', 'done'];
const PRIORITIES = ['high', 'medium', 'low'];

const IST_OFFSET_MS = 330 * 60 * 1000;
const SESSION_DAYS = 30;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

// ---------- helpers ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
const fail = (message, status = 400) => json({ error: message }, status);

class HttpError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const bad = (m, s = 400) => { throw new HttpError(m, s); };

const nowISO = () => new Date().toISOString();
const istDate = (d = new Date()) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const addDays = (dateStr, n) => new Date(Date.parse(dateStr + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
// IST calendar day range -> [startUTC, endUTC)
function istRange(fromDate, toDate) {
  const start = new Date(Date.parse(fromDate + 'T00:00:00Z') - IST_OFFSET_MS).toISOString();
  const end = new Date(Date.parse(toDate + 'T00:00:00Z') - IST_OFFSET_MS + 86400000).toISOString();
  return [start, end];
}
const str = (v, max = 500) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);
const oneOf = (v, list, field, required = true) => {
  if (v === undefined || v === null || v === '') { if (required) bad(`${field} chahiye`); return null; }
  if (!list.includes(v)) bad(`${field} galat hai`);
  return v;
};

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
async function sha256(s) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }
async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return hex(bits);
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const validPin = (p) => typeof p === 'string' && /^\d{4,8}$/.test(p);

function getCookie(req, name) {
  const c = req.headers.get('cookie') || '';
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
function sessionCookie(token, maxAge) {
  return `jwt_sess=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function body(req) {
  try { return await req.json(); } catch { bad('JSON body chahiye'); }
}

// ---------- auth ----------
async function currentUser(req, env) {
  const token = getCookie(req, 'jwt_sess');
  if (!token) return null;
  const th = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`
  ).bind(th, nowISO()).first();
  return row || null;
}

// ---------- Gemini ----------
async function gemini(env, prompt, wantJson) {
  if (!env.GEMINI_API_KEY) bad('GEMINI_API_KEY set nahi hai (wrangler secret put GEMINI_API_KEY)', 500);
  const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const payload = { contents: [{ role: 'user', parts: [{ text: prompt }] }] };
  if (wantJson) payload.generationConfig = { responseMimeType: 'application/json' };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify(payload),
  });
  if (!r.ok) bad(`Gemini error ${r.status}: ${(await r.text()).slice(0, 300)}`, 502);
  const d = await r.json();
  const text = (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) bad('Gemini ne khali jawab diya', 502);
  return text;
}

function parseJsonLoose(text) {
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

// ---------- shaping ----------
function minutesOf(log, now = Date.now()) {
  if (log.ended_at) return log.minutes || 0;
  return Math.max(0, Math.round((now - Date.parse(log.started_at)) / 60000));
}

// Statements to insert one work-log entry. Minutes are optional (kaam > ghante).
function logInsert(DB, me, it) {
  const raw = it.minutes;
  const minutes = raw === null || raw === undefined || raw === '' ? null : Math.round(Number(raw));
  if (minutes !== null && (!Number.isFinite(minutes) || minutes < 1 || minutes > 720)) bad('Minutes 1 se 720 ke beech');
  const desc = str(it.description, 1000); if (!desc) bad('Kya kaam kiya, likho');
  let ended = new Date();
  if (isDate(it.date) && it.date !== istDate()) ended = new Date(Date.parse(it.date + 'T18:00:00Z') - IST_OFFSET_MS); // 6 PM IST that day
  const started = new Date(ended.getTime() - (minutes || 0) * 60000);
  const out = [DB.prepare(`INSERT INTO work_logs (user_id, task_id, platform, account, category, description, proof,
      started_at, ended_at, minutes, source) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(
    me.id, it.taskId ? Number(it.taskId) : null,
    oneOf(it.platform, PLATFORMS, 'Platform'), oneOf(it.account, ACCOUNTS, 'Account'), oneOf(it.category, CATEGORIES, 'Category'),
    desc, str(it.proof, 500), started.toISOString(), ended.toISOString(), minutes, it.source === 'ai' ? 'ai' : 'manual')];
  if (it.taskId) out.push(DB.prepare(`UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ? AND status = 'todo'`).bind(nowISO(), Number(it.taskId)));
  return out;
}

async function defaultAssignee(DB, me) {
  if (me.role !== 'owner') return me.id;
  const e = await DB.prepare("SELECT id FROM users WHERE role = 'employee' AND active = 1 ORDER BY id LIMIT 1").first();
  return e ? e.id : me.id;
}

function taskInsert(DB, me, b, assigned) {
  const title = str(b.title, 200); if (!title) bad('Task ka naam chahiye');
  const start = isDate(b.start_date) ? b.start_date : istDate();
  const due = isDate(b.due_date) ? b.due_date : start;
  if (due < start) bad('Deadline start se pehle nahi ho sakti');
  return DB.prepare(`INSERT INTO tasks (title, notes, platform, account, category, priority, start_date, due_date,
      assigned_to, created_by, created_by_role) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(
    title, str(b.notes, 2000),
    oneOf(b.platform, PLATFORMS, 'Platform', false), oneOf(b.account, ACCOUNTS, 'Account', false),
    oneOf(b.category, CATEGORIES, 'Category', false), oneOf(b.priority || 'medium', PRIORITIES, 'Priority'),
    start, due, assigned, me.id, me.role);
}

async function openEmergencies(DB, uid) {
  return (await DB.prepare(`SELECT e.id, e.note, e.created_at, e.task_id, e.repushes, t.title AS task_title, u.name AS from_name
      FROM emergencies e LEFT JOIN tasks t ON t.id = e.task_id JOIN users u ON u.id = e.from_user
      WHERE e.to_user = ? AND e.ack_at IS NULL ORDER BY e.id DESC LIMIT 5`).bind(uid).all()).results;
}

async function tasksById(DB, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const r = (await DB.prepare(`SELECT * FROM tasks WHERE id IN (${list.map(() => '?').join(',')})`).bind(...list).all()).results;
  return new Map(r.map((t) => [t.id, t]));
}

// Statements to change a task's status and record it in its history.
function statusUpdate(DB, me, it) {
  const id = Number(it.taskId);
  const s = oneOf(it.status, STATUSES, 'Status');
  const note = str(it.note, 500);
  if (s === 'blocked' && !note) bad('Atke hue task ka reason likho');
  return [
    DB.prepare(`UPDATE tasks SET status = ?, blocked_reason = ?, updated_at = ?,
        completed_at = CASE WHEN ? = 'done' THEN COALESCE(completed_at, ?) ELSE NULL END WHERE id = ?`)
      .bind(s, s === 'blocked' ? note : null, nowISO(), s, nowISO(), id),
    DB.prepare('INSERT INTO task_updates (task_id, user_id, status, note) VALUES (?,?,?,?)').bind(id, me.id, s, note),
  ];
}

// ---------- routes ----------
async function route(req, env, url, ctx) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = req.method;
  const DB = env.DB;

  // CSRF: state-changing requests must come from this origin
  if (method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) bad('Origin allowed nahi', 403);
  }

  // ----- public -----
  if (path === '/api/config' && method === 'GET') {
    const c = await DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    return json({ platforms: PLATFORMS, accounts: ACCOUNTS, categories: CATEGORIES, statuses: STATUSES,
      priorities: PRIORITIES, needsSetup: c.n === 0, today: istDate(), vapidPublicKey: vapidPublicKey(env) });
  }

  if (path === '/api/setup' && method === 'POST') {
    const c = await DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    if (c.n > 0) bad('Setup ho chuka hai', 409);
    const b = await body(req);
    const ownerName = str(b.ownerName, 60), empName = str(b.employeeName, 60);
    if (!ownerName || !empName) bad('Dono naam chahiye');
    if (!validPin(b.ownerPin) || !validPin(b.employeePin)) bad('PIN 4–8 digit ka hona chahiye');
    if (b.ownerPin === b.employeePin) bad('Dono PIN alag rakho');
    const s1 = randomHex(16), s2 = randomHex(16);
    await DB.batch([
      DB.prepare('INSERT INTO users (name, role, pin_hash, pin_salt) VALUES (?, ?, ?, ?)').bind(ownerName, 'owner', await hashPin(b.ownerPin, s1), s1),
      DB.prepare('INSERT INTO users (name, role, pin_hash, pin_salt) VALUES (?, ?, ?, ?)').bind(empName, 'employee', await hashPin(b.employeePin, s2), s2),
    ]);
    return json({ ok: true });
  }

  if (path === '/api/users/public' && method === 'GET') {
    const r = await DB.prepare('SELECT id, name, role FROM users WHERE active = 1 ORDER BY role DESC, id').all();
    return json(r.results);
  }

  if (path === '/api/login' && method === 'POST') {
    const b = await body(req);
    const u = await DB.prepare('SELECT * FROM users WHERE id = ? AND active = 1').bind(Number(b.userId)).first();
    if (!u) bad('User nahi mila', 404);
    if (u.locked_until && u.locked_until > nowISO()) bad(`Bahut galat try. ${LOCK_MINUTES} minute baad try karo`, 429);
    const ok = validPin(b.pin) && safeEqual(await hashPin(b.pin, u.pin_salt), u.pin_hash);
    if (!ok) {
      const fc = u.failed_count + 1;
      const lock = fc >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null;
      await DB.prepare('UPDATE users SET failed_count = ?, locked_until = ? WHERE id = ?').bind(lock ? 0 : fc, lock, u.id).run();
      if (lock) {
        const { owners } = await activeUsers(DB);
        await notify(env, ctx, owners.map((o) => ({ userId: o.id, type: 'security', link: 'settings', dedupe: `lock:${u.id}:${lock}`,
          title: `${u.name} ka account ${LOCK_MINUTES} min ke liye lock`, body: `${MAX_FAILED} baar galat PIN daala gaya. Aap nahi the to PIN badal do.` })));
      }
      bad('PIN galat hai', 401);
    }
    const token = randomHex(32);
    const exp = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
    await DB.batch([
      DB.prepare('UPDATE users SET failed_count = 0, locked_until = NULL WHERE id = ?').bind(u.id),
      DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), u.id, exp),
      DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(nowISO()),
    ]);
    return json({ id: u.id, name: u.name, role: u.role }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  if (path === '/api/logout' && method === 'POST') {
    const token = getCookie(req, 'jwt_sess');
    if (token) await DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
  }

  // ----- authenticated -----
  const me = await currentUser(req, env);
  if (!me) bad('Login karo', 401);
  const isOwner = me.role === 'owner';

  if (path === '/api/me' && method === 'GET') return json(me);

  // users
  if (path === '/api/users' && method === 'GET') {
    const r = await DB.prepare('SELECT id, name, role, active FROM users ORDER BY id').all();
    return json(r.results);
  }
  if (path === '/api/users' && method === 'POST') {
    if (!isOwner) bad('Sirf owner', 403);
    const b = await body(req);
    const name = str(b.name, 60);
    if (!name || !validPin(b.pin)) bad('Naam aur 4–8 digit PIN chahiye');
    const s = randomHex(16);
    const r = await DB.prepare('INSERT INTO users (name, role, pin_hash, pin_salt) VALUES (?, ?, ?, ?)')
      .bind(name, 'employee', await hashPin(b.pin, s), s).run();
    return json({ id: r.meta.last_row_id });
  }
  let m = path.match(/^\/api\/users\/(\d+)$/);
  if (m && method === 'PATCH') {
    const id = Number(m[1]);
    if (!isOwner && id !== me.id) bad('Sirf apna PIN badal sakte ho', 403);
    const b = await body(req);
    if (b.pin !== undefined) {
      if (!validPin(b.pin)) bad('PIN 4–8 digit ka hona chahiye');
      const s = randomHex(16);
      await DB.prepare('UPDATE users SET pin_hash = ?, pin_salt = ?, failed_count = 0, locked_until = NULL WHERE id = ?')
        .bind(await hashPin(b.pin, s), s, id).run();
    }
    if (b.name !== undefined && isOwner) {
      const n = str(b.name, 60); if (!n) bad('Naam chahiye');
      await DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(n, id).run();
    }
    if (b.active !== undefined && isOwner && id !== me.id) {
      await DB.prepare('UPDATE users SET active = ? WHERE id = ?').bind(b.active ? 1 : 0, id).run();
    }
    return json({ ok: true });
  }

  // ----- tasks -----
  if (path === '/api/tasks' && method === 'GET') {
    const where = [], args = [];
    const status = url.searchParams.get('status');
    if (status === 'open') where.push("t.status != 'done'");
    else if (status) { where.push('t.status = ?'); args.push(oneOf(status, STATUSES, 'status')); }
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (from && to && isDate(from) && isDate(to)) {
      // tasks overlapping the window, plus anything still open from before
      where.push("((t.start_date <= ? AND t.due_date >= ?) OR (t.status != 'done' AND t.due_date < ?))");
      args.push(to, from, from);
    }
    const sql = `SELECT t.*, cu.name AS created_by_name, au.name AS assigned_to_name,
        (SELECT COALESCE(SUM(minutes),0) FROM work_logs w WHERE w.task_id = t.id AND w.ended_at IS NOT NULL) AS minutes_spent,
        (SELECT COUNT(*) FROM work_logs w WHERE w.task_id = t.id) AS log_count,
        (SELECT note FROM task_updates u WHERE u.task_id = t.id ORDER BY u.id DESC LIMIT 1) AS last_note,
        (SELECT created_at FROM task_updates u WHERE u.task_id = t.id ORDER BY u.id DESC LIMIT 1) AS last_update_at
      FROM tasks t LEFT JOIN users cu ON cu.id = t.created_by LEFT JOIN users au ON au.id = t.assigned_to
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE t.status WHEN 'done' THEN 1 ELSE 0 END, t.due_date,
        CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.id DESC
      LIMIT 500`;
    const r = await DB.prepare(sql).bind(...args).all();
    return json(r.results);
  }

  if (path === '/api/tasks' && method === 'POST') {
    const b = await body(req);
    const assigned = b.assigned_to ? Number(b.assigned_to) : await defaultAssignee(DB, me);
    const r = await taskInsert(DB, me, b, assigned).run();
    const id = r.meta.last_row_id;
    const t = await DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
    await notify(env, ctx, createdNotifs(me, await activeUsers(DB), [t]));
    return json({ id });
  }

  m = path.match(/^\/api\/tasks\/(\d+)$/);
  if (m && method === 'PATCH') {
    const id = Number(m[1]);
    const t = await DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
    if (!t) bad('Task nahi mila', 404);
    const b = await body(req);
    const sets = [], args = [];
    const set = (col, val) => { sets.push(`${col} = ?`); args.push(val); };
    if (b.title !== undefined) { const v = str(b.title, 200); if (!v) bad('Task ka naam chahiye'); set('title', v); }
    if (b.notes !== undefined) set('notes', str(b.notes, 2000));
    if (b.platform !== undefined) set('platform', oneOf(b.platform, PLATFORMS, 'Platform', false));
    if (b.account !== undefined) set('account', oneOf(b.account, ACCOUNTS, 'Account', false));
    if (b.category !== undefined) set('category', oneOf(b.category, CATEGORIES, 'Category', false));
    if (b.priority !== undefined) set('priority', oneOf(b.priority, PRIORITIES, 'Priority'));
    const start = b.start_date !== undefined ? (isDate(b.start_date) ? b.start_date : bad('Start date galat')) : t.start_date;
    const due = b.due_date !== undefined ? (isDate(b.due_date) ? b.due_date : bad('Deadline galat')) : t.due_date;
    if (due < start) bad('Deadline start se pehle nahi ho sakti');
    if (b.start_date !== undefined) set('start_date', start);
    if (b.due_date !== undefined) set('due_date', due);
    if (b.assigned_to !== undefined) set('assigned_to', b.assigned_to ? Number(b.assigned_to) : null);
    if (b.status !== undefined) {
      const s = oneOf(b.status, STATUSES, 'Status');
      set('status', s);
      set('completed_at', s === 'done' ? (t.completed_at || nowISO()) : null);
      if (s === 'blocked') set('blocked_reason', str(b.blocked_reason, 500));
      else set('blocked_reason', null);
    }
    if (!sets.length) return json({ ok: true });
    set('updated_at', nowISO());
    args.push(id);
    const stmts = [DB.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).bind(...args)];
    if (b.status !== undefined && b.status !== t.status) {
      stmts.push(DB.prepare('INSERT INTO task_updates (task_id, user_id, status, note) VALUES (?,?,?,?)')
        .bind(id, me.id, b.status, str(b.blocked_reason || b.note, 500)));
    }
    await DB.batch(stmts);
    const users = await activeUsers(DB);
    const items = statusNotifs(me, users, b.status !== undefined ? [{ task: t, status: b.status, note: str(b.blocked_reason || b.note, 500) }] : []);
    // owner changed deadline / priority / title of someone else's task
    const changed = [];
    if (b.due_date !== undefined && b.due_date !== t.due_date) changed.push(`Deadline: ${fmtDay(b.due_date)}`);
    if (b.priority !== undefined && b.priority !== t.priority) changed.push(`Priority: ${b.priority}`);
    if (b.title !== undefined && str(b.title, 200) !== t.title) changed.push('Naam badla');
    const assignee = b.assigned_to !== undefined ? (b.assigned_to ? Number(b.assigned_to) : null) : t.assigned_to;
    if (isOwner && assignee && assignee !== me.id) {
      if (assignee !== t.assigned_to) items.push(...createdNotifs(me, users, [{ ...t, ...(b.title ? { title: str(b.title, 200) } : {}), due_date: due, assigned_to: assignee }]));
      else if (changed.length) items.push({ userId: assignee, type: 'task_changed', taskId: id, link: 'tasks', title: `Task badla: ${str(b.title, 200) || t.title}`, body: changed.join(' · ') });
    }
    await notify(env, ctx, items);
    return json({ ok: true });
  }
  if (m && method === 'DELETE') {
    const id = Number(m[1]);
    const t = await DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
    if (!t) bad('Task nahi mila', 404);
    if (!isOwner && t.created_by !== me.id) bad('Sirf apna banaya task delete kar sakte ho', 403);
    await DB.batch([
      DB.prepare('UPDATE work_logs SET task_id = NULL WHERE task_id = ?').bind(id),
      DB.prepare('DELETE FROM task_updates WHERE task_id = ?').bind(id),
      DB.prepare('UPDATE notifications SET task_id = NULL WHERE task_id = ?').bind(id),
      DB.prepare('UPDATE emergencies SET task_id = NULL WHERE task_id = ?').bind(id),
      DB.prepare('DELETE FROM tasks WHERE id = ?').bind(id),
    ]);
    if (isOwner && t.assigned_to && t.assigned_to !== me.id && t.status !== 'done')
      await notify(env, ctx, [{ userId: t.assigned_to, type: 'task_removed', link: 'tasks', title: `Task hata diya: ${t.title}`, body: `${me.name} ne delete kiya` }]);
    return json({ ok: true });
  }

  // daily close: many task status updates at once
  if (path === '/api/tasks/close-day' && method === 'POST') {
    const b = await body(req);
    const items = Array.isArray(b.updates) ? b.updates.slice(0, 100) : bad('updates chahiye');
    const before = await tasksById(DB, items.map((it) => Number(it.taskId)));
    const stmts = items.flatMap((it) => statusUpdate(DB, me, it));
    if (stmts.length) await DB.batch(stmts);
    const users = await activeUsers(DB);
    const out = statusNotifs(me, users, items.map((it) => ({ task: before.get(Number(it.taskId)), status: it.status, note: str(it.note, 500) })));
    if (!isOwner && items.length) {
      const c = { done: 0, in_progress: 0, blocked: 0, todo: 0 };
      items.forEach((it) => { c[it.status] = (c[it.status] || 0) + 1; });
      const atka = items.filter((it) => it.status === 'blocked').map((it) => `• ${before.get(Number(it.taskId))?.title}: ${str(it.note, 120)}`);
      for (const o of users.owners) out.push({ userId: o.id, type: 'day_closed', link: 'dash', dedupe: `dayclose:${me.id}:${istDate()}:${Date.now()}`,
        title: `${me.name} ne din band kiya`, body: [`${c.done} done · ${c.in_progress} chal rahe · ${c.blocked} atke`, ...atka].join('\n') });
    }
    await notify(env, ctx, out);
    return json({ ok: true, count: items.length });
  }

  m = path.match(/^\/api\/tasks\/(\d+)\/updates$/);
  if (m && method === 'GET') {
    const r = await DB.prepare(`SELECT u.*, us.name AS user_name FROM task_updates u JOIN users us ON us.id = u.user_id
      WHERE task_id = ? ORDER BY u.id DESC LIMIT 100`).bind(Number(m[1])).all();
    return json(r.results);
  }

  // ----- work logs -----
  if (path === '/api/logs' && method === 'GET') {
    const from = url.searchParams.get('from') || istDate();
    const to = url.searchParams.get('to') || from;
    if (!isDate(from) || !isDate(to)) bad('Date galat');
    const [s, e] = istRange(from, to);
    const args = [s, e];
    let extra = '';
    const uid = url.searchParams.get('userId');
    if (!isOwner) { extra = ' AND w.user_id = ?'; args.push(me.id); }
    else if (uid) { extra = ' AND w.user_id = ?'; args.push(Number(uid)); }
    const r = await DB.prepare(`SELECT w.*, u.name AS user_name, t.title AS task_title FROM work_logs w
      JOIN users u ON u.id = w.user_id LEFT JOIN tasks t ON t.id = w.task_id
      WHERE w.started_at >= ? AND w.started_at < ?${extra} ORDER BY w.started_at DESC LIMIT 1000`).bind(...args).all();
    const now = Date.now();
    return json(r.results.map((l) => ({ ...l, live_minutes: minutesOf(l, now) })));
  }

  if (path === '/api/logs' && method === 'POST') {
    const b = await body(req);
    const list = Array.isArray(b.entries) ? b.entries.slice(0, 50) : [b];
    await DB.batch(list.flatMap((it) => logInsert(DB, me, it)));
    return json({ ok: true, count: list.length });
  }

  m = path.match(/^\/api\/logs\/(\d+)$/);
  if (m && (method === 'PATCH' || method === 'DELETE')) {
    const id = Number(m[1]);
    const l = await DB.prepare('SELECT * FROM work_logs WHERE id = ?').bind(id).first();
    if (!l) bad('Entry nahi mili', 404);
    if (!isOwner && l.user_id !== me.id) bad('Sirf apni entry', 403);
    if (method === 'DELETE') { await DB.prepare('DELETE FROM work_logs WHERE id = ?').bind(id).run(); return json({ ok: true }); }
    const b = await body(req);
    const sets = [], args = [];
    const set = (c, v) => { sets.push(`${c} = ?`); args.push(v); };
    if (b.description !== undefined) { const v = str(b.description, 1000); if (!v) bad('Description khali'); set('description', v); }
    if (b.proof !== undefined) set('proof', str(b.proof, 500));
    if (b.platform !== undefined) set('platform', oneOf(b.platform, PLATFORMS, 'Platform'));
    if (b.account !== undefined) set('account', oneOf(b.account, ACCOUNTS, 'Account'));
    if (b.category !== undefined) set('category', oneOf(b.category, CATEGORIES, 'Category'));
    if (b.taskId !== undefined) set('task_id', b.taskId ? Number(b.taskId) : null);
    if (b.minutes !== undefined && l.ended_at) {
      const mm = b.minutes === null || b.minutes === '' ? null : Math.round(Number(b.minutes));
      if (mm !== null && !(mm >= 1 && mm <= 720)) bad('Minutes 1 se 720 ke beech');
      set('minutes', mm);
      set('started_at', new Date(Date.parse(l.ended_at) - (mm || 0) * 60000).toISOString());
    }
    if (!sets.length) return json({ ok: true });
    args.push(id);
    await DB.prepare(`UPDATE work_logs SET ${sets.join(', ')} WHERE id = ?`).bind(...args).run();
    return json({ ok: true });
  }

  // ----- timer -----
  if (path === '/api/timer' && method === 'GET') {
    const r = await DB.prepare(`SELECT w.*, t.title AS task_title FROM work_logs w LEFT JOIN tasks t ON t.id = w.task_id
      WHERE w.user_id = ? AND w.ended_at IS NULL ORDER BY w.id DESC LIMIT 1`).bind(me.id).first();
    return json(r || null);
  }
  if (path === '/api/timer/start' && method === 'POST') {
    const b = await body(req);
    const desc = str(b.description, 1000); if (!desc) bad('Kya kaam kar rahe ho, likho');
    const now = new Date();
    const stmts = [];
    const running = await DB.prepare('SELECT * FROM work_logs WHERE user_id = ? AND ended_at IS NULL').bind(me.id).all();
    for (const r of running.results) {
      const mins = Math.max(1, Math.round((now - Date.parse(r.started_at)) / 60000));
      stmts.push(DB.prepare('UPDATE work_logs SET ended_at = ?, minutes = ? WHERE id = ?').bind(now.toISOString(), Math.min(mins, 720), r.id));
    }
    stmts.push(DB.prepare(`INSERT INTO work_logs (user_id, task_id, platform, account, category, description, proof, started_at, source)
        VALUES (?,?,?,?,?,?,?,?, 'timer')`).bind(me.id, b.taskId ? Number(b.taskId) : null,
      oneOf(b.platform, PLATFORMS, 'Platform'), oneOf(b.account, ACCOUNTS, 'Account'), oneOf(b.category, CATEGORIES, 'Category'),
      desc, str(b.proof, 500), now.toISOString()));
    if (b.taskId) stmts.push(DB.prepare(`UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ? AND status = 'todo'`).bind(now.toISOString(), Number(b.taskId)));
    await DB.batch(stmts);
    return json({ ok: true });
  }
  if (path === '/api/timer/stop' && method === 'POST') {
    const b = await body(req);
    const r = await DB.prepare('SELECT * FROM work_logs WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1').bind(me.id).first();
    if (!r) bad('Koi timer nahi chal raha', 404);
    const now = new Date();
    const mins = Math.min(720, Math.max(1, Math.round((now - Date.parse(r.started_at)) / 60000)));
    await DB.prepare('UPDATE work_logs SET ended_at = ?, minutes = ?, proof = COALESCE(?, proof), description = COALESCE(?, description) WHERE id = ?')
      .bind(now.toISOString(), mins, str(b.proof, 500), str(b.description, 1000), r.id).run();
    return json({ ok: true, minutes: mins });
  }

  // ----- AI: one voice/text note -> logs + new tasks + task updates -----
  if (path === '/api/ai/understand' && method === 'POST') {
    const b = await body(req);
    const text = str(b.text, 6000); if (!text) bad('Kuch bolo ya likho');
    const t = istDate();
    const tasks = (await DB.prepare(`SELECT id, title, status, platform, account, start_date, due_date FROM tasks
      WHERE status != 'done' ORDER BY due_date LIMIT 80`).all()).results;
    const weekday = new Date(t + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });
    const prompt = `You turn a spoken or typed note (Hinglish / Hindi in Devanagari / English) from an Indian e-commerce team into structured actions.
Business: PVC home furnishings sold on Amazon, Flipkart, Meesho under two seller accounts.
Speaker role: ${isOwner ? 'OWNER (Mayank) — usually assigns tasks or asks for status changes' : 'EMPLOYEE (e-commerce manager) — usually reports work done and task progress'}.
Today is ${weekday}, ${t} (IST).

Allowed values (use EXACTLY these strings):
platform: ${JSON.stringify(PLATFORMS)}
account: ${JSON.stringify(ACCOUNTS)}  (MVNK = "MVNK Group"; Jain / JE / Jainco = "Jain Enterprises"; dono / both = "Both")
category: ${JSON.stringify(CATEGORIES)}  (campaign/budget/bid/ROI/PLA/ads = Ads; listing/catalog/upload/title/bullets/QC = Cataloging; price/MRP/discount = Pricing; return/RTO/order/claim/dispatch = Orders/Returns; tier/metrics/AHR/penalty/policy/cancellation = Account Health; photo/image/A+/banner = Images)
status: "todo" | "in_progress" | "blocked" | "done"
priority: "high" | "medium" | "low"

Open tasks (id, title, status, dates):
${JSON.stringify(tasks)}

Split the note into three kinds of items:
1. "logs": work that was DONE or is being done ("kiya", "ho gaya", "daal diya", "check kiya"). One per distinct piece of work.
   {platform, account, category, description, proof, minutes, taskId}
   - description: short, Roman-script Hinglish, keep counts ("3 listings live ki").
   - proof: SKU / ASIN / FSN / campaign name or ID / order ID / link if mentioned, else null.
   - minutes: integer ONLY if time is said ("1 ghanta"=60, "aadha ghanta"=30, "20 min"=20), else null. Never guess.
   - taskId: id of the open task this work belongs to, or null.
   - If platform/account truly unclear: platform "Other", account "Both".
2. "newTasks": work that still HAS TO BE DONE and is not already an open task ("karna hai", "task do", "kal tak", "is hafte").
   {title, platform, account, category, priority, start_date, due_date, notes}
   - Dates as YYYY-MM-DD. "aaj" = ${t}; "kal" = next day; "parso" = +2; "3 din me" = due ${t} + 2; "is hafte / 1 hafta" = due ${t} + 6; weekday names = the next such day.
   - If no deadline is said, due_date = start_date = ${t}. priority "high" only if urgent words ("urgent", "jaldi", "zaroori"), else "medium".
3. "updates": status change of an EXISTING open task ("bath mat wala task done", "return claim atka hai", "aadha ho gaya").
   {taskId, status, note}
   - "done/ho gaya/complete" = done; "atka/ruka/wait/reply nahi aaya" = blocked (note = reason); progress = in_progress (note = what is left).
   - Only use ids from the open tasks list.

A single sentence can produce both a log and an update (e.g. "bath mat ki baaki 3 listing live kar di, task done" -> one log + update done).
If something cannot be understood, put a short Hinglish question in "unclear", else null.

Return JSON only:
{"logs":[...],"newTasks":[...],"updates":[...],"unclear":null}

Note:
"""${text}"""`;
    const out = parseJsonLoose(await gemini(env, prompt, true)) || {};
    const byId = new Map(tasks.map((x) => [x.id, x]));
    const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);
    const logs = (Array.isArray(out.logs) ? out.logs : []).slice(0, 20).map((e) => ({
      platform: pick(e.platform, PLATFORMS, 'Other'), account: pick(e.account, ACCOUNTS, 'Both'), category: pick(e.category, CATEGORIES, 'Other'),
      description: str(e.description, 1000) || '', proof: str(e.proof, 500),
      minutes: Number(e.minutes) >= 1 ? Math.min(720, Math.round(Number(e.minutes))) : null,
      taskId: byId.has(Number(e.taskId)) ? Number(e.taskId) : null,
      unsure: !PLATFORMS.includes(e.platform) || !ACCOUNTS.includes(e.account) || e.platform === 'Other',
    })).filter((e) => e.description);
    const newTasks = (Array.isArray(out.newTasks) ? out.newTasks : []).slice(0, 10).map((e) => {
      const start = isDate(e.start_date) && e.start_date >= t ? e.start_date : t;
      const due = isDate(e.due_date) && e.due_date >= start ? e.due_date : start;
      return { title: str(e.title, 200), platform: pick(e.platform, PLATFORMS, null), account: pick(e.account, ACCOUNTS, null),
        category: pick(e.category, CATEGORIES, null), priority: pick(e.priority, PRIORITIES, 'medium'), start_date: start, due_date: due, notes: str(e.notes, 1000) };
    }).filter((e) => e.title);
    const updates = (Array.isArray(out.updates) ? out.updates : []).slice(0, 20)
      .filter((u) => byId.has(Number(u.taskId)) && STATUSES.includes(u.status))
      .map((u) => ({ taskId: Number(u.taskId), title: byId.get(Number(u.taskId)).title, from: byId.get(Number(u.taskId)).status, status: u.status, note: str(u.note, 500) }));
    const unclear = str(out.unclear, 300);
    if (!logs.length && !newTasks.length && !updates.length) bad(unclear || 'AI ko is note se kuch samajh nahi aaya. Thoda detail mein bolo.');
    return json({ logs, newTasks, updates, unclear });
  }

  // apply reviewed AI items in one go (all or nothing)
  if (path === '/api/apply' && method === 'POST') {
    const b = await body(req);
    const logs = Array.isArray(b.logs) ? b.logs.slice(0, 50) : [];
    const newTasks = Array.isArray(b.newTasks) ? b.newTasks.slice(0, 20) : [];
    const updates = Array.isArray(b.updates) ? b.updates.slice(0, 50) : [];
    const assigned = await defaultAssignee(DB, me);
    const before = await tasksById(DB, updates.map((u) => Number(u.taskId)));
    const stmts = [
      ...newTasks.map((x) => taskInsert(DB, me, x, x.assigned_to ? Number(x.assigned_to) : assigned)),
      ...updates.flatMap((u) => statusUpdate(DB, me, u)),
      ...logs.flatMap((l) => logInsert(DB, me, { ...l, source: 'ai' })),
    ];
    if (!stmts.length) bad('Save karne ke liye kuch nahi');
    const res = await DB.batch(stmts);
    const newIds = res.slice(0, newTasks.length).map((r) => r.meta.last_row_id);
    const created = newIds.length ? await tasksById(DB, newIds) : new Map();
    const users = await activeUsers(DB);
    await notify(env, ctx, [
      ...createdNotifs(me, users, [...created.values()]),
      ...statusNotifs(me, users, updates.map((u) => ({ task: before.get(Number(u.taskId)), status: u.status, note: str(u.note, 500) }))),
    ]);
    return json({ ok: true, logs: logs.length, newTasks: newTasks.length, updates: updates.length });
  }

  // ----- notifications -----
  if (path === '/api/notifications' && method === 'GET') {
    const r = (await DB.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60').bind(me.id).all()).results;
    const unread = (await DB.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(me.id).first()).n;
    return json({ items: r, unread });
  }
  if (path === '/api/notifications/count' && method === 'GET') {
    const unread = (await DB.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(me.id).first()).n;
    return json({ unread, emergencies: await openEmergencies(DB, me.id) });
  }

  // ----- emergency alerts -----
  if (path === '/api/emergency' && method === 'POST') {
    const b = await body(req);
    const note = str(b.note, 500); if (!note) bad('Kya emergency hai, likho');
    const t = b.taskId ? await DB.prepare('SELECT id, title, assigned_to FROM tasks WHERE id = ?').bind(Number(b.taskId)).first() : null;
    if (b.taskId && !t) bad('Task nahi mila', 404);
    const users = await activeUsers(DB);
    let to = isOwner ? (t?.assigned_to && t.assigned_to !== me.id ? [t.assigned_to] : users.employees.map((e) => e.id)) : users.owners.map((o) => o.id);
    to = to.filter((id) => id !== me.id);
    if (!to.length) bad('Bhejne ke liye koi nahi mila');
    const res = await DB.batch(to.map((uid) => DB.prepare('INSERT INTO emergencies (from_user, to_user, task_id, note) VALUES (?,?,?,?)').bind(me.id, uid, t?.id || null, note)));
    await notify(env, ctx, to.map((uid, i) => ({ userId: uid, type: 'emergency', taskId: t?.id, link: t ? 'tasks' : null,
      dedupe: `emerg:${res[i].meta.last_row_id}:r0`, title: `🚨 EMERGENCY${t ? ': ' + t.title : ''}`, body: `${me.name}: ${note}` })));
    return json({ ok: true, sent: to.length });
  }
  m = path.match(/^\/api\/emergency\/(\d+)\/ack$/);
  if (m && method === 'POST') {
    const id = Number(m[1]);
    const e = await DB.prepare(`SELECT e.*, t.title AS task_title FROM emergencies e LEFT JOIN tasks t ON t.id = e.task_id WHERE e.id = ? AND e.to_user = ?`).bind(id, me.id).first();
    if (!e) bad('Emergency nahi mili', 404);
    if (e.ack_at) return json({ ok: true });
    const b = await body(req);
    const reply = str(b.reply, 300);
    await DB.batch([
      DB.prepare('UPDATE emergencies SET ack_at = ?, ack_reply = ? WHERE id = ?').bind(nowISO(), reply, id),
      DB.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND type = 'emergency' AND read_at IS NULL AND dedupe_key LIKE ?").bind(nowISO(), me.id, `emerg:${id}:%`),
    ]);
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(e.created_at)) / 60000));
    await notify(env, ctx, [{ userId: e.from_user, type: 'emergency_ack', taskId: e.task_id, link: e.task_id ? 'tasks' : null,
      title: `✓ ${me.name} ne emergency dekh li${e.task_title ? ': ' + e.task_title : ''}`, body: `${reply ? reply + ' · ' : ''}${mins} min mein jawab` }]);
    return json({ ok: true });
  }
  // used by the service worker when a push arrives
  if (path === '/api/notifications/feed' && method === 'GET') {
    const after = Number(url.searchParams.get('after')) || 0;
    const items = (await DB.prepare('SELECT id, type, title, body, task_id, link FROM notifications WHERE user_id = ? AND read_at IS NULL AND id > ? ORDER BY id DESC LIMIT 5')
      .bind(me.id, after).all()).results;
    const latest = items[0] || (await DB.prepare('SELECT id, type, title, body, task_id, link FROM notifications WHERE user_id = ? AND read_at IS NULL ORDER BY id DESC LIMIT 1').bind(me.id).first());
    const unread = (await DB.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(me.id).first()).n;
    return json({ items, latest: latest || null, unread });
  }
  if (path === '/api/notifications/read' && method === 'POST') {
    const b = await body(req);
    if (b.all) await DB.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').bind(nowISO(), me.id).run();
    else {
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 200);
      if (ids.length) await DB.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`).bind(nowISO(), me.id, ...ids).run();
    }
    return json({ ok: true });
  }
  if (path === '/api/ping' && method === 'POST') {
    const b = await body(req);
    const text = str(b.text, 400); if (!text) bad('Message khali hai');
    const t = b.taskId ? await DB.prepare('SELECT id, title, assigned_to FROM tasks WHERE id = ?').bind(Number(b.taskId)).first() : null;
    const users = await activeUsers(DB);
    let to = b.to ? [Number(b.to)] : isOwner ? (t?.assigned_to && t.assigned_to !== me.id ? [t.assigned_to] : users.employees.map((e) => e.id)) : users.owners.map((o) => o.id);
    to = to.filter((id) => id !== me.id && users.byId.has(id));
    if (!to.length) bad('Kisko bhejna hai, samajh nahi aaya');
    await notify(env, ctx, to.map((uid) => ({ userId: uid, type: 'ping', taskId: t?.id, link: t ? 'tasks' : (users.byId.get(uid).role === 'owner' ? 'dash' : 'today'),
      title: `${me.name}${t ? ' · ' + t.title : ''}`, body: text })));
    return json({ ok: true, sent: to.length });
  }
  if (path === '/api/push/subscribe' && method === 'POST') {
    const b = await body(req);
    const ep = str(b.endpoint, 1000);
    if (!ep || !/^https:\/\//.test(ep)) bad('Subscription galat');
    await DB.prepare(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, ua) VALUES (?,?,?,?,?)
        ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, fail_count = 0`)
      .bind(me.id, ep, str(b.keys?.p256dh, 200), str(b.keys?.auth, 100), str(req.headers.get('user-agent'), 200)).run();
    return json({ ok: true });
  }
  if (path === '/api/push/unsubscribe' && method === 'POST') {
    const b = await body(req);
    await DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(str(b.endpoint, 1000), me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/push/test' && method === 'POST') {
    await notify(env, ctx, [{ userId: me.id, type: 'ping', link: isOwner ? 'dash' : 'today', title: 'Test notification ✓', body: 'Notifications chal rahe hain.' }]);
    return json({ ok: true });
  }
  if (path === '/api/prefs' && method === 'GET') {
    const p = await DB.prepare('SELECT push_off FROM user_prefs WHERE user_id = ?').bind(me.id).first();
    const types = Object.entries(NOTIF_TYPES).filter(([, v]) => !v.locked && (v.to === 'both' || v.to === me.role)).map(([k, v]) => ({ key: k, label: v.label }));
    const subs = (await DB.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id = ?').bind(me.id).first()).n;
    return json({ pushOff: p ? JSON.parse(p.push_off) : [], types, pushReady: !!env.VAPID_JWK, devices: subs });
  }
  if (path === '/api/prefs' && method === 'PUT') {
    const b = await body(req);
    const off = (Array.isArray(b.pushOff) ? b.pushOff : []).filter((k) => k in NOTIF_TYPES);
    await DB.prepare('INSERT INTO user_prefs (user_id, push_off) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET push_off = excluded.push_off')
      .bind(me.id, JSON.stringify(off)).run();
    return json({ ok: true });
  }
  if (path === '/api/settings' && method === 'GET') {
    if (!isOwner) bad('Sirf owner', 403);
    return json(await getSettings(DB));
  }
  if (path === '/api/settings' && method === 'PUT') {
    if (!isOwner) bad('Sirf owner', 403);
    let clean; try { clean = cleanSettings(await body(req)); } catch (e) { bad(e.message); }
    const keys = Object.keys(clean);
    if (keys.length) await DB.batch(keys.map((k) => DB.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, clean[k])));
    return json(await getSettings(DB));
  }
  if (path === '/api/admin/run-checks' && method === 'POST') {
    if (!isOwner) bad('Sirf owner', 403);
    return json(await runChecks(env, { makeDailySummary }));
  }

  // ----- dashboard -----
  if (path === '/api/dashboard' && method === 'GET') {
    const from = url.searchParams.get('from') || istDate();
    const to = url.searchParams.get('to') || from;
    if (!isDate(from) || !isDate(to)) bad('Date galat');
    return json(await dashboard(env, from, to, isOwner ? null : me.id));
  }

  // ----- summaries -----
  if (path === '/api/summaries' && method === 'GET') {
    const date = url.searchParams.get('date') || istDate();
    const r = await DB.prepare("SELECT * FROM summaries WHERE kind = 'daily' AND period = ?").bind(date).first();
    if (r || !isOwner || !isDate(date)) return json(r || null);
    // No cron needed: build the summary the first time the owner looks at a finished day
    // (any past day, or today after 8:30 PM IST). One Gemini call per day, only if someone looks.
    const istNow = new Date(Date.now() + IST_OFFSET_MS);
    const dayOver = date < istDate() || (date === istDate() && istNow.getUTCHours() * 60 + istNow.getUTCMinutes() >= 20 * 60 + 30);
    if (!dayOver || !env.GEMINI_API_KEY) return json(null);
    try { return json(await makeDailySummary(env, date)); } catch (e) { console.error('auto summary failed', e); return json(null); }
  }
  if (path === '/api/ai/summary' && method === 'POST') {
    if (!isOwner) bad('Sirf owner', 403);
    const b = await body(req);
    const date = isDate(b.date) ? b.date : istDate();
    return json(await makeDailySummary(env, date));
  }

  bad('Route nahi mila', 404);
}

// ---------- dashboard data ----------
async function dashboard(env, from, to, userId) {
  const DB = env.DB;
  const [s, e] = istRange(from, to);
  const today = istDate();
  const uf = userId ? ' AND user_id = ?' : '';
  const ua = userId ? [userId] : [];

  const logs = (await DB.prepare(`SELECT * FROM work_logs WHERE started_at >= ? AND started_at < ?${uf}`).bind(s, e, ...ua).all()).results;
  const now = Date.now();
  let total = 0, withProof = 0;
  const byCategory = {}, byCell = {}, byDay = {};
  for (const l of logs) {
    const mins = minutesOf(l, now);
    total += mins;
    if (l.proof) withProof++;
    byCategory[l.category] = (byCategory[l.category] || 0) + mins;
    const key = `${l.platform}|${l.account}`;
    byCell[key] = (byCell[key] || 0) + mins;
    const d = istDate(new Date(l.started_at));
    byDay[d] = (byDay[d] || 0) + mins;
  }

  const tasksDone = (await DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'done' AND completed_at >= ? AND completed_at < ?`).bind(s, e).first()).n;
  const dueInRange = (await DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE due_date >= ? AND due_date <= ?`).bind(from, to).first()).n;
  const doneDueInRange = (await DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE due_date >= ? AND due_date <= ? AND status = 'done'`).bind(from, to).first()).n;
  const overdue = (await DB.prepare(`SELECT id, title, due_date, status, platform, account FROM tasks WHERE status != 'done' AND due_date < ? ORDER BY due_date LIMIT 50`).bind(today).all()).results;
  const blocked = (await DB.prepare(`SELECT id, title, due_date, blocked_reason FROM tasks WHERE status = 'blocked' ORDER BY due_date LIMIT 50`).all()).results;
  const stale = (await DB.prepare(`SELECT t.id, t.title, t.due_date FROM tasks t WHERE t.status = 'in_progress'
      AND COALESCE((SELECT MAX(created_at) FROM task_updates u WHERE u.task_id = t.id), t.updated_at) < ?
      AND NOT EXISTS (SELECT 1 FROM work_logs w WHERE w.task_id = t.id AND w.started_at >= ?) LIMIT 50`)
    .bind(new Date(now - 2 * 86400000).toISOString(), new Date(now - 2 * 86400000).toISOString()).all()).results;
  const employeeAdded = (await DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE created_by_role = 'employee' AND created_at >= ? AND created_at < ?`).bind(s, e).first()).n;

  // accounts with no work in the last 3 days
  const recent = (await DB.prepare(`SELECT DISTINCT platform, account FROM work_logs WHERE started_at >= ?`)
    .bind(new Date(now - 3 * 86400000).toISOString()).all()).results;
  const seen = new Set();
  for (const r of recent) {
    if (r.account === 'Both') { seen.add(`${r.platform}|Jain Enterprises`); seen.add(`${r.platform}|MVNK Group`); }
    else seen.add(`${r.platform}|${r.account}`);
  }
  const quiet = [];
  for (const p of PLATFORMS.filter((x) => x !== 'Other')) for (const a of ['Jain Enterprises', 'MVNK Group']) if (!seen.has(`${p}|${a}`)) quiet.push({ platform: p, account: a });

  const running = (await DB.prepare(`SELECT w.*, u.name AS user_name, t.title AS task_title FROM work_logs w JOIN users u ON u.id = w.user_id
      LEFT JOIN tasks t ON t.id = w.task_id WHERE w.ended_at IS NULL`).all()).results.map((l) => ({ ...l, live_minutes: minutesOf(l, now) }));

  return {
    from, to, totalMinutes: total, logCount: logs.length, proofPct: logs.length ? Math.round((withProof / logs.length) * 100) : null,
    byCategory, byCell, byDay, tasksDone, dueInRange, doneDueInRange, employeeAdded, running,
    flags: { overdue, blocked, stale, quiet, noProof: logs.length - withProof },
  };
}

// ---------- AI daily summary ----------
async function makeDailySummary(env, date) {
  const DB = env.DB;
  const [s, e] = istRange(date, date);
  const logs = (await DB.prepare(`SELECT w.platform, w.account, w.category, w.description, w.proof, w.minutes, t.title AS task
      FROM work_logs w LEFT JOIN tasks t ON t.id = w.task_id WHERE w.started_at >= ? AND w.started_at < ? ORDER BY w.started_at`).bind(s, e).all()).results;
  const updates = (await DB.prepare(`SELECT t.title, u.status, u.note FROM task_updates u JOIN tasks t ON t.id = u.task_id
      WHERE u.created_at >= ? AND u.created_at < ?`).bind(s, e).all()).results;
  const open = (await DB.prepare(`SELECT title, due_date, status, priority, created_by_role FROM tasks WHERE status != 'done' ORDER BY due_date LIMIT 40`).all()).results;
  const dash = await dashboard(env, date, date, null);

  let content;
  if (!logs.length && !updates.length) {
    content = `${date}: Is din koi kaam log nahi hua aur kisi task ka status update nahi hua.`;
  } else {
    const prompt = `You are writing an end-of-day report for Mayank, owner of an Indian e-commerce business (PVC home furnishings on Amazon, Flipkart, Meesho; seller accounts "Jain Enterprises" and "MVNK Group"). His e-commerce manager logged the work below on ${date}.

Write in natural Hinglish (Roman script), plain text, max 6 short lines, each starting with "- ". Cover in this order:
1. Kya hua: main output with counts (listings, campaigns, price changes etc.)
2. Time kahan gaya: top 2 categories with hours.
3. Kya ruka / late hai: blocked or overdue tasks with reason.
4. Dhyan do: accounts with no work recently, entries without proof, or anything odd.
Only state what is in the data. No praise, no filler. If something is missing, say so plainly.

Work logs: ${JSON.stringify(logs)}
Task status updates today: ${JSON.stringify(updates)}
Open tasks: ${JSON.stringify(open)}
Flags: ${JSON.stringify(dash.flags)}
Total minutes: ${dash.totalMinutes}`;
    content = await gemini(env, prompt, false);
  }
  await DB.prepare(`INSERT INTO summaries (kind, period, content) VALUES ('daily', ?, ?)
      ON CONFLICT(kind, period) DO UPDATE SET content = excluded.content, created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(date, content).run();
  return { kind: 'daily', period: date, content };
}

// ---------- entry ----------
// Scheduler: one Durable Object whose alarm fires every 15 minutes (works on the Workers Free plan,
// unlike cron triggers which are capped at 5 per account).
const nextQuarter = () => { const q = 15 * 60000; return Math.ceil((Date.now() + 1000) / q) * q + 20000; };
export class Scheduler extends DurableObject {
  async fetch() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(nextQuarter());
    return new Response('ok');
  }
  async alarm() {
    try { await runChecks(this.env, { makeDailySummary }); } catch (e) { console.error('checks failed', e); }
    await this.ctx.storage.setAlarm(nextQuarter());
  }
}
let schedulerPinged = false;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (!schedulerPinged && env.SCHEDULER) { // make sure the 15-min alarm exists (once per worker instance)
      schedulerPinged = true;
      ctx.waitUntil(env.SCHEDULER.get(env.SCHEDULER.idFromName('main')).fetch('https://scheduler/ensure').catch(() => { schedulerPinged = false; }));
    }
    try {
      const res = await route(req, env, url, ctx);
      res.headers.set('cache-control', 'no-store');
      return res;
    } catch (e) {
      if (e instanceof HttpError) return fail(e.message, e.status);
      console.error(e);
      return fail('Server error: ' + (e.message || e), 500);
    }
  },
};
