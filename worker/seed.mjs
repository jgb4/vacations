// Also uploads cover.local.jpg, if present, as the lock page photo (public: shown before sign-in).
// Saves the homebase and travel events in seed.local.json (git-ignored: names, address, times).
// PASSWORD='...' API=https://... node seed.mjs      Safe to re-run: same ids are updated.
import { existsSync, readFileSync } from "node:fs";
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
const cover = new URL("./cover.local.jpg", import.meta.url);
if (existsSync(cover)) {
  const r = await fetch(`${API}/api/${trip}/cover`, { method: "PUT", headers: { "Content-Type": "image/jpeg", Authorization: `Bearer ${token}` }, body: readFileSync(cover) });
  if (!r.ok) throw new Error(`cover: ${(await r.json()).error}`);
}
console.log(`Saved ${events.length} events`);
