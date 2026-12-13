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

**Employee**
- **Aaj:** quick log (platform, account aur type chuno, phir timer chalao ya minutes daalo), har entry pe proof field.
- **AI note:** Hinglish mein likho, AI usse alag-alag entries bana deta hai. Save karne se pehle check aur edit kar sakte ho.
- **Mere tasks:** late, aaj due aur chal rahe tasks. Status wahin se badal sakte ho.
- **Din band karo:** har open task ka status aur note. Agar task atka hai to reason likhna zaroori hai.
- **Tasks:** khud bhi task add kar sakta hai. Aise task pe "Employee ne add kiya" tag lagta hai, approval ki zaroorat nahi.

**Owner (Mayank)**
- **Dashboard:** total time, kitni entries pe proof hai, kitne tasks done hue, abhi kya kaam chal raha hai, category ke hisaab se time, Platform × Account heatmap.
- **Dhyan do:** late tasks, atke hue tasks, 2 din se update nahi hue tasks, 3 din se jis account pe kaam nahi hua, aur bina proof wali entries.
- **AI summary:** roz 8:30 PM IST pe apne aap banta hai. Kabhi bhi "Banao" dabake bhi bana sakte ho.
- **Logs:** CSV export. **Settings:** PIN reset, naya employee add karna, kisi user ko band karna.

## Notes
- PIN galat daalne pe: 5 baar galat hone ke baad 15 minute ka lock lagta hai. Login session 30 din chalta hai.
- Agar Google Gemini model ka naam badal de to `wrangler.toml` mein `GEMINI_MODEL` update karo.
- Cron UTC mein chalta hai: `0 15 * * *` ka matlab 8:30 PM IST hai.
