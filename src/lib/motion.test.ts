// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useMotionPreference } from '@/hooks/use-motion-preference'
import { fromBounds, prefersReducedMotion, reduceQuery } from './motion'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('从目标中心反算原位置和占格比例，跳过相同或不可见的矩形', () => {
  const icon = new DOMRect(20, 40, 60, 60)
  const panel = new DOMRect(160, 120, 600, 300)
  expect(fromBounds(icon, panel)).toBe('translate(-410px, -200px) scale(0.1, 0.2)')
  expect(fromBounds(icon, icon)).toBeNull()
  expect(fromBounds(icon, new DOMRect())).toBeNull()
})

it('动态响应系统的减少动画偏好，并保留用户主动开启的设置', () => {
  const media = Object.assign(new EventTarget(), { matches: false })
  const matchMedia = vi.fn(() => media)
  vi.stubGlobal('matchMedia', matchMedia)
  const { result, rerender, unmount } = renderHook((quiet: boolean) => useMotionPreference(quiet), {
    initialProps: false,
  })
  expect(matchMedia).toHaveBeenCalledWith(reduceQuery)
  expect(result.current).toBe(false)
  const system = (matches: boolean) =>
    act(() => {
      media.matches = matches
      media.dispatchEvent(new Event('change'))
    })
  system(true)
  expect(result.current).toBe(true)
  expect(document.documentElement.dataset.reducedMotion).toBe('true')
  rerender(true)
  system(false)
  expect(prefersReducedMotion()).toBe(true)
  rerender(false)
  expect(prefersReducedMotion()).toBe(false)
  unmount()
  expect(document.documentElement.dataset.reducedMotion).toBeUndefined()
})
