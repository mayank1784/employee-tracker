// Generates the Web Push (VAPID) key pair. Run once:  npm run vapid
// Then:  npx wrangler secret put VAPID_JWK   and paste the JSON line it prints.
// For local dev, put the same line in .dev.vars as VAPID_JWK='...'
import { webcrypto as c } from 'node:crypto';
const kp = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { x, y, d } = await c.subtle.exportKey('jwk', kp.privateKey);
const line = JSON.stringify({ x, y, d });
console.log('\nVAPID_JWK (secret — keep private):\n' + line + '\n');
console.log("Local dev (.dev.vars):\nVAPID_JWK='" + line + "'\n");
console.log('Warning: generate this only once. New keys = everyone has to turn notifications on again.');
