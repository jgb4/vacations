import type { Slot } from "./trips"

export type Activity = { id: string; title: string; image: string | null; noPicture: boolean }
export type TripEvent = Activity & { kind: "activity" | "travel"; day: string; slot: Slot; time: string | null; note: string }
export type TripState = { home: { title: string; note: string } | null; activities: Activity[]; events: TripEvent[] }

// The API (Cloudflare Worker) checks the password and stores the calendar.
const API = location.hostname === "localhost"
  ? "http://localhost:8787"
  : "https://vacations-api.gift-ideas-api.workers.dev"
const TOKEN_KEY = "vacations-token"

export function getToken() { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }
export function setToken(t: string | null) {
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY) } catch { /* private mode */ }
}

export class SignedOut extends Error {}

async function request(path: string, opts: RequestInit = {}) {
  let res: Response
  try {
    res = await fetch(`${API}/api/${path}`, { ...opts, headers: { Authorization: "Bearer " + (getToken() || ""), ...opts.headers } })
  } catch {
    throw new Error("Can't reach the calendar. Check your connection.")
  }
  if (res.ok) return res
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && path !== "login") { setToken(null); throw new SignedOut("Signed out") }
  throw new Error(data.error || `Request failed (${res.status})`)
}

export async function login(password: string) {
  const res = await request("login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) })
  setToken((await res.json()).token)
}
// The lock page photo. Public: it loads before sign-in.
export const coverUrl = (trip: string) => `${API}/api/${trip}/cover`
export const getState = async (trip: string): Promise<TripState> => (await request(`${trip}/state`)).json()
export const save = async (trip: string, kind: "activities" | "events", item: Activity): Promise<TripState> =>
  (await request(`${trip}/${kind}/${item.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) })).json()
export const remove = async (trip: string, kind: "activities" | "events", id: string): Promise<TripState> =>
  (await request(`${trip}/${kind}/${id}`, { method: "DELETE" })).json()

// Shrinks the photo in the browser (which also strips its location data), then uploads it.
export async function uploadPicture(trip: string, file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error("Couldn't read that picture. Try a JPEG or PNG.") })
  const scale = Math.min(1, 1200 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bmp.width * scale))
  canvas.height = Math.max(1, Math.round(bmp.height * scale))
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.8))
  if (!blob) throw new Error("Couldn't read that picture. Try a JPEG or PNG.")
  return (await (await request(`${trip}/images`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob })).json()).id
}

// Pictures need the sign-in header, so <img src> can't load them directly.
const pictures = new Map<string, Promise<string>>()
export function pictureUrl(trip: string, id: string) {
  let p = pictures.get(id)
  if (!p) {
    p = request(`${trip}/images/${id}`).then((r) => r.blob()).then((b) => URL.createObjectURL(b))
    p.catch(() => pictures.delete(id))
    pictures.set(id, p)
  }
  return p
}
