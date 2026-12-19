export type Slot = "morning" | "afternoon" | "evening"
export const SLOTS: { id: Slot; name: string }[] = [
  { id: "morning", name: "Morning" },
  { id: "afternoon", name: "Afternoon" },
  { id: "evening", name: "Evening" },
]

export type Trip = { id: string; name: string; path: string; first: string; last: string; timeZone: string; lat: number; lon: number }
// The days are also checked by the worker (TRIPS in worker/src/index.js).
export const TRIPS: Trip[] = [
  { id: "2026-naples", name: "Naples", path: "2026/naples/", first: "2026-12-19", last: "2026-12-25", timeZone: "America/New_York", lat: 26.14, lon: -81.79 },
]

// Days are plain YYYY-MM-DD strings, handled in UTC so they never shift by time zone.
const utc = (day: string) => new Date(day + "T00:00:00Z")
export const fmtDay = (day: string, opts: Intl.DateTimeFormatOptions) => utc(day).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" })
export function tripDays(t: Trip) {
  const days: string[] = []
  for (let d = utc(t.first); d <= utc(t.last); d = new Date(+d + 864e5)) days.push(d.toISOString().slice(0, 10))
  return days
}
export const today = (t: Trip) => new Date().toLocaleDateString("en-CA", { timeZone: t.timeZone })

export const slotOf = (time: string): Slot => (time < "12:00" ? "morning" : time < "17:00" ? "afternoon" : "evening")
export function fmtTime(time: string) {
  const [h, m] = time.split(":").map(Number)
  return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`
}
