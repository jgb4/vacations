import { Children, Fragment, useCallback, useEffect, useState } from "react"
import {
  closestCenter, DndContext, DragOverlay, MouseSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent,
} from "@dnd-kit/core"
import { PencilIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ItemDialog, type Draft } from "@/components/ItemDialog"
import { Login } from "@/components/Login"
import { coverUrl, getToken, justFor, type Activity, type TripEvent } from "@/lib/api"
import { EasyTouchSensor } from "@/lib/EasyTouchSensor"
import { fmtDay, fmtTime, SLOTS, slotOf, today, tripDays, type Slot, type Trip } from "@/lib/trips"
import { useTrip } from "@/lib/useTrip"
import { useWeather, type Weather } from "@/lib/useWeather"
import { cn } from "@/lib/utils"

const ACTIVITY_LIST = "activity-list"
type Removed = { title: string; undo: () => void }
type DragData = { from: "list"; item: Activity; index: number } | { from: "calendar"; item: TripEvent }

// On phones the activity list floats over the calendar: a drop on it is never a drop on the day behind it.
const collide: CollisionDetection = (args) => {
  let hits = pointerWithin(args)
  // With the week sheet up (phones), the calendar behind it isn't a target.
  if (args.droppableContainers.some((c) => c.data.current?.sheet))
    hits = hits.filter((h) => h.id === ACTIVITY_LIST || h.data?.droppableContainer.data.current?.sheet)
  if (!hits.some((h) => h.id === ACTIVITY_LIST)) {
    // Within a part of a day: land before the first item whose middle is below the pointer, else on the cell itself (last).
    const cell = hits[0]?.data?.droppableContainer.data.current
    const y = args.pointerCoordinates?.y
    if (!cell || cell.sheet || y === undefined) return hits
    const below = args.droppableContainers
      .filter((c) => c.data.current?.before && c.data.current.day === cell.day && c.data.current.slot === cell.slot)
      .map((c) => ({ id: c.id, rect: args.droppableRects.get(c.id) }))
      .filter(({ rect }) => rect && rect.top + rect.height / 2 > y)
      .sort((a, b) => a.rect!.top - b.rect!.top)[0]
    return below ? [{ id: below.id }] : hits.filter((h) => h.data?.droppableContainer.data.current === cell)
  }
  // Over the list, an activity lands on the nearest row (reorder); a calendar item lands on the list itself (remove).
  if ((args.active.data.current as DragData).from === "calendar") return hits.filter((h) => h.id === ACTIVITY_LIST)
  return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.data.current?.row) })
}

export function TripApp({ trip }: { trip: Trip }) {
  const [open, setOpen] = useState(() => !!getToken())
  const signOut = useCallback(() => setOpen(false), [])
  return open
    ? <Calendar trip={trip} onSignedOut={signOut} />
    : <Login cover={coverUrl(trip.id)} title={`${trip.name} ${trip.first.slice(0, 4)}`} onUnlock={() => setOpen(true)} />
}

function Calendar({ trip, onSignedOut }: { trip: Trip; onSignedOut: () => void }) {
  const { state, error, saveEvent, saveActivity, saveActivities, removeEvent, removeActivity } = useTrip(trip.id, onSignedOut)
  const weather = useWeather(trip)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dragging, setDragging] = useState<DragData | null>(null)
  const [phone, setPhone] = useState(false) // as of the last drag
  const [sheet, setSheet] = useState(false) // the week sheet, see WeekSheet
  const [removed, setRemoved] = useState<Removed | null>(null) // offered for Undo
  useEffect(() => {
    if (!removed) return
    const timer = setTimeout(() => setRemoved(null), 8000)
    return () => clearTimeout(timer)
  }, [removed])
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(EasyTouchSensor),
  )
  const days = tripDays(trip)
  const now = today(trip)

  function newEvent(a: Activity, day: string, slot: Slot): TripEvent {
    return { id: crypto.randomUUID(), kind: "activity", title: a.title, justDad: a.justDad, justMom: a.justMom, day, slot, time: null, note: "" }
  }
  function schedule(a: Activity) {
    const day = now < trip.first || now > trip.last ? trip.first : now
    setDraft({ isNew: true, on: "calendar", item: newEvent(a, day, "afternoon") })
  }
  function takeOff(e: TripEvent) {
    const slot = state?.events.filter((x) => x.day === e.day && x.slot === e.slot) ?? []
    const next = slot[slot.findIndex((x) => x.id === e.id) + 1]?.id ?? null
    setRemoved({ title: e.title, undo: () => void saveEvent(e, next) })
    void removeEvent(e.id)
  }
  function deleteActivity(a: Activity) {
    const before = state?.activities ?? []
    // A re-added activity goes last, so Undo also puts the old order back.
    setRemoved({ title: a.title, undo: () => void saveActivity(a).then(() => saveActivities(before)) })
    void removeActivity(a.id)
  }
  function drop({ active, over, delta }: DragEndEvent) {
    setDragging(null)
    // The week sheet opens under the finger, so letting go without moving must not count as a drop.
    if (phone && Math.hypot(delta.x, delta.y) < 12) return
    const to = over?.data.current as { day: string; slot: Slot; before?: string; sheet?: boolean } | undefined
    const d = active.data.current as DragData
    if (over?.id === ACTIVITY_LIST && d.from === "calendar") return takeOff(d.item)
    const row = over?.data.current?.row as string | undefined
    if (row && state) {
      const list = state.activities.filter((a) => a.id !== d.item.id)
      const at = state.activities.findIndex((a) => a.id === row)
      if (d.from !== "list" || row === d.item.id || at < 0) return
      list.splice(at, 0, d.item)
      return void saveActivities(list)
    }
    if (!to?.day) return
    const before = to.sheet ? undefined : (to.before ?? null)
    if (d.from === "list") return void saveEvent(newEvent(d.item, to.day, to.slot), before)
    if (d.item.day === to.day && d.item.slot === to.slot) {
      const ids = state!.events.filter((e) => e.day === to.day && e.slot === to.slot).map((e) => e.id)
      const next = ids[ids.indexOf(d.item.id) + 1] ?? null
      if (to.sheet || before === d.item.id || before === next) return // already there
      return void saveEvent(d.item, before)
    }
    // Keep the time only if it still fits the new part of the day.
    const time = d.item.time && slotOf(d.item.time) === to.slot ? d.item.time : null
    void saveEvent({ ...d.item, day: to.day, slot: to.slot, time }, before)
  }

  const range = `${fmtDay(trip.first, { month: "short", day: "numeric" })} – ${fmtDay(trip.last, { month: "short", day: "numeric", year: "numeric" })}`
  return (
    <DndContext sensors={sensors} collisionDetection={collide}
      // On phones the whole week is on screen during a drag, so only the activity strip may scroll.
      autoScroll={phone ? { canScroll: (el) => el !== document.scrollingElement } : true}
      onDragStart={(e) => {
        const d = e.active.data.current as DragData
        const onPhone = !matchMedia("(min-width: 48rem)").matches
        setPhone(onPhone)
        setSheet(onPhone && d.from === "list")
        setDragging(d)
      }}
      // Moving a calendar item inside its own part of the day reorders it in place; the week sheet opens once it leaves.
      onDragOver={({ active, over }) => {
        const d = active.data.current as DragData
        const at = over?.data.current
        if (phone && d.from === "calendar" && (at?.day !== d.item.day || at?.slot !== d.item.slot)) setSheet(true)
      }} onDragEnd={drop} onDragCancel={() => setDragging(null)}>
      <main className="mx-auto max-w-[1440px] px-4 pt-5 pb-44 md:px-6 md:pb-8">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-lg font-semibold tracking-tight">{trip.name}</h1>
          <p className="text-sm text-muted-foreground">{range}</p>
        </header>
        <p role="alert" className={cn("mt-2 text-sm text-destructive", !error && "hidden")}>{error}</p>

        {!state ? !error && <p className="mt-8 text-sm text-muted-foreground">Loading…</p> : (
          <div className="mt-4 md:grid md:grid-cols-[232px_minmax(0,1fr)] md:gap-6">
            <ActivityList activities={state.activities} onPick={schedule}
              removing={dragging?.from === "calendar"} removed={removed}
              onUndo={() => { removed?.undo(); setRemoved(null) }}
              onDelete={deleteActivity}
              sheet={dragging && sheet && <WeekSheet days={days} now={now} events={state.events} />}
              onEdit={(item) => setDraft({ isNew: false, on: "list", item })}
              onNew={() => setDraft({ isNew: true, on: "list", item: { id: crypto.randomUUID(), title: "", justDad: false, justMom: false } })} />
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
                  {weather[day] && <WeatherLine weather={weather[day]} />}
                  </div>
                  {SLOTS.map((s) => (
                    <Cell key={s.id} day={day} slot={s.id} name={s.name}>
                      {state.events.filter((e) => e.day === day && e.slot === s.id).map((e) => (
                        <EventItem key={e.id} event={e} onRemove={() => takeOff(e)} onOpen={() => setDraft({ isNew: false, on: "calendar", item: e })} />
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
          <div className="w-fit max-w-48 -translate-y-7 cursor-grabbing truncate rounded-md border border-brand bg-background px-2 py-1 text-sm md:translate-y-0">{dragging.item.title}</div>
        )}
      </DragOverlay>
      {draft && (
        <ItemDialog key={draft.item.id} days={days} draft={draft} onClose={() => setDraft(null)}
          onSave={(d) => { setDraft(null); void (d.on === "calendar" ? saveEvent(d.item) : saveActivity(d.item)) }}
          onRemove={(d) => { setDraft(null); if (d.on === "calendar") takeOff(d.item); else deleteActivity(d.item) }} />
      )}
    </DndContext>
  )
}

// A sidebar on wide screens; a swipeable strip along the bottom on phones.
function ActivityList({ activities, removing, removed, sheet, onUndo, onPick, onEdit, onDelete, onNew }: {
  activities: Activity[]; removing: boolean; removed: Removed | null; sheet: React.ReactNode; onUndo: () => void; onPick: (a: Activity) => void; onEdit: (a: Activity) => void; onDelete: (a: Activity) => void; onNew: () => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: ACTIVITY_LIST })
  return (
    <section ref={setNodeRef} aria-label="Activities"
      className="fixed inset-x-0 bottom-0 z-10 border-t bg-background pb-[env(safe-area-inset-bottom)] md:sticky md:top-5 md:max-h-[calc(100svh-2.5rem)] md:self-start md:overflow-y-auto md:border-0 md:pb-0">
      {sheet}
      <div className="flex items-center justify-between px-4 pt-2 md:px-0 md:pt-0">
        <h2 className="text-sm font-medium">Activities</h2>
        <Button variant="outline" size="sm" onClick={onNew}>New</Button>
      </div>
      <p className="px-4 text-xs text-muted-foreground md:mt-1 md:px-0">
        {removing ? <span className={cn("font-medium", isOver && "text-destructive")}>Drop here to remove</span> : removed ? (
          <span role="status">
            Removed {removed.title}. <button onClick={onUndo} className="font-medium text-foreground underline underline-offset-2">Undo</button>
          </span>
        ) : (
          <>
            <span className="md:hidden">Pull up onto a day, or tap to add.</span>
            <span className="hidden md:inline">Drag onto a day, or click to add.</span>
          </>
        )}
      </p>
      <ul className="flex gap-2 overflow-x-auto px-4 py-3 md:mt-2 md:block md:divide-y md:overflow-visible md:border-y md:p-0">
        {activities.map((a, i) => <ActivityRow key={a.id} index={i} activity={a} onPick={() => onPick(a)} onEdit={() => onEdit(a)} onDelete={() => onDelete(a)} />)}
      </ul>
    </section>
  )
}

// Phones only, while dragging: the whole week on one screen, so every spot is in reach without scrolling.
function WeekSheet({ days, now, events }: { days: string[]; now: string; events: TripEvent[] }) {
  return (
    <div className="absolute inset-x-0 bottom-full grid h-[calc(100dvh-100%)] grid-cols-[3rem_repeat(3,minmax(0,1fr))] grid-rows-[auto_repeat(7,minmax(0,1fr))] border-b bg-background px-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:hidden">
      <span />
      {SLOTS.map((s) => <span key={s.id} className="pb-1.5 text-center text-xs text-muted-foreground">{s.name}</span>)}
      {days.map((day) => (
        <Fragment key={day}>
          <span className={cn("border-t pt-1.5 text-xs font-medium", day === now && "text-brand")}>
            {fmtDay(day, { weekday: "short" })}<br />{fmtDay(day, { day: "numeric" })}
          </span>
          {SLOTS.map((s) => (
            <SheetCell key={s.id} day={day} slot={s.id} titles={events.filter((e) => e.day === day && e.slot === s.id).map((e) => e.title)} />
          ))}
        </Fragment>
      ))}
    </div>
  )
}

function SheetCell({ day, slot, titles }: { day: string; slot: Slot; titles: string[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: `sheet:${day}:${slot}`, data: { day, slot, sheet: true } })
  return (
    <div ref={setNodeRef} data-sheet={`${day}:${slot}`}
      className={cn("overflow-hidden border-t border-l p-1.5 text-xs leading-tight text-muted-foreground", isOver && "bg-brand/20 text-foreground ring-2 ring-brand ring-inset")}>
      {titles.map((t, i) => <span key={i} className="block truncate">{t}</span>)}
    </div>
  )
}

function ActivityRow({ activity: a, index, onPick, onEdit, onDelete }: { activity: Activity; index: number; onPick: () => void; onEdit: () => void; onDelete: () => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `list:${a.id}`, data: { from: "list", item: a, index } satisfies DragData })
  const just = justFor(a)
  // A line shows where the dragged activity will land: before this row when moving up, after it when moving down.
  const { setNodeRef: setRowRef, isOver, active } = useDroppable({ id: `row:${a.id}`, data: { row: a.id } })
  const from = active?.data.current?.index as number | undefined
  const setRef = useCallback((el: HTMLElement | null) => { setNodeRef(el); setRowRef(el) }, [setNodeRef, setRowRef])
  const line = !isOver || from === undefined || from === index ? null : from > index ? "before" : "after"
  return (
    <li ref={setRef} {...listeners} className={cn("relative flex shrink-0 cursor-grab touch-pan-x items-center rounded-md border select-none [-webkit-touch-callout:none] md:touch-pan-y md:rounded-none md:border-0", isDragging && "opacity-40")}>
      {line && (
        <span aria-hidden className={cn("absolute inset-y-0 w-0.5 bg-brand md:inset-x-0 md:inset-y-auto md:h-0.5 md:w-auto",
          line === "before" ? "-left-1.5 md:-top-px" : "-right-1.5 md:-bottom-px")} />
      )}
      <button onClick={onPick}
        className="flex min-w-0 flex-1 cursor-grab items-center gap-2 py-3 pr-1 pl-3 text-left text-sm hover:text-brand md:py-1.5 md:pr-0 md:pl-0">
        <span className="truncate">{a.title}</span>
        {just && <span title={just.label} className={cn("shrink-0 rounded-sm border px-1 text-xs text-muted-foreground", just.highlight)}>{just.tag}</span>}
      </button>
      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${a.title}`} className="text-muted-foreground" onClick={onEdit}>
        <PencilIcon className="size-3" />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${a.title}`} title="Delete" className="text-muted-foreground hover:text-destructive" onClick={onDelete}>
        <XIcon className="size-3.5" />
      </Button>
    </li>
  )
}

function WeatherLine({ weather: { high, low, text, icon: Icon } }: { weather: Weather }) {
  return (
    <p title={text} className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums md:mt-0.5">
      <Icon aria-hidden className="size-4 shrink-0 text-foreground/80" />
      {high}° / {low}°
      <span className="md:sr-only">{text}</span>
    </p>
  )
}

function Cell({ day, slot, name, children }: { day: string; slot: Slot; name: string; children: React.ReactNode }) {
  const { setNodeRef, isOver, over } = useDroppable({ id: `${day}:${slot}`, data: { day, slot } })
  const at = over?.data.current
  const hot = at?.day === day && at.slot === slot
  return (
    <div ref={setNodeRef} role="group" aria-label={name} data-cell={`${day}:${slot}`}
      className={cn("flex min-h-12 gap-3 border-t py-2 md:min-h-0 md:block md:px-1.5", hot && "bg-brand/10")}>
      <span aria-hidden className="w-16 shrink-0 pt-1 text-xs text-muted-foreground md:hidden">{name}</span>
      <div className="min-w-0 flex-1 space-y-1.5">
        {children}
        {isOver && Children.count(children) > 0 && <div aria-hidden className="-mb-0.5 h-0.5 bg-brand" />}
      </div>
    </div>
  )
}

function EventItem({ event: e, onOpen, onRemove }: { event: TripEvent; onOpen: () => void; onRemove: () => void }) {
  const travel = e.kind === "travel"
  const just = justFor(e)
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `event:${e.id}`, data: { from: "calendar", item: e } satisfies DragData, disabled: travel })
  const { setNodeRef: setSpotRef, isOver } = useDroppable({ id: `before:${e.id}`, data: { day: e.day, slot: e.slot, before: e.id } })
  return (
    <div ref={setSpotRef} className="group relative">
      {isOver && !isDragging && <div aria-hidden className="absolute inset-x-0 -top-1 h-0.5 bg-brand" />}
    <button ref={setNodeRef} {...listeners} onClick={onOpen}
      className={cn(
        "block w-full touch-pan-y overflow-hidden rounded-md text-left text-sm select-none [-webkit-touch-callout:none]",
        travel ? "px-1.5 py-1 text-brand" : cn("cursor-grab border", just ? just.highlight : "bg-background hover:border-foreground/30"),
        isDragging && "opacity-40",
      )}>
      <span className={cn("block", !travel && "py-1 pr-6 pl-2")}>
        {e.time && <span className={cn("block text-xs", !travel && "text-muted-foreground")}>{fmtTime(e.time)}</span>}
        <span className="block leading-snug break-words">{e.title}</span>
        {just && !travel && <span className="-mr-5 block text-xs whitespace-nowrap text-muted-foreground">{just.label}</span>}
        {e.note && <span className="line-clamp-2 text-xs text-muted-foreground">{e.note}</span>}
      </span>
    </button>
      {!travel && (
        <Button variant="ghost" size="icon-xs" aria-label={`Remove ${e.title}`} onClick={onRemove}
          className={cn("absolute top-0.5 right-0.5 text-muted-foreground md:pointer-fine:opacity-0 md:pointer-fine:group-hover:opacity-100 md:pointer-fine:focus-visible:opacity-100", isDragging && "hidden")}>
          <XIcon />
        </Button>
      )}
    </div>
  )
}
