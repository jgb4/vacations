// Runs against `npm run dev` with PASSWORD set: PASSWORD='...' npm test
import test from "node:test";
import assert from "node:assert/strict";
const API = process.env.API || "http://localhost:8787";
const T = "/api/2026-naples";
const call = (path, method = "GET", body, token, headers = {}) =>
  fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers }, body: body && (body instanceof Uint8Array ? body : JSON.stringify(body)) });
const token = (await (await call("/api/login", "POST", { password: process.env.PASSWORD })).json()).token;
const ev = { title: "Test", day: "2026-12-20", slot: "morning" };

test("needs the password", async () => {
  assert.equal((await call("/api/login", "POST", { password: "nope" })).status, 401);
  assert.equal((await call(`${T}/state`)).status, 401);
  assert.equal((await call(`${T}/state`, "GET", null, `${Date.now() + 1e9}.bad`)).status, 401);
  assert.ok(token);
});
test("starter activities are there", async () => {
  const s = await (await call(`${T}/state`, "GET", null, token)).json();
  assert.ok(s.activities.some((a) => a.title === "Naples Zoo"));
});
test("simultaneous edits both survive", async () => {
  await Promise.all(["t-a", "t-b"].map((id) => call(`${T}/events/${id}`, "PUT", ev, token)));
  let s = await (await call(`${T}/state`, "GET", null, token)).json();
  assert.equal(s.events.filter((e) => e.id === "t-a" || e.id === "t-b").length, 2);
  await call(`${T}/events/t-a`, "DELETE", null, token);
  s = await (await call(`${T}/events/t-b`, "DELETE", null, token)).json();
  assert.equal(s.events.filter((e) => e.id.startsWith("t-")).length, 0);
});
test("activities can be reordered, and new ones go last", async () => {
  const list = async () => (await (await call(`${T}/state`, "GET", null, token)).json()).activities.map((a) => a.id);
  const before = await list();
  const moved = [...before.slice(1), before[0]];
  await call(`${T}/order`, "PUT", { ids: moved }, token);
  assert.deepEqual(await list(), moved);
  await call(`${T}/activities/t-new`, "PUT", { title: "New" }, token);
  assert.equal((await list()).at(-1), "t-new");
  await call(`${T}/activities/t-new`, "DELETE", null, token);
  await call(`${T}/order`, "PUT", { ids: before }, token);
  assert.deepEqual(await list(), before);
  assert.equal((await call(`${T}/order`, "PUT", { ids: "x" }, token)).status, 400);
});
test("Just Dad is saved, and kept when a save leaves it out", async () => {
  const put = async (extra) => (await (await call(`${T}/events/t-dad`, "PUT", { ...ev, ...extra }, token)).json()).events.find((e) => e.id === "t-dad").justDad;
  assert.equal(await put({}), false);
  assert.equal(await put({ justDad: true }), true);
  assert.equal(await put({}), true);
  assert.equal(await put({ justDad: false }), false);
  await call(`${T}/events/t-dad`, "DELETE", null, token);
});
test("Just Mom is saved, and swaps with Just Dad", async () => {
  const put = async (extra) => {
    const e = (await (await call(`${T}/events/t-mom`, "PUT", { ...ev, ...extra }, token)).json()).events.find((x) => x.id === "t-mom");
    return [e.justDad, e.justMom];
  };
  assert.deepEqual(await put({ justDad: false, justMom: true }), [false, true]);
  assert.deepEqual(await put({}), [false, true]);
  assert.deepEqual(await put({ justDad: false }), [false, true]);
  assert.deepEqual(await put({ justDad: true }), [true, false]);
  assert.deepEqual(await put({ justDad: false, justMom: false }), [false, false]);
  await call(`${T}/events/t-mom`, "DELETE", null, token);
});
test("events keep the order they're put in", async () => {
  const day = "2026-12-23";
  const put = async (id, extra = {}) => {
    const s = await (await call(`${T}/events/o-${id}`, "PUT", { title: id, day, slot: "afternoon", ...extra }, token)).json();
    return s.events.filter((e) => e.id.startsWith("o-") && e.day === day && e.slot === "afternoon").map((e) => e.title).join("");
  };
  await put("a"); await put("b");
  assert.equal(await put("c"), "abc");
  assert.equal(await put("c", { before: "o-a" }), "cab");
  assert.equal(await put("c", { before: null }), "abc");
  assert.equal(await put("b", { title: "b" }), "abc"); // a plain edit doesn't move it
  assert.equal(await put("d", { time: "14:00" }), "dabc"); // timed ones go first, by time
  assert.equal(await put("e", { time: "13:00" }), "edabc");
  assert.equal(await put("e", { time: "13:00", before: null }), "dabce"); // unless dragged elsewhere
  assert.equal(await put("b", { before: "o-gone" }), "daceb");
  for (const id of "abcde") await call(`${T}/events/o-${id}`, "DELETE", null, token);
});
test("rejects bad input", async () => {
  for (const bad of [{ day: "2026-12-26" }, { slot: "noon" }, { title: " " }])
    assert.equal((await call(`${T}/events/t-x`, "PUT", { ...ev, ...bad }, token)).status, 400);
  assert.equal((await call("/api/nope/state", "GET", null, token)).status, 404);
  assert.equal((await call(`${T}/cover`, "PUT", new Uint8Array(9), token, { "Content-Type": "text/html" })).status, 415);
});
test("only a signed-in person can change the lock page photo", async () => {
  assert.equal((await call(`${T}/cover`, "PUT", new Uint8Array(9), "bad", { "Content-Type": "image/jpeg" })).status, 401);
});
