import type { Slot } from "./trips"

export type Activity = { id: string; title: string; justDad: boolean; justMom: boolean }
// Activities for one person. At most one is on; each has its own highlight in index.css.
export const JUST = [
  { key: "justDad", label: "Just Dad", tag: "Dad", highlight: "just-dad" },
  { key: "justMom", label: "Just Mom/Gaga", tag: "Mom/Gaga", highlight: "just-mom" },
] as const
export const justFor = (a: Activity) => JUST.find((j) => a[j.key])

export type TripEvent = Activity & { kind: "activity" | "travel"; day: string; slot: Slot; time: string | null; note: string }
export type TripState = { activities: Activity[]; events: TripEvent[] }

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
export const save = async (trip: string, kind: "activities" | "events", item: Activity & { before?: string | null }): Promise<TripState> =>
  (await request(`${trip}/${kind}/${item.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) })).json()
export const saveOrder = async (trip: string, ids: string[]): Promise<TripState> =>
  (await request(`${trip}/order`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) })).json()
export const remove = async (trip: string, kind: "activities" | "events", id: string): Promise<TripState> =>
  (await request(`${trip}/${kind}/${id}`, { method: "DELETE" })).json()
