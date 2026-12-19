// PASSWORD='...' node make-secrets.mjs > secrets.local.json
// Use the output for local dev (as .dev.vars) and for `wrangler secret bulk secrets.local.json`.
import { createHash, randomBytes } from "node:crypto";
const pw = process.env.PASSWORD;
if (!pw) { console.error("Set PASSWORD"); process.exit(1); }
const PW_SALT = randomBytes(16).toString("hex");
console.log(JSON.stringify({
  PW_SALT,
  PW_HASH: createHash("sha256").update(`${PW_SALT}:${pw}`).digest("hex"),
  SESSION_SECRET: randomBytes(32).toString("hex"),
}, null, 2));
