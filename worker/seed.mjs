// Saves the homebase and travel events in seed.local.json (git-ignored: names, address, times).
// PASSWORD='...' API=https://... node seed.mjs      Safe to re-run: same ids are updated.
import { readFileSync } from "node:fs";
const { API = "http://localhost:8787", PASSWORD: password } = process.env;
const call = async (path, method, body, token) => {
  const r = await fetch(API + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
};
const { token } = await call("/api/login", "POST", { password });
const { trip, home, events } = JSON.parse(readFileSync(new URL("./seed.local.json", import.meta.url)));
if (home) await call(`/api/${trip}/home`, "PUT", home, token);
for (const { id, ...e } of events) await call(`/api/${trip}/events/${id}`, "PUT", e, token);
console.log(`Saved ${events.length} events`);
