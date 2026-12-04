/**
 * Pointer-driven scrollbar visibility for sidebar columns: scrollbars stay
 * drawn while the pointer is inside the column's bounding box and linger
 * briefly after it leaves so crossing an edge or portalled menu does not blink
 * the thumb.
 */
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

/** How long the column's scrollbars stay drawn after the pointer leaves it. */
const SCROLLBAR_LINGER_MS = 2000

/**
 * Track whether the pointer is inside a sidebar region so its scrollbars stay
 * hidden at rest and appear on hover without shifting row layout.
 * @param target - ref to the element whose bounding box owns the scrollbars.
 * @returns the quiet-bar flag and pointer handlers for the tracked element.
 */
export function useQuietScrollbars(target: RefObject<HTMLElement | null>): {
  quiet: boolean
  onPointerEnter: () => void
  onPointerLeave: () => void
} {
  const [pointerInside, setPointerInside] = useState(false)
  const lingerTimer = useRef<number | undefined>(undefined)

  const armLinger = (): void => {
    if (lingerTimer.current !== undefined) return
    lingerTimer.current = window.setTimeout(() => {
      lingerTimer.current = undefined
      setPointerInside(false)
    }, SCROLLBAR_LINGER_MS)
  }

  const cancelLinger = (): void => {
    window.clearTimeout(lingerTimer.current)
    lingerTimer.current = undefined
  }

  // Leaving is decided by the box, not by DOM containment, because fixed
  // descendants such as the settings overlay do not fire pointerleave on the
  // column when the pointer moves onto them.
  useEffect(() => {
    if (!pointerInside) return
    const onMove = (event: PointerEvent): void => {
      const rect = target.current?.getBoundingClientRect()
      /* v8 ignore next -- the listener only exists while the target is mounted and revealed. */
      if (rect === undefined) return
      const inside = event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom
      if (inside) cancelLinger()
      else armLinger()
    }
    document.addEventListener('pointermove', onMove)
    return () => {
      document.removeEventListener('pointermove', onMove)
      cancelLinger()
    }
  }, [pointerInside, target])

  return {
    quiet: !pointerInside,
    onPointerEnter: () => {
      cancelLinger()
      setPointerInside(true)
    },
    onPointerLeave: armLinger,
  }
}
