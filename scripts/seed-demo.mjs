// Demo data for LOCAL dev only. Resets the local D1 database and fills it with a week of sample work.
// Run: npm run demo   (then open http://localhost:8787)
// Logins: Mayank (owner) PIN 1111 · Rahul (employee) PIN 2222
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';

const IST = 330 * 60000;
const now = Date.now();
const istToday = new Date(now + IST).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(istToday + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
// IST clock time on day offset n -> ISO UTC
const at = (n, hh, mm = 0) => new Date(Date.parse(day(n) + 'T00:00:00Z') - IST + (hh * 60 + mm) * 60000).toISOString();
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

function user(name, role, pin) {
  const salt = randomBytes(16).toString('hex');
  const hash = pbkdf2Sync(pin, salt, 100000, 32, 'sha256').toString('hex');
  return `INSERT INTO users (name, role, pin_hash, pin_salt) VALUES (${q(name)}, ${q(role)}, ${q(hash)}, ${q(salt)});`;
}

// ---- tasks: [title, platform, account, category, priority, startOffset, dueOffset, status, createdBy(1 owner/2 emp), blockedReason, notes]
const tasks = [
  ['MVNK Flipkart pe 10 bath mat listings live karo', 'Flipkart', 'MVNK Group', 'Cataloging', 'high', -2, 1, 'in_progress', 1, null, 'Images ready hain, Drive folder me. SKU: BM-101 to BM-110'],
  ['Meesho Jainco ke saare campaigns ka ROI check + budget fix', 'Meesho', 'Jain Enterprises', 'Ads', 'high', 0, 0, 'in_progress', 1, null, null],
  ['Amazon JE table cover A+ content (5 ASIN)', 'Amazon', 'Jain Enterprises', 'Images', 'medium', -1, 5, 'todo', 1, null, 'A+ ke liye 4 module: banner, comparison, size chart, use cases'],
  ['Flipkart JE return claims (pichle hafte ke)', 'Flipkart', 'Jain Enterprises', 'Orders/Returns', 'medium', -4, -1, 'blocked', 2, 'Flipkart support se ticket ka reply nahi aaya', null],
  ['Meesho MVNK curtain prices competitor ke hisaab se update', 'Meesho', 'MVNK Group', 'Pricing', 'medium', -3, -2, 'in_progress', 1, null, null],
  ['Amazon search term report se negative keywords add karo', 'Amazon', 'Jain Enterprises', 'Ads', 'low', 1, 7, 'todo', 1, null, null],
  ['Flipkart seller tier metrics check (cancellation rate)', 'Flipkart', 'Both', 'Account Health', 'medium', 0, 2, 'todo', 2, null, null],
  ['Washing machine cover listings ke titles SEO fix', 'Amazon', 'MVNK Group', 'Cataloging', 'high', -6, -3, 'done', 1, null, null],
  ['Meesho Jainco naye 6 runner catalog upload', 'Meesho', 'Jain Enterprises', 'Cataloging', 'medium', -5, -2, 'done', 2, null, null],
];

// ---- logs: [dayOffset, startHH, startMM, minutes, platform, account, category, description, proof, taskIndex(1-based) or null, source]
const logs = [
  [-6, 10, 15, 90, 'Amazon', 'MVNK Group', 'Cataloging', '8 washing machine cover titles rewrite kiye', 'B0HHHY4LRC, B0HHJ95CW6', 8, 'manual'],
  [-6, 12, 0, 45, 'Meesho', 'Jain Enterprises', 'Ads', 'Meesho Jainco 3 campaign ka budget review', 'CMP-JE-0412', null, 'timer'],
  [-6, 15, 0, 60, 'Meesho', 'Jain Enterprises', 'Cataloging', '6 runner catalog ka sheet banaya', null, 9, 'manual'],
  [-5, 10, 30, 120, 'Meesho', 'Jain Enterprises', 'Cataloging', '6 runner catalog upload kiye, QC me gaye', 'Catalog ID 88213', 9, 'manual'],
  [-5, 14, 0, 40, 'Flipkart', 'Jain Enterprises', 'Orders/Returns', '7 return claims file kiye', 'Ticket 2026-FK-55102', 4, 'ai'],
  [-5, 16, 0, 30, 'Amazon', 'MVNK Group', 'Cataloging', '3 aur titles fix kiye, done', 'B0HHJ95CW6', 8, 'manual'],
  [-4, 10, 0, 50, 'Meesho', 'MVNK Group', 'Pricing', 'Curtain competitors ke price note kiye (12 listings)', null, 5, 'manual'],
  [-4, 11, 30, 75, 'Flipkart', 'MVNK Group', 'Cataloging', 'Bath mat listings ka bulk sheet fill kiya', 'BM-101..BM-110', 1, 'timer'],
  [-4, 15, 0, 35, 'Meesho', 'Jain Enterprises', 'Ads', 'Low ROI 2 campaigns pause kiye', 'CMP-JE-0398, CMP-JE-0401', null, 'ai'],
  [-3, 10, 20, 60, 'Meesho', 'MVNK Group', 'Pricing', '5 curtain prices update kiye', 'SKU CUR-7FT-02..06', 5, 'manual'],
  [-3, 12, 0, 90, 'Flipkart', 'MVNK Group', 'Images', 'Bath mat images resize + upload', null, 1, 'manual'],
  [-3, 16, 0, 25, 'Flipkart', 'Jain Enterprises', 'Orders/Returns', 'Return claim follow-up call', null, 4, 'manual'],
  [-2, 10, 0, 45, 'Amazon', 'Jain Enterprises', 'Images', 'A+ ke liye reference designs collect kiye', null, 3, 'manual'],
  [-2, 11, 0, 80, 'Flipkart', 'MVNK Group', 'Cataloging', '4 bath mat listings submit kiye', 'FSN BMTH4K2..BMTH4K5', 1, 'timer'],
  [-2, 15, 0, 30, 'Meesho', 'Jain Enterprises', 'Ads', 'Weekly ad spend sheet update', null, null, 'manual'],
  [-1, 10, 10, 60, 'Flipkart', 'MVNK Group', 'Cataloging', '2 listings QC me reject hui, fix karke resubmit', 'FSN BMTH4K3', 1, 'manual'],
  [-1, 11, 30, 40, 'Meesho', 'Jain Enterprises', 'Orders/Returns', '12 RTO orders ka reason check kiya', null, null, 'ai'],
  [-1, 14, 0, 55, 'Amazon', 'Jain Enterprises', 'Images', 'A+ banner module ka draft', null, 3, 'timer'],
  [-1, 16, 0, 35, 'Meesho', 'Jain Enterprises', 'Ads', 'New campaign: bath mat combo', 'CMP-JE-0422', 2, 'manual'],
  [0, 10, 0, 50, 'Meesho', 'Jain Enterprises', 'Ads', '6 campaigns ka ROI nikala, 2 ka budget badhaya', 'CMP-JE-0412, CMP-JE-0422', 2, 'ai'],
  [0, 11, 0, 30, 'Flipkart', 'Both', 'Account Health', 'Cancellation rate dekha, dono account me 1% se kam', null, 7, 'manual'],
  [0, 12, 0, 70, 'Flipkart', 'MVNK Group', 'Cataloging', '3 aur bath mat listings live', 'FSN BMTH4K6..BMTH4K8', 1, 'manual'],
  [0, 13, 30, null, 'Meesho', 'Jain Enterprises', 'Orders/Returns', '4 RTO orders ka claim dala', 'Order 1189..1192', null, 'ai'],
];

// ---- task updates: [taskIndex, dayOffset, status, note, byUser]
const updates = [
  [8, -5, 'done', 'Saare 11 titles update ho gaye', 2],
  [9, -5, 'done', '6 catalog QC pass', 2],
  [4, -3, 'blocked', 'Flipkart support se ticket ka reply nahi aaya', 2],
  [1, -2, 'in_progress', '4 submit ho gayi, 6 baaki', 2],
  [5, -3, 'in_progress', '5 update, baaki 7 kal', 2],
  [1, -1, 'in_progress', '2 reject hui thi, resubmit kar di', 2],
  [2, -1, 'in_progress', 'Naya campaign live, kal ROI check', 2],
];

let sql = `PRAGMA foreign_keys = OFF;
DROP TABLE IF EXISTS summaries; DROP TABLE IF EXISTS work_logs; DROP TABLE IF EXISTS task_updates;
DROP TABLE IF EXISTS tasks; DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS notifications; DROP TABLE IF EXISTS push_subs;
DROP TABLE IF EXISTS user_prefs; DROP TABLE IF EXISTS app_settings; DROP TABLE IF EXISTS job_runs; DROP TABLE IF EXISTS emergencies; DROP TABLE IF EXISTS users;
${readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')}
${user('Mayank', 'owner', '1111')}
${user('Rahul', 'employee', '2222')}
`;

tasks.forEach(([title, platform, account, category, priority, s, d, status, by, reason, notes]) => {
  const created = at(Math.min(s, 0) - 1, 18);
  const completed = status === 'done' ? at(d, 17) : null;
  sql += `INSERT INTO tasks (title, notes, platform, account, category, priority, start_date, due_date, status, blocked_reason, assigned_to, created_by, created_by_role, created_at, updated_at, completed_at)
VALUES (${q(title)}, ${q(notes)}, ${q(platform)}, ${q(account)}, ${q(category)}, ${q(priority)}, ${q(day(s))}, ${q(day(d))}, ${q(status)}, ${q(reason)}, 2, ${by}, ${q(by === 1 ? 'owner' : 'employee')}, ${q(created)}, ${q(completed || at(Math.min(d, 0), 12))}, ${q(completed)});\n`;
});

logs.forEach(([d, hh, mm, mins, platform, account, category, desc, proof, task, source]) => {
  const start = at(d, hh, mm);
  const end = new Date(Date.parse(start) + (mins || 0) * 60000).toISOString();
  if (Date.parse(end) > now) return; // skip anything in the future (if run early in the day)
  sql += `INSERT INTO work_logs (user_id, task_id, platform, account, category, description, proof, started_at, ended_at, minutes, source, created_at)
VALUES (2, ${q(task)}, ${q(platform)}, ${q(account)}, ${q(category)}, ${q(desc)}, ${q(proof)}, ${q(start)}, ${q(end)}, ${mins ?? 'NULL'}, ${q(source)}, ${q(end)});\n`;
});

// a timer that is running right now (25 min)
sql += `INSERT INTO work_logs (user_id, task_id, platform, account, category, description, started_at, source)
VALUES (2, 3, 'Amazon', 'Jain Enterprises', 'Images', 'A+ comparison chart module bana raha hoon', ${q(new Date(now - 25 * 60000).toISOString())}, 'timer');\n`;

updates.forEach(([task, d, status, note, by]) => {
  sql += `INSERT INTO task_updates (task_id, user_id, status, note, created_at) VALUES (${task}, ${by}, ${q(status)}, ${q(note)}, ${q(at(d, 18, 45))});\n`;
});

sql += `INSERT INTO summaries (kind, period, content) VALUES ('daily', ${q(day(-1))}, ${q(`- Kya hua: Flipkart MVNK pe 2 rejected bath mat listings resubmit hui; Meesho Jainco pe naya bath mat combo campaign live.
- Time kahan gaya: Cataloging 1h, Images 55m, Orders/Returns 40m.
- Kya ruka: Flipkart JE return claims 3 din se atke hain (support reply nahi), deadline nikal chuki.
- Late: Meesho MVNK curtain pricing (5/12 hue, deadline 1 din pehle thi).
- Dhyan do: Amazon MVNK pe 3+ din se koi kaam nahi; 2 entries bina proof ke.
(Ye demo summary hai. Asli summary Gemini key lagane pe banegi.)`)});\n`;

mkdirSync('.wrangler', { recursive: true });
writeFileSync('.wrangler/demo-seed.sql', sql);
execSync('npx wrangler d1 execute jainco-work-tracker --local --file=.wrangler/demo-seed.sql', { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`\nDemo data ready (${tasks.length} tasks, ${logs.length + 1} log entries, IST date ${istToday}).`);
console.log('Login: Mayank (owner) PIN 1111  ·  Rahul (employee) PIN 2222\n');
