import { useCallback, useEffect, useRef, useState } from "react"
import { getState, remove, save, saveOrder, SignedOut, type Activity, type TripEvent, type TripState } from "./api"

const POLL_MS = 5000

// The shared calendar: changes show at once, then the server's copy replaces them.
// Polls while the page is visible so everyone sees each other's changes.
export function useTrip(trip: string, onSignedOut: () => void) {
  const [state, setState] = useState<TripState | null>(null)
  const [error, setError] = useState("")
  const pending = useRef(0)
  const changes = useRef(0) // bumps on every local change, so a poll that started earlier is ignored

  const refresh = useCallback(async () => {
    const started = changes.current
    try {
      const s = await getState(trip)
      if (pending.current || started !== changes.current) return
      setState(s)
      setError("")
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut()
      else setError((e as Error).message)
    }
  }, [trip, onSignedOut])

  useEffect(() => {
    const tick = () => { if (!document.hidden) void refresh() }
    tick()
    const timer = setInterval(tick, POLL_MS)
    document.addEventListener("visibilitychange", tick)
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick) }
  }, [refresh])

  async function change(local: (s: TripState) => TripState, send: () => Promise<TripState>) {
    setState((s) => s && local(s))
    pending.current++
    changes.current++
    let failed = ""
    try {
      const s = await send()
      if (pending.current === 1) setState(s)
    } catch (e) {
      if (e instanceof SignedOut) return onSignedOut()
      failed = (e as Error).message
    } finally {
      pending.current--
      changes.current++
    }
    if (failed) await refresh() // put back what the server has
    setError(failed && `Not saved. ${failed}`)
  }

  const upsert = <T extends Activity>(list: T[], item: T) =>
    list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]

  function putBefore(list: TripEvent[], e: TripEvent, before: string | null) {
    const next = list.filter((x) => x.id !== e.id)
    const at = next.findIndex((x) => x.id === before)
    next.splice(at < 0 ? next.length : at, 0, e)
    return next
  }

  return {
    state, error,
    // `before`: the event it goes in front of, or null for last in its part of the day. Leave it out to let the server decide.
    saveEvent: (e: TripEvent, before?: string | null) =>
      change((s) => ({ ...s, events: before === undefined ? upsert(s.events, e) : putBefore(s.events, e, before) }), () => save(trip, "events", { ...e, before })),
    saveActivity: (a: Activity) => change((s) => ({ ...s, activities: upsert(s.activities, a) }), () => save(trip, "activities", a)),
    saveActivities: (list: Activity[]) => change((s) => ({ ...s, activities: list }), () => saveOrder(trip, list.map((a) => a.id))),
    removeEvent: (id: string) => change((s) => ({ ...s, events: s.events.filter((e) => e.id !== id) }), () => remove(trip, "events", id)),
    removeActivity: (id: string) => change((s) => ({ ...s, activities: s.activities.filter((a) => a.id !== id) }), () => remove(trip, "activities", id)),
  }
}
