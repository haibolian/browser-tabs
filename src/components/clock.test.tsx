// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Clock } from './clock'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('时钟保留日期和可选秒数，跨日时同步更新', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2024, 0, 1, 23, 59, 59))
  const { rerender } = render(<Clock showSeconds={false} />)
  expect(screen.getByLabelText('现在时间 23:59').textContent).toBe('23:59')
  expect(screen.getByText('1月1日')).toBeTruthy()
  rerender(<Clock showSeconds />)
  act(() => {
    vi.advanceTimersByTime(2000)
  })
  expect(screen.getByLabelText('现在时间 00:00').contains(screen.getByText('01'))).toBe(true)
  expect(screen.getByText('1月2日')).toBeTruthy()
  expect(screen.getByText('星期二')).toBeTruthy()
})

it('桌面时钟不渲染搜索控件，也不拦截斜杠键', () => {
  render(<Clock showSeconds={false} />)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(fireEvent.keyDown(document.body, { key: '/' })).toBe(true)
})
