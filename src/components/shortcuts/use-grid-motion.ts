import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { PlacedEntry } from '@/lib/desktop-layout'
import { duration, easeOut, fromBounds, settle, type Bounds } from '@/lib/motion'

type Tile = { node: HTMLElement; box: Bounds }
type Frame = {
  geometry: string
  page: number
  dragId: string | null
  entries: PlacedEntry[]
  tiles: Map<string, Tile>
}
type Playing = { animation: Animation; from?: Bounds }

// 网格与碰撞检测始终使用最终坐标，动画只改变画面。
export function moveTile(node: HTMLElement, from: Bounds, to: Bounds, time: number) {
  const transform = fromBounds(from, to)
  if (!transform) return
  return node.animate?.([{ transform }, { transform: 'none' }], { duration: time, easing: settle })
}

// 快速撤销或连续拖过多个格子时，从上一段动画的当前画面接续。
function visibleBox(to: Bounds, playing?: Playing) {
  const from = playing?.from
  const progress = playing?.animation.effect?.getComputedTiming().progress
  if (!from || progress == null) return to
  const lerp = (key: keyof Bounds) => from[key] + (to[key] - from[key]) * progress
  return { left: lerp('left'), top: lerp('top'), width: lerp('width'), height: lerp('height') }
}

function fadeRemoved(root: HTMLElement, source: HTMLElement) {
  // React 已卸载原节点。临时副本不参与交互、读屏或拖放。
  const copy = source.cloneNode(true) as HTMLElement
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.removeAttribute('data-grid-id')
  copy.classList.add('leaving-tile')
  copy.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'))
  root.append(copy)
  const animation = copy.animate(
    [
      { opacity: 1, transform: 'scale(1)' },
      { opacity: 0, transform: 'scale(.8)' },
    ],
    { duration: duration.hover, easing: 'ease-in' },
  )
  const remove = () => copy.remove()
  animation.finished.then(remove, remove)
  return animation
}

function samePlacement(a: PlacedEntry[], b: PlacedEntry[]) {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i]
      return (
        x.id === y.id &&
        x.column === y.column &&
        x.row === y.row &&
        x.columns === y.columns &&
        x.rows === y.rows
      )
    })
  )
}

function stopAll(playing: Map<string, Playing>) {
  playing.forEach(({ animation }) => animation.cancel())
  playing.clear()
}

export function useGridMotion({
  grid,
  geometry,
  page,
  rows,
  entries,
  position,
  dragId,
  quiet,
}: {
  grid: RefObject<HTMLDivElement | null>
  geometry: string
  page: number
  rows: number
  entries: PlacedEntry[]
  position: (entry: PlacedEntry) => Bounds
  dragId: string | null
  quiet: boolean
}) {
  const previous = useRef<Frame | null>(null)
  const running = useRef(new Map<string, Playing>())
  useLayoutEffect(() => {
    const animations = running.current
    const stop = () => stopAll(animations)
    window.addEventListener('resize', stop)
    return () => {
      window.removeEventListener('resize', stop)
      stop()
    }
  }, [])
  useLayoutEffect(() => {
    const root = grid.current
    if (!root?.animate) return
    const last = previous.current
    const animations = running.current
    if (quiet) {
      stopAll(animations)
      previous.current = null
      return
    }
    const reset = !last || last.geometry !== geometry || last.page !== page
    if (reset || (dragId && dragId !== last.dragId)) stopAll(animations)
    // 输入、时钟更新和同一槽位内的指针移动都无需重新查找节点。
    if (!reset && samePlacement(last.entries, entries)) {
      last.dragId = dragId
      return
    }
    const tiles = new Map<string, Tile>()
    const visible = new Map(
      entries
        .filter((entry) => Math.floor(entry.row / rows) === page)
        .map((entry) => [entry.id, entry]),
    )
    for (const node of root.querySelectorAll<HTMLElement>(':scope > [data-grid-id]')) {
      const entry = visible.get(node.dataset.gridId!)
      if (entry) tiles.set(entry.id, { node, box: position(entry) })
    }
    previous.current = { geometry, page, dragId, tiles, entries }
    if (reset) return

    function track(id: string, animation: Animation, from?: Bounds) {
      animations.get(id)?.animation.cancel()
      animations.set(id, { animation, from })
      const done = () => {
        if (animations.get(id)?.animation === animation) animations.delete(id)
      }
      animation.finished.then(done, done)
    }
    const sorting = dragId || last.dragId
    for (const [id, { node, box }] of tiles) {
      if (id === dragId || id === last.dragId) continue
      const prior = last.tiles.get(id)
      if (prior) {
        if (!fromBounds(prior.box, box)) continue
        const from = visibleBox(prior.box, animations.get(id))
        const animation = moveTile(node, from, box, sorting ? duration.hover : duration.grid)
        if (animation) track(id, animation, from)
        else animations.get(id)?.animation.cancel()
      } else if (
        !dragId &&
        !id.startsWith('widget:') &&
        !last.entries.some((entry) => entry.id === id)
      ) {
        track(
          id,
          node.animate(
            [
              { opacity: 0, transform: 'scale(.8)' },
              { opacity: 1, transform: 'none' },
            ],
            { duration: duration.normal, easing: easeOut },
          ),
        )
      }
    }
    if (!sorting) {
      for (const [id, { node }] of last.tiles) {
        if (!id.startsWith('widget:') && !entries.some((entry) => entry.id === id))
          track(id, fadeRemoved(root, node))
      }
    }
  })
}
