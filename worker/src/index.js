// Vacations API (Cloudflare Worker + one SQLite Durable Object per trip)
// - POST   /api/login                     password -> session token (checked here, never in the browser)
// - GET    /api/:trip/state               { activities, events }
// - PUT    /api/:trip/activities/:id      create or update a draggable activity
// - PUT    /api/:trip/order               { ids }: the order of the activity list
// - PUT    /api/:trip/events/:id          create or update something on the calendar
// - DELETE /api/:trip/(activities|events)/:id
// - PUT    /api/:trip/cover             lock page photo, raw image bytes
// - GET    /api/:trip/cover             PUBLIC, no sign-in: the lock page shows it
// Every change returns the new state. Items are stored one per row, so two people
// editing different things never overwrite each other.
//
// Secrets (`wrangler secret put`, or .dev.vars locally): PW_SALT, PW_HASH, SESSION_SECRET
import { DurableObject } from "cloudflare:workers";

// Within one part of a day: the saved order, then timed items by time, then the rest as added.
const EVENT_ORDER = "pos IS NULL, pos, time IS NULL, time, created, id";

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
        const img = await env.TRIP.get(env.TRIP.idFromName(trip)).getCover();
        if (!img) return json({ error: "Not found" }, 404);
        return new Response(img.data, { headers: { "Content-Type": img.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600", ...cors } });
      }
      if (!(await authed(req, env))) return json({ error: "Not signed in" }, 401);
      if (!Object.hasOwn(TRIPS, trip)) return json({ error: "Not found" }, 404);
      const db = env.TRIP.get(env.TRIP.idFromName(trip));

      if (route === "GET state") return json(await db.state(trip));
      if (route === "PUT cover" && id === undefined) {
        const type = req.headers.get("Content-Type") || "";
        if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "Use a JPEG, PNG or WebP picture." }, 415);
        if (Number(req.headers.get("Content-Length")) > MAX_IMAGE) return json({ error: "That picture is too large." }, 413);
        const data = await req.arrayBuffer();
        if (!data.byteLength || data.byteLength > MAX_IMAGE) return json({ error: "That picture is too large." }, 413);
        await db.setCover(type, data);
        return json({ ok: true });
      }
      if (route === "PUT order" && id === undefined) {
        const { ids } = await body(req);
        if (!Array.isArray(ids) || ids.length > 500 || !ids.every((i) => typeof i === "string")) throw new Bad("Bad data");
        return json(await db.reorder(trip, ids));
      }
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
    // The image and no_picture columns are unused since pictures were taken out (for now).
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS activities (id TEXT PRIMARY KEY, title TEXT NOT NULL, image TEXT, no_picture INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, day TEXT NOT NULL, slot TEXT NOT NULL,
        time TEXT, note TEXT NOT NULL, image TEXT, no_picture INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tries (ip TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      DELETE FROM meta WHERE k = 'home';
    `);
    for (const table of ["activities", "events"]) {
      const has = this.sql.exec(`PRAGMA table_info(${table})`).toArray().map((c) => c.name);
      for (const column of table === "events" ? ["just_dad", "just_mom", "pos"] : ["just_dad", "just_mom"])
        if (!has.includes(column)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER`);
    }
  }

  // Starter activities go in once, so deleting one sticks.
  seed(trip) {
    if (this.sql.exec("SELECT 1 FROM meta WHERE k = 'seeded'").toArray().length) return;
    TRIPS[trip].activities.forEach((title, i) =>
      this.sql.exec("INSERT INTO activities (id, title, no_picture, created) VALUES (?, ?, 0, ?)", `starter-${i}`, title, i));
    this.sql.exec("INSERT INTO meta VALUES ('seeded', '1')");
  }

  state(trip) {
    this.seed(trip);
    const row = ({ just_dad, just_mom, ...r }) => ({ ...r, justDad: !!just_dad, justMom: !!just_mom });
    return {
      activities: this.sql.exec("SELECT id, title, just_dad, just_mom FROM activities ORDER BY created, id").toArray().map(row),
      events: this.sql.exec(`SELECT id, kind, title, day, slot, time, note, just_dad, just_mom FROM events ORDER BY day, ${EVENT_ORDER}`).toArray().map(row),
    };
  }

  putActivity(trip, a) {
    this.seed(trip);
    this.sql.exec(`INSERT INTO activities (id, title, just_dad, just_mom, no_picture, created) VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT (id) DO UPDATE SET title = excluded.title,
        just_dad = COALESCE(excluded.just_dad, just_dad), just_mom = COALESCE(excluded.just_mom, just_mom)`,
      a.id, a.title, a.justDad, a.justMom, Date.now());
    return this.state(trip);
  }

  // `created` is the sort key: small numbers once reordered, so newer activities still go last.
  reorder(trip, ids) {
    ids.forEach((id, i) => this.sql.exec("UPDATE activities SET created = ? WHERE id = ?", i, id));
    return this.state(trip);
  }

  putEvent(trip, e) {
    const old = this.sql.exec("SELECT day, slot, time FROM events WHERE id = ?", e.id).toArray()[0];
    this.sql.exec(`INSERT INTO events (id, kind, title, day, slot, time, note, just_dad, just_mom, no_picture, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, title = excluded.title, day = excluded.day, slot = excluded.slot,
        time = excluded.time, note = excluded.note,
        just_dad = COALESCE(excluded.just_dad, just_dad), just_mom = COALESCE(excluded.just_mom, just_mom)`,
      e.id, e.kind, e.title, e.day, e.slot, e.time, e.note, e.justDad, e.justMom, Date.now());
    if (!old || old.day !== e.day || old.slot !== e.slot || old.time !== e.time || e.before !== undefined) this.place(e);
    return this.state(trip);
  }

  // Puts an event in its spot among the others in the same part of the day: before the one named, last if
  // `before` is null, or if it wasn't said where, by time (and without a time, last).
  place({ id, day, slot, time, before }) {
    const rows = this.sql.exec(`SELECT id, time FROM events WHERE day = ? AND slot = ? AND id != ? ORDER BY ${EVENT_ORDER}`, day, slot, id).toArray();
    let at = rows.length;
    if (before) at = rows.findIndex((r) => r.id === before);
    else if (before === undefined && time) {
      at = rows.findIndex((r) => r.time && r.time > time);
      if (at < 0) at = rows.findLastIndex((r) => r.time) + 1;
    }
    if (at < 0) at = rows.length;
    rows.splice(at, 0, { id });
    rows.forEach((r, i) => this.sql.exec("UPDATE events SET pos = ? WHERE id = ?", i, r.id));
  }

  remove(trip, table, id) {
    this.sql.exec(`DELETE FROM ${table === "events" ? "events" : "activities"} WHERE id = ?`, id);
    return this.state(trip);
  }

  setCover(type, data) {
    this.sql.exec("INSERT OR REPLACE INTO images VALUES ('cover', ?, ?, ?)", type, data, Date.now());
  }

  getCover() {
    return this.sql.exec("SELECT type, data FROM images WHERE id = 'cover'").toArray()[0] || null;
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
  // Left out (null) means "keep what it was", so a page opened before this existed can't clear it.
  // Only one of the two can be on: turning one on turns the other off.
  const flag = (on, other) => (on === true ? 1 : other === true || on === false ? 0 : null);
  return { id, title, justDad: flag(b.justDad, b.justMom), justMom: flag(b.justMom, b.justDad) };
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
    before: b.before === null || typeof b.before === "string" ? b.before : undefined,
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
