// Vacations API (Cloudflare Worker + one SQLite Durable Object per trip)
// - POST   /api/login                     password -> session token (checked here, never in the browser)
// - GET    /api/:trip/state               { home, activities, events }
// - PUT    /api/:trip/home                homebase { title, note }, shown in the page header
// - PUT    /api/:trip/activities/:id      create or update a draggable activity
// - PUT    /api/:trip/events/:id          create or update something on the calendar
// - DELETE /api/:trip/(activities|events)/:id
// - POST   /api/:trip/images              raw image bytes -> { id }
// - GET    /api/:trip/images/:id
// - PUT    /api/:trip/cover             lock page photo, raw image bytes
// - GET    /api/:trip/cover             PUBLIC, no sign-in: the lock page shows it
// Every change returns the new state. Items are stored one per row, so two people
// editing different things never overwrite each other.
//
// Secrets (`wrangler secret put`, or .dev.vars locally): PW_SALT, PW_HASH, SESSION_SECRET
import { DurableObject } from "cloudflare:workers";

// Trip id -> its days and starter activities.
const TRIPS = {
  "2026-naples": {
    first: "2026-12-19",
    last: "2026-12-25",
    activities: [
      "Naples Zoo", "Beach", "Pool", "Gym", "Pepi's Pizza", "Sunset at the beach", "Fifth Avenue South",
      "Botanical Garden", "Everglades airboat ride", "Dolphin cruise", "Mini golf", "Christmas lights drive", "Movie night",
    ],
  },
};
const SLOTS = ["morning", "afternoon", "evening"];
const TOKEN_DAYS = 60;
const MAX_IMAGE = 1_500_000; // a Durable Object row holds 2 MB
const MAX_TRIES = 10;
const enc = new TextEncoder();

class Bad extends Error {}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
      "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors } });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });

    const [, api, trip, kind, id, extra] = new URL(req.url).pathname.split("/");
    const route = `${req.method} ${kind}`;
    try {
      if (api !== "api" || extra !== undefined) return json({ error: "Not found" }, 404);
      if (trip === "login" && req.method === "POST") return json(...(await login(req, env)));
      if (route === "GET cover" && id === undefined && Object.hasOwn(TRIPS, trip)) {
        const img = await env.TRIP.get(env.TRIP.idFromName(trip)).getImage("cover");
        if (!img) return json({ error: "Not found" }, 404);
        return new Response(img.data, { headers: { "Content-Type": img.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600", ...cors } });
      }
      if (!(await authed(req, env))) return json({ error: "Not signed in" }, 401);
      if (!Object.hasOwn(TRIPS, trip)) return json({ error: "Not found" }, 404);
      const db = env.TRIP.get(env.TRIP.idFromName(trip));

      if (route === "GET state") return json(await db.state(trip));
      if (route === "POST images" || (route === "PUT cover" && id === undefined)) {
        const type = req.headers.get("Content-Type") || "";
        if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "Use a JPEG, PNG or WebP picture." }, 415);
        if (Number(req.headers.get("Content-Length")) > MAX_IMAGE) return json({ error: "That picture is too large." }, 413);
        const data = await req.arrayBuffer();
        if (!data.byteLength || data.byteLength > MAX_IMAGE) return json({ error: "That picture is too large." }, 413);
        return json({ id: await db.addImage(type, data, kind === "cover" ? "cover" : undefined) });
      }
      if (route === "GET images") {
        const img = await db.getImage(id);
        if (!img) return json({ error: "Not found" }, 404);
        return new Response(img.data, { headers: { "Content-Type": img.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable", ...cors } });
      }
      if (route === "PUT home" && id === undefined) return json(await db.putHome(trip, cleanHome(await body(req))));
      if (!/^[\w-]{1,40}$/.test(id || "")) return json({ error: "Not found" }, 404);
      if (route === "PUT activities") return json(await db.putActivity(trip, cleanActivity(id, await body(req))));
      if (route === "PUT events") return json(await db.putEvent(trip, cleanEvent(TRIPS[trip], id, await body(req))));
      if (route === "DELETE activities" || route === "DELETE events") return json(await db.remove(trip, kind, id));
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof Bad) return json({ error: e.message }, 400);
      console.error(e);
      return json({ error: "Something went wrong. Try again." }, 500);
    }
  },
};

export class Trip extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS activities (id TEXT PRIMARY KEY, title TEXT NOT NULL, image TEXT, no_picture INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, day TEXT NOT NULL, slot TEXT NOT NULL,
        time TEXT, note TEXT NOT NULL, image TEXT, no_picture INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tries (ip TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    `);
  }

  // Starter activities go in once, so deleting one sticks.
  seed(trip) {
    if (this.sql.exec("SELECT 1 FROM meta WHERE k = 'seeded'").toArray().length) return;
    TRIPS[trip].activities.forEach((title, i) =>
      this.sql.exec("INSERT INTO activities VALUES (?, ?, NULL, 0, ?)", `starter-${i}`, title, i));
    this.sql.exec("INSERT INTO meta VALUES ('seeded', '1')");
  }

  state(trip) {
    this.seed(trip);
    const row = ({ no_picture, ...r }) => ({ ...r, noPicture: !!no_picture });
    const home = this.sql.exec("SELECT v FROM meta WHERE k = 'home'").toArray()[0];
    return {
      home: home ? JSON.parse(home.v) : null,
      activities: this.sql.exec("SELECT * FROM activities ORDER BY created, id").toArray().map(row),
      events: this.sql.exec("SELECT * FROM events ORDER BY day, time IS NULL, time, created, id").toArray().map(row),
    };
  }

  putHome(trip, home) {
    this.sql.exec("INSERT OR REPLACE INTO meta VALUES ('home', ?)", JSON.stringify(home));
    return this.state(trip);
  }

  putActivity(trip, a) {
    this.seed(trip);
    this.sql.exec(`INSERT INTO activities VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET title = excluded.title, image = excluded.image, no_picture = excluded.no_picture`,
      a.id, a.title, a.image, a.noPicture, Date.now());
    this.sweepImages();
    return this.state(trip);
  }

  putEvent(trip, e) {
    this.sql.exec(`INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, title = excluded.title, day = excluded.day, slot = excluded.slot,
        time = excluded.time, note = excluded.note, image = excluded.image, no_picture = excluded.no_picture`,
      e.id, e.kind, e.title, e.day, e.slot, e.time, e.note, e.image, e.noPicture, Date.now());
    this.sweepImages();
    return this.state(trip);
  }

  remove(trip, table, id) {
    this.sql.exec(`DELETE FROM ${table === "events" ? "events" : "activities"} WHERE id = ?`, id);
    this.sweepImages();
    return this.state(trip);
  }

  addImage(type, data, id = crypto.randomUUID()) {
    this.sql.exec("INSERT OR REPLACE INTO images VALUES (?, ?, ?, ?)", id, type, data, Date.now());
    return id;
  }

  getImage(id) {
    return this.sql.exec("SELECT type, data FROM images WHERE id = ?", id || "").toArray()[0] || null;
  }

  // Drop pictures nothing uses any more (a day's grace for uploads still being saved).
  sweepImages() {
    this.sql.exec(`DELETE FROM images WHERE created < ? AND id != 'cover'
      AND id NOT IN (SELECT image FROM events WHERE image IS NOT NULL)
      AND id NOT IN (SELECT image FROM activities WHERE image IS NOT NULL)`, Date.now() - 864e5);
  }

  // Counts a login attempt; false once there have been too many wrong ones in 15 minutes.
  allowTry(ip) {
    const now = Date.now();
    this.sql.exec("DELETE FROM tries WHERE until < ?", now);
    const { n } = this.sql.exec(
      "INSERT INTO tries VALUES (?, 1, ?) ON CONFLICT (ip) DO UPDATE SET n = n + 1 RETURNING n", ip, now + 900_000).one();
    return n <= MAX_TRIES;
  }
  clearTries(ip) { this.sql.exec("DELETE FROM tries WHERE ip = ?", ip); }
}

// ---------- input checks ----------
async function body(req) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") throw new Bad("Bad data");
  return b;
}
function cleanActivity(id, b) {
  const title = String(b.title ?? "").trim().slice(0, 80);
  if (!title) throw new Bad("Give it a name.");
  const noPicture = b.noPicture ? 1 : 0;
  const image = !noPicture && /^[\w-]{1,40}$/.test(b.image || "") ? b.image : null;
  return { id, title, image, noPicture };
}
function cleanHome(b) {
  const title = String(b.title ?? "").trim().slice(0, 80);
  if (!title) throw new Bad("Give it a name.");
  return { title, note: String(b.note ?? "").trim().slice(0, 200) };
}
function cleanEvent(trip, id, b) {
  const day = String(b.day);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || day < trip.first || day > trip.last) throw new Bad("Pick a day of the trip.");
  if (!SLOTS.includes(b.slot)) throw new Bad("Pick a time of day.");
  return {
    ...cleanActivity(id, b), day, slot: b.slot,
    kind: b.kind === "travel" ? "travel" : "activity",
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || "") ? b.time : null,
    note: String(b.note ?? "").trim().slice(0, 500),
  };
}

// ---------- auth ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}
function sameString(a, b) { // constant-time-ish compare
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function login(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "local";
  const gate = env.TRIP.get(env.TRIP.idFromName("login"));
  if (!(await gate.allowTry(ip))) return [{ error: "Too many tries. Wait 15 minutes." }, 429];
  const { password } = (await req.json().catch(() => null)) || {};
  const ok = typeof password === "string" && !!env.PW_HASH && sameString(await sha256(env.PW_SALT + ":" + password), env.PW_HASH);
  if (!ok) return [{ error: "Wrong password." }, 401];
  await gate.clearTries(ip);
  const exp = String(Date.now() + TOKEN_DAYS * 864e5);
  return [{ token: exp + "." + (await hmac(env.SESSION_SECRET, exp)) }, 200];
}
async function authed(req, env) {
  const t = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const [exp, sig] = t.split(".");
  if (!exp || !sig || !env.SESSION_SECRET || !(Number(exp) > Date.now())) return false;
  return sameString(sig, await hmac(env.SESSION_SECRET, exp));
}
