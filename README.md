# Jainco Work Tracker

Ye app e-commerce manager ke kaam ko track karta hai: task kitne din ka hai, kya log hua, kis cheez ka proof hai, aur AI se roz ka summary banta hai.
Stack: Cloudflare Worker + D1 + Gemini. Koi build step nahi hai.

## Deploy (ek baar, ~10 minute)

```bash
npm install
npx wrangler login

# 1. Database banao — jo database_id mile, wrangler.toml mein paste karo
npx wrangler d1 create jainco-work-tracker

# 2. Tables banao
npm run db:init

# 3. Gemini key daalo (aistudio.google.com se milegi)
npx wrangler secret put GEMINI_API_KEY

# 4. Deploy karo
npm run deploy
```

Deploy ke baad jo URL milega (`https://jainco-work-tracker.<aapka-subdomain>.workers.dev`), use office PC pe kholo:
- Pehli baar kholne pe **Setup** screen aayegi. Yahan aapka naam aur PIN, aur employee ka naam aur PIN daalo.
- Chrome mein ⋮ menu → "Install app" (ya "Add to desktop") se ise app ki tarah install kar sakte ho.

## Demo data ke saath local chalao (check karne ke liye)

```bash
npm install
npm run demo     # local DB reset + 1 hafte ka demo data + dev server
```

Browser mein http://localhost:8787 kholo.
- **Mayank** (owner): PIN `1111` — dashboard, red flags, demo AI summary ("Kal" range me)
- **Rahul** (employee): PIN `2222` — Aaj screen, chalta timer, tasks, din band karo

Dobara fresh data chahiye to `npm run demo` phir se chalao. Ye sirf local DB ko chhoota hai, live DB ko nahi.
AI note / "Banao" summary ke liye `.dev.vars` mein `GEMINI_API_KEY` chahiye (neeche dekho).

## Local test

```bash
npm run db:init:local
echo 'GEMINI_API_KEY=your_key' > .dev.vars
npm run dev      # http://localhost:8787
```

## Kya kya hai

**Sabse zaroori: 🎤 Bolo**
- Ek baar bolo (Hindi/Hinglish/English). AI teen hisse banata hai: **Kaam kiya** (log), **Naye tasks**, **Task updates** (done / atka / chal raha).
- Har item ek line mein dikhta hai, "Badlo" se edit, phir **Sab save karo** (ek click, sab ek saath save).
- Voice browser ka speech recognition use karta hai (Chrome/Edge/Android best). Mic na dikhe to phone keyboard ka mic use karo.
- Time (minutes) optional hai.

**Employee**
- **Aaj:** quick log (platform, account aur type chuno, phir timer chalao ya minutes daalo), har entry pe proof field.
- **Mere tasks:** late, aaj due aur chal rahe tasks. Status wahin se badal sakte ho.
- **Din band karo:** har open task ka status aur note. Agar task atka hai to reason likhna zaroori hai.
- **Tasks:** khud bhi task add kar sakta hai. Aise task pe "Employee ne add kiya" tag lagta hai, approval ki zaroorat nahi.

**Owner (Mayank)**
- **Dashboard:** total time, kitni entries pe proof hai, kitne tasks done hue, abhi kya kaam chal raha hai, category ke hisaab se time, Platform × Account heatmap.
- **Dhyan do:** late tasks, atke hue tasks, 2 din se update nahi hue tasks, 3 din se jis account pe kaam nahi hua, aur bina proof wali entries.
- **AI summary:** 8:30 PM IST ke baad (ya kisi pichle din ka) Dashboard kholte hi apne aap banta hai. Kabhi bhi "Banao" dabake bhi bana sakte ho. Cron nahi chahiye.
- **Logs:** CSV export. **Settings:** PIN reset, naya employee add karna, kisi user ko band karna.

## 🔔 Notifications

App ke andar 🔔 list hamesha chalti hai. Phone/PC pe pop-up (Web Push) ke liye ek baar setup:

```bash
npm run vapid                          # ek baar hi chalana — JSON line print hogi
npx wrangler secret put VAPID_JWK      # wo poori line paste karo
# wrangler.toml mein VAPID_SUBJECT = "mailto:aapka-email" set karo
npm run db:init                        # nayi tables (notifications, push_subs, settings…)
npm run deploy                         # Scheduler (Durable Object) bhi ban jayega
```

Phir app kholo → 🔔 → **Chalu karo** (har phone / PC pe ek baar). iPhone pe pehle "Add to Home Screen".

**Kisko kya aata hai**
- Employee: naya task, deadline/priority badli, task hata diya, subah ki list, aaj due (dopahar), "din band karo" (shaam), timer bhool gaye, Mayank ka message, late task.
- Mayank: employee ne task add kiya, task atka (reason), task done, din band kiya / nahi kiya, dopahar tak koi entry nahi, late tasks, subah ka hisaab, raat ka AI summary, 5 galat PIN se lock.
- Timings aur kaam ke din: Settings → Notification timings. "Abhi check chalao" se turant test.
- ⚙︎ (🔔 ke andar) se har user chun sakta hai kaunse phone pe aayein.
- **🚨 Emergency** (task ke andar 🚨, ya 🔔 → Emergency bhejo): dusre ka poora screen laal ho jaata hai jab tak "Dekh liya" na dabaye; mute nahi hota; 10 min mein jawab na aaye to dobara bajta hai (3 baar tak, scheduler se). Dekhne pe bhejne wale ko "✓ dekh li" + jawab aata hai.

**Kaise chalta hai:** time wale reminders ek Durable Object alarm (har 15 min) se chalte hain — free plan pe chalta hai, cron ki zaroorat nahi. Har reminder din mein ek hi baar jaata hai. Push mein koi text nahi jaata; phone ka service worker login cookie se app se naye notifications khud laata hai.

## Phone pe (PWA)
- Android Chrome: ⋮ → Install app. iPhone Safari: Share → Add to Home Screen.
- Mic ke liye HTTPS chahiye — workers.dev URL pe ye apne aap hai. (localhost pe bhi chalta hai.)
- App ke andar **Guide** tab mein poora tareeka likha hai.

## Notes
- PIN galat daalne pe: 5 baar galat hone ke baad 15 minute ka lock lagta hai. Login session 30 din chalta hai.
- Agar Google Gemini model ka naam badal de to `wrangler.toml` mein `GEMINI_MODEL` update karo.
