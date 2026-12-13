// @vitest-environment jsdom
import { useRef } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PlacedEntry } from '@/lib/desktop-layout'
import { duration } from '@/lib/motion'
import { useGridMotion } from './use-grid-motion'

const animate = vi.fn(function (
  this: HTMLElement,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
) {
  let finish!: () => void, cancel!: () => void
  const finished = new Promise<void>((resolve, reject) => {
    finish = resolve
    cancel = reject
  })
  return {
    node: this,
    frames,
    options,
    finish,
    finished,
    cancel: vi.fn(cancel),
    effect: { getComputedTiming: () => ({ progress: 0.5 }) },
  }
})
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  animate.mockClear()
})

function tile(id: string, column: number, columns = 1) {
  return { id, column, columns, row: 0, rows: 1 }
}
function Grid({
  entries,
  geometry = '4x2',
  page = 0,
  dragId = null,
  quiet = false,
}: {
  entries: PlacedEntry[]
  geometry?: string
  page?: number
  dragId?: string | null
  quiet?: boolean
}) {
  const grid = useRef<HTMLDivElement>(null)
  useGridMotion({
    grid,
    geometry,
    page,
    rows: 2,
    entries,
    dragId,
    quiet,
    position: (entry) => ({
      left: entry.column * 90,
      top: 0,
      width: entry.columns * 90 - 30,
      height: 60,
    }),
  })
  return (
    <div ref={grid}>
      {entries.map((entry) => (
        <div key={entry.id} data-grid-id={entry.id}>
          <a id={entry.id}>{entry.id}</a>
        </div>
      ))}
    </div>
  )
}

it('首屏、连续缩放、翻页和减少动画均不插值，缩放中断在途动画', () => {
  const { rerender } = render(<Grid entries={[tile('A', 0)]} />)
  for (let i = 1; i <= 10; i++) rerender(<Grid entries={[tile('A', i)]} geometry={`${i}x3`} />)
  rerender(<Grid entries={[tile('B', 0)]} page={1} />)
  rerender(<Grid entries={[tile('A', 0)]} />)
  rerender(<Grid entries={[tile('A', 1)]} quiet />)
  rerender(<Grid entries={[tile('A', 1)]} />)
  expect(animate).not.toHaveBeenCalled()
  rerender(<Grid entries={[tile('A', 2)]} />)
  expect(animate).toHaveBeenCalledOnce()
  fireEvent.resize(window)
  expect(animate.mock.results[0].value.cancel).toHaveBeenCalledOnce()
})

it('主动改变占格后立即撤销时，从当前插值接续，而非跳到上一次终点', () => {
  const { rerender } = render(<Grid entries={[tile('A', 0)]} />)
  rerender(<Grid entries={[tile('A', 1, 2)]} />)
  rerender(<Grid entries={[tile('A', 1, 2)]} />)
  expect(animate).toHaveBeenCalledOnce()
  expect(animate.mock.calls[0][0][0].transform).toBe('translate(-135px, 0px) scale(0.4, 1)')
  rerender(<Grid entries={[tile('A', 0)]} />)
  expect(animate.mock.results[0].value.cancel).toHaveBeenCalledOnce()
  expect(animate.mock.calls[1][0][0].transform).toBe('translate(67.5px, 0px) scale(1.75, 1)')
})

it('拖动时只让其他图标补位，松手不打断让位，也不重复动画', () => {
  const { rerender } = render(<Grid entries={[tile('A', 0), tile('B', 1)]} />)
  const moved = [tile('A', 1), tile('B', 0)]
  rerender(<Grid entries={moved} dragId="A" />)
  rerender(<Grid entries={moved} />)
  expect(animate).toHaveBeenCalledOnce()
  const animation = animate.mock.results[0].value
  expect(animation.node.dataset.gridId).toBe('B')
  expect(animation.options.duration).toBe(duration.hover)
  expect(animation.cancel).not.toHaveBeenCalled()
})

it('删除的临时副本不可交互，撤销或播放完成均会释放', async () => {
  const { rerender, container } = render(<Grid entries={[tile('A', 0)]} />)
  rerender(<Grid entries={[]} />)
  const copy = container.querySelector<HTMLElement>('.leaving-tile')!
  expect(copy.inert).toBe(true)
  expect(copy.getAttribute('aria-hidden')).toBe('true')
  expect(copy.querySelector('[id]')).toBeNull()
  expect(container.querySelector('[data-grid-id]')).toBeNull()
  rerender(<Grid entries={[tile('A', 0)]} />)
  await Promise.resolve()
  expect(copy.isConnected).toBe(false)
  expect(animate.mock.calls[1][0][0].opacity).toBe(0)
  rerender(<Grid entries={[]} />)
  animate.mock.results[2].value.finish()
  await Promise.resolve()
  expect(container.querySelector('.leaving-tile')).toBeNull()
})
