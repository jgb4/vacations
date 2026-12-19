import { useEffect, useState } from "react"
import { pictureUrl } from "@/lib/api"
import { cn } from "@/lib/utils"

export function Picture({ trip, id, className }: { trip: string; id: string; className?: string }) {
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null)
  useEffect(() => {
    let on = true
    pictureUrl(trip, id).then((url) => { if (on) setLoaded({ id, url }) }, () => { /* leave the gray box */ })
    return () => { on = false }
  }, [trip, id])
  const url = loaded?.id === id ? loaded.url : null
  return url
    ? <img src={url} alt="" draggable={false} className={cn("object-cover", className)} />
    : <div className={cn("bg-muted", className)} />
}
