import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { JUST, type Activity, type TripEvent } from "@/lib/api"
import { fmtDay, SLOTS, slotOf, type Slot } from "@/lib/trips"

// What the dialog edits: an activity in the list, or (with `day`) something on the calendar.
export type Draft = { isNew: boolean } & ({ on: "list"; item: Activity } | { on: "calendar"; item: TripEvent })

export function ItemDialog({ days, draft, onSave, onRemove, onClose }: {
  days: string[]
  draft: Draft
  onSave: (d: Draft) => void
  onRemove: (d: Draft) => void
  onClose: () => void
}) {
  const [item, setItem] = useState(draft.item)
  const event = draft.on === "calendar" ? (item as TripEvent) : null
  const set = (patch: Partial<TripEvent>) => setItem((i) => ({ ...i, ...patch }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!item.title.trim()) return
    onSave({ ...draft, item: { ...item, title: item.title.trim() } } as Draft)
  }

  const title = event ? (draft.isNew ? "Add to calendar" : "Edit") : draft.isNew ? "New activity" : "Edit activity"
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      {/* Only a blank name takes focus, so phones don't open the keyboard over the form. */}
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto"
        onOpenAutoFocus={(e) => { if (draft.item.title) e.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={event ? "sr-only" : undefined}>
            {event ? "Choose the day and time." : "Goes in the shared list for anyone to put on the calendar."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="title">Name</Label>
            <Input id="title" value={item.title} maxLength={80} required onChange={(e) => set({ title: e.target.value })} />
          </div>

          {event && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="day">Day</Label>
                  <NativeSelect id="day" className="w-full" value={event.day} onChange={(e) => set({ day: e.target.value })}>
                    {days.map((d) => (
                      <NativeSelectOption key={d} value={d}>{fmtDay(d, { weekday: "short", month: "short", day: "numeric" })}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="slot">Part of day</Label>
                  <NativeSelect id="slot" className="w-full" value={event.slot}
                    onChange={(e) => {
                      const slot = e.target.value as Slot
                      set({ slot, time: event.time && slotOf(event.time) === slot ? event.time : null })
                    }}>
                    {SLOTS.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="time">Time <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="time" type="time" value={event.time || ""}
                  onChange={(e) => set(e.target.value ? { time: e.target.value, slot: slotOf(e.target.value) } : { time: null })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="note">Note <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Textarea id="note" rows={2} maxLength={500} value={event.note} onChange={(e) => set({ note: e.target.value })} />
              </div>
            </>
          )}

          {event?.kind !== "travel" && (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {JUST.map((j) => (
                <Label key={j.key} className="font-normal">
                  <Checkbox checked={item[j.key]} onCheckedChange={(c) => set({ justDad: false, justMom: false, [j.key]: c === true })} />
                  {j.label}
                </Label>
              ))}
            </div>
          )}

          <DialogFooter className="mt-0">
            {!draft.isNew && (
              <Button type="button" variant="destructive" className="sm:mr-auto" onClick={() => onRemove(draft)}>
                {event ? "Remove" : "Delete activity"}
              </Button>
            )}
            <Button type="submit" disabled={!item.title.trim()}>
              {draft.isNew ? (event ? "Add" : "Add activity") : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
