import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { duration, easeOut } from '@/lib/motion'

const editing =
  'input, textarea, select, [contenteditable], [role="textbox"], [role="slider"], [role="listbox"], [role="menu"]'

export function useGridPaging({
  grid,
  quiet,
  layoutKey,
  page,
  pageCount,
  folder,
  dragging,
  turnPage,
}: {
  grid: RefObject<HTMLDivElement | null>
  quiet: boolean
  layoutKey: string
  page: number
  pageCount: number
  folder: boolean
  dragging: boolean
  turnPage: (page: number) => void
}) {
  const wheel = useRef({ last: -Infinity, distance: 0, consumed: false })
  const previous = useRef({ page, layoutKey })
  useLayoutEffect(() => {
    const delta = layoutKey === previous.current.layoutKey ? page - previous.current.page : 0
    previous.current = { page, layoutKey }
    if (!delta || dragging || quiet) return
    const animation = grid.current?.animate?.(
      [
        { opacity: 0.5, transform: `translateX(${Math.sign(delta) * 24}px)` },
        { opacity: 1, transform: 'none' },
      ],
      { duration: duration.hover, easing: easeOut },
    )
    if (!animation) return
    const cancel = () => animation.cancel()
    window.addEventListener('resize', cancel, { once: true })
    return () => {
      window.removeEventListener('resize', cancel)
      cancel()
    }
  }, [page, dragging, grid, layoutKey, quiet])

  useEffect(() => {
    if (pageCount <= 1) return
    function available(event: KeyboardEvent | WheelEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return false
      if (event.target instanceof Element && event.target.closest(editing)) return false
      if (document.querySelector('[role="menu"], [role="listbox"], dialog[open], .icon-editor'))
        return false
      const dialogs = document.querySelectorAll('[role="dialog"]')
      return folder ? dialogs.length === 1 && dialogs[0].contains(grid.current) : !dialogs.length
    }
    function keyDown(event: KeyboardEvent) {
      if ((event.code !== 'PageDown' && event.code !== 'PageUp') || !available(event)) return
      event.preventDefault()
      turnPage(page + (event.code === 'PageDown' ? 1 : -1))
    }
    function scroll(event: WheelEvent) {
      if (dragging || !available(event) || !(event.target instanceof Element)) return
      if (
        event.target.closest('.desktop-widget, .task-scroll, [data-sonner-toaster], [role="alert"]')
      )
        return
      if (folder && !event.target.closest('.folder-panel')) return
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      if (!horizontal && event.target.closest('.site-tile, button, a')) return
      const main = grid.current?.closest('main')
      if (
        !horizontal &&
        main &&
        (event.deltaY < 0
          ? main.scrollTop > 1
          : main.scrollTop + main.clientHeight < main.scrollHeight - 1)
      )
        return
      const amount =
        (horizontal ? event.deltaX : event.deltaY) *
        (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 600 : 1)
      if (!amount) return
      event.preventDefault()
      // 同一次触控板滑动的惯性事件只翻一页。
      const gesture = wheel.current
      const now = performance.now()
      if (now - gesture.last > 150 || Math.sign(amount) !== Math.sign(gesture.distance)) {
        gesture.distance = 0
        gesture.consumed = false
      }
      gesture.last = now
      gesture.distance += amount
      if (gesture.consumed || Math.abs(gesture.distance) < 40) return
      gesture.consumed = true
      turnPage(page + Math.sign(amount))
    }
    window.addEventListener('keydown', keyDown)
    window.addEventListener('wheel', scroll, { passive: false })
    return () => {
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('wheel', scroll)
    }
  }, [grid, folder, dragging, page, pageCount, turnPage])
}
