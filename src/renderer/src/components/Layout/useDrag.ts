import { useCallback, useRef } from 'react'

/**
 * Drag hook for panel dividers, along one axis.
 * Returns an onMouseDown handler; on every move it calls onDelta(d),
 * where d is the cursor's offset along the axis since the previous event.
 */
export function useDrag(
  onDelta: (delta: number) => void,
  axis: 'x' | 'y' = 'x'
): (e: React.MouseEvent) => void {
  const coord = axis === 'x' ? 'clientX' : 'clientY'
  const bodyClass = axis === 'x' ? 'is-resizing' : 'is-resizing-rows'
  const onDeltaRef = useRef(onDelta)
  onDeltaRef.current = onDelta
  const last = useRef(0)

  const handleMove = useCallback((e: MouseEvent) => {
    const delta = e[coord] - last.current
    last.current = e[coord]
    onDeltaRef.current(delta)
  }, [coord])

  const handleUp = useCallback(() => {
    document.body.classList.remove(bodyClass)
    window.removeEventListener('mousemove', handleMove)
    window.removeEventListener('mouseup', handleUp)
  }, [handleMove, bodyClass])

  const startDrag = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      last.current = e[coord]
      document.body.classList.add(bodyClass)
      window.addEventListener('mousemove', handleMove)
      window.addEventListener('mouseup', handleUp)
    },
    [handleMove, handleUp, coord, bodyClass]
  )

  return startDrag
}
