import type { Activators, SensorInstance, SensorProps } from "@dnd-kit/core"

const HOLD_MS = 180
const HOLD_SLOP = 10 // how far a finger may wander during the hold
const PULL = 8

// Touch dragging that starts at once when you pull an item across the direction its surroundings
// scroll, or after a short hold in any direction. The item's CSS touch-action says which way that is:
// pan-x (the sideways strip) starts on an up/down pull, pan-y (the page) on a sideways one. Swiping
// along the scroll direction goes to the browser, which then cancels the touch here.
export class EasyTouchSensor implements SensorInstance {
  autoScrollEnabled = true
  static activators: Activators<object> = [
    { eventName: "onTouchStart", handler: ({ nativeEvent }) => (nativeEvent as unknown as TouchEvent).touches.length === 1 },
  ]
  // iOS Safari only lets a later touchmove be prevented if one non-passive listener was there from the start.
  static setup() {
    const noop = () => {}
    window.addEventListener("touchmove", noop, { passive: false })
    return () => window.removeEventListener("touchmove", noop)
  }

  private props: SensorProps<object>
  private target: EventTarget
  private start: { x: number; y: number }
  private pull: string
  private dragging = false
  private timer: ReturnType<typeof setTimeout>

  constructor(props: SensorProps<object>) {
    this.props = props
    const event = props.event as TouchEvent
    this.target = event.target!
    this.start = this.point(event)
    const node = props.activeNode.node.current
    this.pull = node ? getComputedStyle(node).touchAction : ""
    // Touch events always go to the element first touched, wherever the finger is now.
    this.target.addEventListener("touchmove", this.move, { passive: false })
    this.target.addEventListener("touchend", this.end, { passive: false })
    this.target.addEventListener("touchcancel", this.cancel)
    window.addEventListener("contextmenu", this.noMenu)
    this.timer = setTimeout(this.begin, HOLD_MS)
  }

  private point(e: Event) {
    const t = (e as TouchEvent).touches[0] ?? (e as TouchEvent).changedTouches[0]
    return { x: t.clientX, y: t.clientY }
  }
  private begin = () => {
    clearTimeout(this.timer)
    this.dragging = true
    this.props.onStart(this.start)
  }
  private move = (e: Event) => {
    const at = this.point(e)
    if (!this.dragging) {
      const dx = Math.abs(at.x - this.start.x)
      const dy = Math.abs(at.y - this.start.y)
      const [across, along] = this.pull === "pan-x" ? [dy, dx] : [dx, dy]
      if (this.pull.startsWith("pan-") && across >= PULL && across > along) this.begin()
      else if (Math.max(dx, dy) > HOLD_SLOP) return this.cancel()
      else return
    }
    if (e.cancelable) e.preventDefault()
    this.props.onMove(at)
  }
  private end = (e: Event) => {
    if (!this.dragging) return this.cancel()
    if (e.cancelable) e.preventDefault() // no tap after a drag
    this.detach()
    this.props.onEnd()
  }
  private cancel = () => {
    this.detach()
    if (!this.dragging) this.props.onAbort(this.props.active)
    this.props.onCancel()
  }
  private noMenu = (e: Event) => e.preventDefault()
  private detach() {
    clearTimeout(this.timer)
    this.target.removeEventListener("touchmove", this.move)
    this.target.removeEventListener("touchend", this.end)
    this.target.removeEventListener("touchcancel", this.cancel)
    window.removeEventListener("contextmenu", this.noMenu)
  }
}
