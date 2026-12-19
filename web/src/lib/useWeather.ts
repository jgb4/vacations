import { useEffect, useState } from "react"
import type { Trip } from "./trips"

export type Weather = { high: number; low: number; text: string }

// WMO weather codes, grouped into a word or two.
function describe(code: number) {
  if (code === 0) return "Sunny"
  if (code === 1) return "Mostly sunny"
  if (code === 2) return "Partly cloudy"
  if (code === 3) return "Cloudy"
  if (code <= 48) return "Fog"
  if (code <= 57) return "Drizzle"
  if (code <= 67) return "Rain"
  if (code <= 77) return "Snow"
  if (code <= 82) return "Showers"
  if (code <= 86) return "Snow"
  return "Storms"
}

// Daily forecast by day, refreshed hourly. It's an extra: if it can't load, the calendar just omits it.
export function useWeather({ lat, lon, first, last, timeZone }: Trip) {
  const [days, setDays] = useState<Record<string, Weather>>({})
  useEffect(() => {
    const query = new URLSearchParams({
      latitude: String(lat), longitude: String(lon), timezone: timeZone, start_date: first, end_date: last,
      daily: "weather_code,temperature_2m_max,temperature_2m_min", temperature_unit: "fahrenheit",
    })
    let on = true
    async function load() {
      try {
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`)
        if (!res.ok) return
        const { daily } = await res.json()
        const next: Record<string, Weather> = {}
        daily.time.forEach((day: string, i: number) => {
          const [high, low, code] = [daily.temperature_2m_max[i], daily.temperature_2m_min[i], daily.weather_code[i]]
          if (high != null && low != null && code != null) next[day] = { high: Math.round(high), low: Math.round(low), text: describe(code) }
        })
        if (on) setDays(next)
      } catch { /* offline or no forecast */ }
    }
    void load()
    const timer = setInterval(load, 3600_000)
    return () => { on = false; clearInterval(timer) }
  }, [lat, lon, first, last, timeZone])
  return days
}
