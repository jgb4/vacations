import { useCallback, useState } from "react"
import {
  DndContext, DragOverlay, MouseSensor, pointerWithin, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent,
} from "@dnd-kit/core"
import { PencilIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ItemDialog, type Draft } from "@/components/ItemDialog"
import { Login } from "@/components/Login"
import { Picture } from "@/components/Picture"
import { coverUrl, getToken, type Activity, type TripEvent } from "@/lib/api"
import { fmtDay, fmtTime, SLOTS, slotOf, today, tripDays, type Slot, type Trip } from "@/lib/trips"
import { useTrip } from "@/lib/useTrip"
import { useWeather } from "@/lib/useWeather"
import { cn } from "@/lib/utils"

const ACTIVITY_LIST = "activity-list"
type DragData = { from: "list"; item: Activity } | { from: "calendar"; item: TripEvent }

// On phones the activity list floats over the calendar: a drop on it is never a drop on the day behind it.
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.some((h) => h.id === ACTIVITY_LIST) ? hits.filter((h) => h.id === ACTIVITY_LIST) : hits
}

export function TripApp({ trip }: { trip: Trip }) {
  const [open, setOpen] = useState(() => !!getToken())
  const signOut = useCallback(() => setOpen(false), [])
  return open
    ? <Calendar trip={trip} onSignedOut={signOut} />
    : <Login cover={coverUrl(trip.id)} title={`${trip.name} ${trip.first.slice(0, 4)}`} onUnlock={() => setOpen(true)} />
}

function Calendar({ trip, onSignedOut }: { trip: Trip; onSignedOut: () => void }) {
  const { state, error, saveEvent, saveActivity, removeEvent, removeActivity } = useTrip(trip.id, onSignedOut)
  const weather = useWeather(trip)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dragging, setDragging] = useState<DragData | null>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }), // hold to drag, swipe to scroll
  )
  const days = tripDays(trip)
  const now = today(trip)

  function newEvent(a: Activity, day: string, slot: Slot): TripEvent {
    return { id: crypto.randomUUID(), kind: "activity", title: a.title, image: a.image, noPicture: a.noPicture, day, slot, time: null, note: "" }
  }
  function schedule(a: Activity) {
    const day = now < trip.first || now > trip.last ? trip.first : now
    setDraft({ isNew: true, on: "calendar", item: newEvent(a, day, "afternoon") })
  }
  function drop({ active, over }: DragEndEvent) {
    setDragging(null)
    const to = over?.data.current as { day: string; slot: Slot } | undefined
    const d = active.data.current as DragData
    if (!to?.day) return
    if (d.from === "list") return void saveEvent(newEvent(d.item, to.day, to.slot))
    if (d.item.day === to.day && d.item.slot === to.slot) return
    // Keep the time only if it still fits the new part of the day.
    const time = d.item.time && slotOf(d.item.time) === to.slot ? d.item.time : null
    void saveEvent({ ...d.item, ...to, time })
  }

  const range = `${fmtDay(trip.first, { month: "short", day: "numeric" })} – ${fmtDay(trip.last, { month: "short", day: "numeric", year: "numeric" })}`
  return (
    <DndContext sensors={sensors} collisionDetection={collide}
      onDragStart={(e) => setDragging(e.active.data.current as DragData)} onDragEnd={drop} onDragCancel={() => setDragging(null)}>
      <main className="mx-auto max-w-[1440px] px-4 pt-5 pb-40 md:px-6 md:pb-8">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-lg font-semibold tracking-tight">{trip.name}</h1>
          <p className="text-sm text-muted-foreground">{range}</p>
          {state?.home && (
            <p className="w-full text-sm">
              <span className="font-medium">{state.home.title}</span>
              {state.home.note && <span className="text-muted-foreground"> · {state.home.note}</span>}
            </p>
          )}
        </header>
        <p role="alert" className={cn("mt-2 text-sm text-destructive", !error && "hidden")}>{error}</p>

        {!state ? !error && <p className="mt-8 text-sm text-muted-foreground">Loading…</p> : (
          <div className="mt-4 md:grid md:grid-cols-[200px_minmax(0,1fr)] md:gap-6">
            <ActivityList activities={state.activities} trip={trip.id} onPick={schedule}
              onEdit={(item) => setDraft({ isNew: false, on: "list", item })}
              onNew={() => setDraft({ isNew: true, on: "list", item: { id: crypto.randomUUID(), title: "", image: null, noPicture: false } })} />
            <section aria-label="Calendar"
              className="md:grid md:grid-cols-[auto_repeat(7,minmax(0,1fr))] md:grid-rows-[auto_repeat(3,minmax(9rem,auto))] md:self-start md:border-b">
              <div aria-hidden className="hidden md:row-span-4 md:grid md:grid-rows-subgrid">
                <span />
                {SLOTS.map((s) => <span key={s.id} className="border-t pt-2 pr-3 text-xs text-muted-foreground">{s.name}</span>)}
              </div>
              {days.map((day) => (
                <section key={day} aria-label={fmtDay(day, { weekday: "long", month: "long", day: "numeric" })}
                  className="mb-6 md:row-span-4 md:mb-0 md:grid md:grid-rows-subgrid md:border-l">
                  <div className="flex items-baseline justify-between gap-2 pb-2 md:block md:px-2">
                  <h2 className={cn("text-sm font-medium", day === now && "text-brand")}>
                    {fmtDay(day, { weekday: "short" })} <span className={cn(day !== now && "text-muted-foreground")}>{fmtDay(day, { day: "numeric" })}</span>
                    {day === now && <span className="ml-1.5 text-xs font-normal">Today</span>}
                  </h2>
                  {weather[day] && (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      <span className="whitespace-nowrap">{weather[day].high}° / {weather[day].low}°</span>{" "}
                      <span className="whitespace-nowrap">{weather[day].text}</span>
                    </p>
                  )}
                  </div>
                  {SLOTS.map((s) => (
                    <Cell key={s.id} day={day} slot={s.id} name={s.name}>
                      {state.events.filter((e) => e.day === day && e.slot === s.id).map((e) => (
                        <EventItem key={e.id} event={e} trip={trip.id} onOpen={() => setDraft({ isNew: false, on: "calendar", item: e })} />
                      ))}
                    </Cell>
                  ))}
                </section>
              ))}
            </section>
            {Object.keys(weather).length > 0 && (
              <p className="text-xs text-muted-foreground md:col-start-2">
                Weather from <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline underline-offset-2">Open-Meteo</a>
              </p>
            )}
          </div>
        )}
      </main>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="w-fit max-w-48 cursor-grabbing truncate rounded-md border border-brand bg-background px-2 py-1 text-sm">{dragging.item.title}</div>
        )}
      </DragOverlay>
      {draft && (
        <ItemDialog key={draft.item.id} trip={trip.id} days={days} draft={draft} onClose={() => setDraft(null)}
          onSave={(d) => { setDraft(null); void (d.on === "calendar" ? saveEvent(d.item) : saveActivity(d.item)) }}
          onRemove={(d) => { setDraft(null); void (d.on === "calendar" ? removeEvent(d.item.id) : removeActivity(d.item.id)) }} />
      )}
    </DndContext>
  )
}

// A sidebar on wide screens; a swipeable strip along the bottom on phones.
function ActivityList({ activities, trip, onPick, onEdit, onNew }: {
  activities: Activity[]; trip: string; onPick: (a: Activity) => void; onEdit: (a: Activity) => void; onNew: () => void
}) {
  const { setNodeRef } = useDroppable({ id: ACTIVITY_LIST })
  return (
    <section ref={setNodeRef} aria-label="Activities"
      className="fixed inset-x-0 bottom-0 z-10 border-t bg-background pb-[env(safe-area-inset-bottom)] md:sticky md:top-5 md:max-h-[calc(100svh-2.5rem)] md:self-start md:overflow-y-auto md:border-0 md:pb-0">
      <div className="flex items-center justify-between px-4 pt-2 md:px-0 md:pt-0">
        <h2 className="text-sm font-medium">Activities</h2>
        <Button variant="outline" size="sm" onClick={onNew}>New</Button>
      </div>
      <p className="px-4 text-xs text-muted-foreground md:mt-1 md:px-0">
        <span className="md:hidden">Tap to add, or hold and drag to a day.</span>
        <span className="hidden md:inline">Drag onto a day, or click to add.</span>
      </p>
      <ul className="flex gap-2 overflow-x-auto px-4 py-3 md:mt-2 md:block md:divide-y md:overflow-visible md:border-y md:p-0">
        {activities.map((a) => <ActivityRow key={a.id} activity={a} trip={trip} onPick={() => onPick(a)} onEdit={() => onEdit(a)} />)}
      </ul>
    </section>
  )
}

function ActivityRow({ activity: a, trip, onPick, onEdit }: { activity: Activity; trip: string; onPick: () => void; onEdit: () => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `list:${a.id}`, data: { from: "list", item: a } satisfies DragData })
  return (
    <li className={cn("flex shrink-0 items-center rounded-md border md:rounded-none md:border-0", isDragging && "opacity-40")}>
      <button ref={setNodeRef} {...listeners} onClick={onPick}
        className="flex min-w-0 flex-1 cursor-grab touch-manipulation items-center gap-2 py-1.5 pl-2.5 text-left text-sm select-none [-webkit-touch-callout:none] hover:text-brand md:pl-0">
        {a.image && <Picture trip={trip} id={a.image} className="size-6 shrink-0 rounded-sm" />}
        <span className="truncate">{a.title}</span>
      </button>
      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${a.title}`} className="text-muted-foreground" onClick={onEdit}>
        <PencilIcon className="size-3" />
      </Button>
    </li>
  )
}

function Cell({ day, slot, name, children }: { day: string; slot: Slot; name: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${day}:${slot}`, data: { day, slot } })
  return (
    <div ref={setNodeRef} role="group" aria-label={name} data-cell={`${day}:${slot}`}
      className={cn("flex min-h-12 gap-3 border-t py-2 md:min-h-0 md:block md:px-1.5", isOver && "bg-brand/10")}>
      <span aria-hidden className="w-16 shrink-0 pt-1 text-xs text-muted-foreground md:hidden">{name}</span>
      <div className="min-w-0 flex-1 space-y-1.5">{children}</div>
    </div>
  )
}

function EventItem({ event: e, trip, onOpen }: { event: TripEvent; trip: string; onOpen: () => void }) {
  const travel = e.kind === "travel"
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `event:${e.id}`, data: { from: "calendar", item: e } satisfies DragData, disabled: travel })
  return (
    <button ref={setNodeRef} {...listeners} onClick={onOpen}
      className={cn(
        "block w-full touch-manipulation overflow-hidden rounded-md text-left text-sm select-none [-webkit-touch-callout:none]",
        travel ? "px-1.5 py-1 text-brand" : "cursor-grab border bg-background hover:border-foreground/30",
        isDragging && "opacity-40",
      )}>
      {e.image && <Picture trip={trip} id={e.image} className="h-20 w-full" />}
      <span className={cn("block", !travel && "px-2 py-1")}>
        {e.time && <span className={cn("block text-xs", !travel && "text-muted-foreground")}>{fmtTime(e.time)}</span>}
        <span className="block leading-snug break-words">{e.title}</span>
        {e.note && <span className="line-clamp-2 text-xs text-muted-foreground">{e.note}</span>}
      </span>
    </button>
  )
}
