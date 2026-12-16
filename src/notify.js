// Notifications: in-app records, Web Push (VAPID, empty payload), and the scheduled checks.
const IST = 330 * 60000;
const enc = (s) => new TextEncoder().encode(s);
const nowISO = () => new Date().toISOString();

// Every kind of notification. `to` = who receives it (for the settings screen).
export const NOTIF_TYPES = {
  task_assigned: { label: 'Naya task mila', to: 'employee' },
  task_changed: { label: 'Task mein badlav (deadline / priority)', to: 'employee' },
  task_removed: { label: 'Task hata diya gaya', to: 'employee' },
  due_today: { label: 'Aaj due tasks (dopahar)', to: 'employee' },
  close_reminder: { label: '"Din band karo" reminder', to: 'employee' },
  long_timer: { label: 'Timer bahut der se chal raha', to: 'employee' },
  staff_task: { label: 'Employee ne khud task add kiya', to: 'owner' },
  task_blocked: { label: 'Task atka (reason ke saath)', to: 'owner' },
  task_done: { label: 'Task done', to: 'owner' },
  day_closed: { label: 'Employee ne din band kiya', to: 'owner' },
  close_missing: { label: 'Din band nahi hua', to: 'owner' },
  summary_ready: { label: 'Raat ka AI summary', to: 'owner' },
  security: { label: 'Galat PIN / account lock', to: 'owner' },
  task_status: { label: 'Task ka status badla', to: 'both' },
  ping: { label: 'Message', to: 'both' },
  digest: { label: 'Subah ki report', to: 'both' },
  overdue: { label: 'Task late ho gaya', to: 'both' },
  no_activity: { label: 'Dopahar tak koi entry nahi', to: 'both' },
  emergency: { label: '🚨 Emergency', to: 'both', locked: true },        // always pushed, can't be muted
  emergency_ack: { label: 'Emergency dekh li gayi', to: 'both', locked: true },
};

export const DEFAULT_SETTINGS = {
  digest_time: '10:00', inactivity_time: '13:00', due_time: '16:00', close_time: '19:00', summary_time: '20:30',
  long_timer_hours: '3', work_days: '1,2,3,4,5,6', // 0 = Sunday
};

export async function getSettings(DB) {
  const rows = (await DB.prepare('SELECT key, value FROM app_settings').all()).results;
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in s) s[r.key] = r.value;
  return s;
}

export function cleanSettings(b) {
  const out = {};
  for (const k of ['digest_time', 'inactivity_time', 'due_time', 'close_time', 'summary_time']) {
    if (b[k] === undefined) continue;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b[k])) throw new Error(`${k} ka time galat hai`);
    out[k] = b[k];
  }
  if (b.long_timer_hours !== undefined) {
    const h = Number(b.long_timer_hours);
    if (!(h >= 1 && h <= 12)) throw new Error('Timer ke ghante 1 se 12');
    out.long_timer_hours = String(Math.round(h));
  }
  if (b.work_days !== undefined) {
    const d = [...new Set(String(b.work_days).split(',').map((x) => x.trim()).filter((x) => /^[0-6]$/.test(x)))].sort();
    out.work_days = d.join(',');
  }
  return out;
}

export async function activeUsers(DB) {
  const r = (await DB.prepare('SELECT id, name, role FROM users WHERE active = 1').all()).results;
  return { owners: r.filter((u) => u.role === 'owner'), employees: r.filter((u) => u.role === 'employee'), byId: new Map(r.map((u) => [u.id, u])) };
}

// items: [{ userId, type, title, body, taskId, link, dedupe }]
// Stores each (dedupe key = once ever), then sends one push per user who got something new.
export async function notify(env, ctx, items) {
  const DB = env.DB;
  const list = items.filter((n) => n && n.userId && n.title);
  if (!list.length) return 0;
  const res = await DB.batch(list.map((n) => DB.prepare(`INSERT OR IGNORE INTO notifications (user_id, type, title, body, task_id, link, dedupe_key)
      VALUES (?,?,?,?,?,?,?)`).bind(n.userId, n.type, String(n.title).slice(0, 160), n.body ? String(n.body).slice(0, 600) : null,
    n.taskId || null, n.link || null, n.dedupe || null)));
  const fresh = new Map(); // userId -> Set(types)
  list.forEach((n, i) => { if (res[i].meta.changes > 0) { if (!fresh.has(n.userId)) fresh.set(n.userId, new Set()); fresh.get(n.userId).add(n.type); } });
  if (!fresh.size || !env.VAPID_JWK) return fresh.size;
  const job = (async () => {
    const ids = [...fresh.keys()];
    const prefs = (await DB.prepare(`SELECT user_id, push_off FROM user_prefs WHERE user_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results;
    const off = new Map(prefs.map((p) => [p.user_id, new Set(safeJson(p.push_off, []))]));
    for (const [uid, types] of fresh) {
      const muted = off.get(uid) || new Set();
      if ([...types].some((t) => NOTIF_TYPES[t]?.locked || !muted.has(t))) await pushUser(env, uid).catch((e) => console.error('push failed', e));
    }
  })();
  if (ctx) ctx.waitUntil(job); else await job;
  return fresh.size;
}

const safeJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

// ---------- Web Push (RFC 8292 VAPID, no payload: the service worker fetches the text) ----------
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export function vapidPublicKey(env) {
  if (!env.VAPID_JWK) return null;
  const j = safeJson(env.VAPID_JWK, null); if (!j) return null;
  const x = unb64u(j.x), y = unb64u(j.y);
  const raw = new Uint8Array(65); raw[0] = 4; raw.set(x, 1); raw.set(y, 33);
  return b64u(raw);
}

export async function vapidHeader(env, endpoint) {
  const j = JSON.parse(env.VAPID_JWK);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: j.x, y: j.y, d: j.d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'mailto:admin@example.com' })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapidPublicKey(env)}`;
}

export async function pushUser(env, userId) {
  const DB = env.DB;
  const subs = (await DB.prepare('SELECT id, endpoint, fail_count FROM push_subs WHERE user_id = ?').bind(userId).all()).results;
  for (const s of subs) {
    let status = 0;
    try {
      const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: await vapidHeader(env, s.endpoint), TTL: '86400', Urgency: 'high', 'Content-Length': '0' } });
      status = r.status;
    } catch (e) { console.error('push fetch', e); }
    if (status === 404 || status === 410 || (status >= 400 && status < 500 && s.fail_count >= 5)) await DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(s.id).run();
    else if (status >= 200 && status < 300) { if (s.fail_count) await DB.prepare('UPDATE push_subs SET fail_count = 0 WHERE id = ?').bind(s.id).run(); }
    else await DB.prepare('UPDATE push_subs SET fail_count = fail_count + 1 WHERE id = ?').bind(s.id).run();
  }
}

// ---------- events: task status changes ----------
const STATUS_LABEL = { todo: 'Shuru nahi', in_progress: 'Chal raha', blocked: 'Atka', done: 'Done' };

// changes: [{ task (row before change), status, note }]
export function statusNotifs(me, users, changes) {
  const out = [];
  for (const c of changes) {
    const t = c.task; if (!t || t.status === c.status) continue;
    const base = { taskId: t.id, link: 'tasks' };
    if (me.role !== 'owner') {
      for (const o of users.owners) {
        if (c.status === 'blocked') out.push({ ...base, userId: o.id, type: 'task_blocked', title: `Atka: ${t.title}`, body: `${me.name}: ${c.note || 'reason nahi likha'}` });
        else if (c.status === 'done') out.push({ ...base, userId: o.id, type: 'task_done', title: `Done ✓ ${t.title}`, body: c.note ? `${me.name}: ${c.note}` : `${me.name} ne poora kiya` });
        else if (t.status === 'blocked') out.push({ ...base, userId: o.id, type: 'task_status', title: `Wapas chalu: ${t.title}`, body: c.note ? `${me.name}: ${c.note}` : null });
      }
    } else if (t.assigned_to && t.assigned_to !== me.id) {
      out.push({ ...base, userId: t.assigned_to, type: 'task_status', title: `${STATUS_LABEL[c.status]}: ${t.title}`, body: `${me.name} ne status badla${c.note ? ' — ' + c.note : ''}` });
    }
  }
  return out;
}

export function createdNotifs(me, users, tasks) {
  const out = [];
  for (const t of tasks) {
    const due = t.due_date ? `Deadline ${fmtDay(t.due_date)}` : '';
    if (me.role === 'owner') {
      if (t.assigned_to && t.assigned_to !== me.id) out.push({ userId: t.assigned_to, type: 'task_assigned', taskId: t.id, link: 'tasks',
        title: `Naya task: ${t.title}`, body: [due, t.priority === 'high' ? 'High priority' : '', `${me.name} ne diya`].filter(Boolean).join(' · ') });
    } else {
      for (const o of users.owners) out.push({ userId: o.id, type: 'staff_task', taskId: t.id, link: 'tasks',
        title: `${me.name} ne task add kiya: ${t.title}`, body: due });
    }
  }
  return out;
}

export const fmtDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// ---------- scheduled checks (run every 15 min by the Scheduler Durable Object) ----------
// Each time-based check runs once per day (recorded in job_runs), after its time is reached.
export async function runChecks(env, deps, now = new Date()) {
  const DB = env.DB;
  const s = await getSettings(DB);
  const ist = new Date(now.getTime() + IST);
  const today = ist.toISOString().slice(0, 10);
  const yday = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const reached = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return mins >= h * 60 + m; };
  const workday = s.work_days.split(',').filter(Boolean).map(Number).includes(ist.getUTCDay());
  const dayStartUTC = new Date(Date.parse(today + 'T00:00:00Z') - IST).toISOString();
  const ran = new Set((await DB.prepare('SELECT key FROM job_runs WHERE key LIKE ?').bind(`${today}:%`).all()).results.map((r) => r.key));
  const pending = (job, hhmm) => workday && reached(hhmm) && !ran.has(`${today}:${job}`);
  const done = [];
  const out = [];
  let users = null, open = null;
  const U = async () => (users ||= await activeUsers(DB));
  const OPEN = async () => (open ||= (await DB.prepare(`SELECT id, title, status, due_date, start_date, assigned_to FROM tasks WHERE status != 'done'`).all()).results);
  const mineOf = (t, e) => t.filter((x) => (x.assigned_to === e.id || !x.assigned_to) && x.start_date <= today);

  // long-running timers (any day; uses the tiny running-timer index)
  const hrs = Number(s.long_timer_hours) || 3;
  const longT = (await DB.prepare('SELECT id, user_id, description, started_at FROM work_logs WHERE ended_at IS NULL AND started_at < ?')
    .bind(new Date(now.getTime() - hrs * 3600000).toISOString()).all()).results;
  for (const l of longT) out.push({ userId: l.user_id, type: 'long_timer', link: 'today', dedupe: `long_timer:${l.id}`,
    title: 'Timer abhi bhi chal raha hai', body: `"${l.description}" — ${Math.floor((now - Date.parse(l.started_at)) / 3600000)} ghante se. Band karna bhool gaye?` });

  // morning digest + tasks that became late
  if (pending('digest', s.digest_time)) {
    const { owners, employees } = await U(); const t = await OPEN();
    for (const e of employees) {
      const mine = mineOf(t, e);
      const late = mine.filter((x) => x.due_date < today), dueT = mine.filter((x) => x.due_date === today);
      out.push({ userId: e.id, type: 'digest', link: 'today', dedupe: `digest:${e.id}:${today}`,
        title: mine.length ? `Good morning! Aaj ${dueT.length} task due${late.length ? `, ${late.length} late` : ''}` : 'Good morning! Aaj koi task due nahi',
        body: [...late, ...dueT].slice(0, 3).map((x) => '• ' + x.title).join('\n') || `${mine.length} task chal rahe hain. Kaam karte hi 🎤 se bol dena.` });
    }
    const s1 = new Date(Date.parse(yday + 'T00:00:00Z') - IST).toISOString();
    const yLogs = (await DB.prepare('SELECT COUNT(*) n FROM work_logs WHERE started_at >= ? AND started_at < ?').bind(s1, dayStartUTC).first()).n;
    const yDone = (await DB.prepare("SELECT COUNT(*) n FROM tasks WHERE status = 'done' AND completed_at >= ? AND completed_at < ?").bind(s1, dayStartUTC).first()).n;
    const late = t.filter((x) => x.due_date < today), dueT = t.filter((x) => x.due_date === today).length, blocked = t.filter((x) => x.status === 'blocked').length;
    for (const o of owners) out.push({ userId: o.id, type: 'digest', link: 'dash', dedupe: `digest:${o.id}:${today}`,
      title: `Kal: ${yLogs} entries, ${yDone} task done`, body: `Aaj: ${dueT} due · ${late.length} late · ${blocked} atke` });
    for (const x of late.slice(0, 15)) {
      const body = `Deadline ${fmtDay(x.due_date)} thi, abhi "${STATUS_LABEL[x.status]}"`;
      const to = new Set([x.assigned_to, ...owners.map((o) => o.id)].filter(Boolean));
      for (const uid of to) out.push({ userId: uid, type: 'overdue', taskId: x.id, link: 'tasks', dedupe: `overdue:${x.id}:${x.due_date}:u${uid}`, title: `Late: ${x.title}`, body });
    }
    done.push('digest');
  }

  // nothing logged by early afternoon
  if (pending('no_activity', s.inactivity_time)) {
    const { owners, employees } = await U();
    for (const e of employees) {
      const n = (await DB.prepare('SELECT COUNT(*) n FROM work_logs WHERE user_id = ? AND started_at >= ?').bind(e.id, dayStartUTC).first()).n;
      if (n > 0) continue;
      out.push({ userId: e.id, type: 'no_activity', link: 'today', dedupe: `no_act:${e.id}:${today}`, title: 'Aaj abhi tak kuch log nahi hua', body: 'Jo kiya hai, 🎤 dabake 1 minute mein bol do.' });
      for (const o of owners) out.push({ userId: o.id, type: 'no_activity', link: 'dash', dedupe: `no_act:${e.id}:${today}:o${o.id}`, title: `${e.name} ne ${s.inactivity_time} tak kuch log nahi kiya`, body: null });
    }
    done.push('no_activity');
  }

  // tasks still open on their due day
  if (pending('due', s.due_time)) {
    const { employees } = await U(); const t = await OPEN();
    for (const e of employees) {
      const d = t.filter((x) => x.due_date === today && (x.assigned_to === e.id || !x.assigned_to));
      if (d.length) out.push({ userId: e.id, type: 'due_today', link: 'today', dedupe: `due:${e.id}:${today}`,
        title: `Aaj due: ${d.length} task abhi open`, body: d.slice(0, 3).map((x) => '• ' + x.title).join('\n') });
    }
    done.push('due');
  }

  const closedToday = async (uid) => (await DB.prepare('SELECT COUNT(*) n FROM task_updates WHERE user_id = ? AND created_at >= ?').bind(uid, dayStartUTC).first()).n > 0;

  // evening: remind to close the day
  if (pending('close', s.close_time)) {
    const { employees } = await U(); const t = await OPEN();
    for (const e of employees) {
      const mine = mineOf(t, e);
      if (mine.length && !(await closedToday(e.id))) out.push({ userId: e.id, type: 'close_reminder', link: 'today', dedupe: `close:${e.id}:${today}`,
        title: 'Din band karo', body: `${mine.length} task ka aaj ka status batana baaki hai.` });
    }
    done.push('close');
  }

  // night: who didn't close the day + AI summary
  if (pending('night', s.summary_time)) {
    const { owners, employees } = await U(); const t = await OPEN();
    for (const e of employees) {
      const mine = mineOf(t, e);
      if (!mine.length || await closedToday(e.id)) continue;
      for (const o of owners) out.push({ userId: o.id, type: 'close_missing', link: 'dash', dedupe: `closemiss:${e.id}:${today}:o${o.id}`,
        title: `${e.name} ne aaj din band nahi kiya`, body: `${mine.length} open task ka status update nahi hua.` });
    }
    let ok = true;
    if (env.GEMINI_API_KEY && deps?.makeDailySummary) {
      let sum = await DB.prepare("SELECT content FROM summaries WHERE kind = 'daily' AND period = ?").bind(today).first();
      if (!sum) { try { sum = await deps.makeDailySummary(env, today); } catch (e) { console.error('summary', e); ok = false; } }
      if (sum?.content) for (const o of owners) out.push({ userId: o.id, type: 'summary_ready', link: 'dash', dedupe: `summary:${today}:o${o.id}`,
        title: 'Aaj ka AI summary ready', body: sum.content.split('\n').slice(0, 3).join('\n') });
    }
    if (ok) done.push('night'); // a failed Gemini call is retried on the next run
  }

  // emergencies nobody acknowledged: ring again every ~10 min, up to 3 times (any day, any hour)
  const stale = (await DB.prepare(`SELECT e.*, t.title AS task_title, u.name AS from_name FROM emergencies e
      LEFT JOIN tasks t ON t.id = e.task_id JOIN users u ON u.id = e.from_user
      WHERE e.ack_at IS NULL AND e.repushes < 3 AND e.last_push_at < ?`).bind(new Date(now.getTime() - 10 * 60000).toISOString()).all()).results;
  for (const e of stale) {
    out.push({ userId: e.to_user, type: 'emergency', taskId: e.task_id, link: 'tasks', dedupe: `emerg:${e.id}:r${e.repushes + 1}`,
      title: `🚨 Abhi bhi pending: ${e.task_title || 'Emergency'}`, body: `${e.from_name}: ${e.note}` });
  }
  if (stale.length) await DB.batch(stale.map((e) => DB.prepare('UPDATE emergencies SET repushes = repushes + 1, last_push_at = ? WHERE id = ?').bind(now.toISOString(), e.id)));

  const n = await notify(env, null, out);
  if (done.length) await DB.batch(done.map((j) => DB.prepare('INSERT OR IGNORE INTO job_runs (key) VALUES (?)').bind(`${today}:${j}`)));
  return { notified: n, jobs: done, workday, ist: ist.toISOString().slice(0, 16) };
}
