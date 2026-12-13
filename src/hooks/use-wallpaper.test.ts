// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadWallpaperImage } from '@/lib/storage'
import { createWorkspace, type Settings } from '@/lib/workspace'
import { useWallpaper } from './use-wallpaper'

vi.mock('@/lib/storage', () => ({ loadWallpaperImage: vi.fn() }))
const decoding = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
const revoke = vi.fn()
const defaults = createWorkspace().settings
const upload = (imageId: string): Settings => ({ ...defaults, wallpaper: 'uploaded', imageId })

beforeEach(() => {
  vi.mocked(loadWallpaperImage).mockResolvedValue({ blob: new Blob(), brightness: 0.8 })
  let index = 0
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: () => `blob:${++index}`,
      revokeObjectURL: revoke,
    }),
  )
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      decode() {
        return new Promise<void>((resolve, reject) => decoding.set(this.src, { resolve, reject }))
      }
    },
  )
})
afterEach(() => {
  cleanup()
  decoding.clear()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function setup() {
  return renderHook(({ settings, quiet }) => useWallpaper(settings, 'light', quiet), {
    initialProps: { settings: defaults, quiet: false },
  })
}

it('图片解码前保留旧背景；模糊和遮罩改变时不重新加载或启动换图', async () => {
  const { result, rerender, unmount } = setup()
  const first = result.current.layers.current
  const settings = upload('A')
  await act(async () => rerender({ settings, quiet: false }))
  expect(result.current.layers.current).toBe(first)
  expect(result.current.imageUrl).toBeNull()
  await act(async () => decoding.get('blob:1')!.resolve())
  expect(result.current.layers.previous).toBe(first)
  expect(result.current.tone).toBe('light-wallpaper')
  act(result.current.finish)
  const stable = result.current.layers
  rerender({ settings: { ...settings, imageDim: 55, wallpaperBlur: 15 }, quiet: false })
  expect(result.current.tone).toBe('dark-wallpaper')
  expect(result.current.layers).toBe(stable)
  expect(loadWallpaperImage).toHaveBeenCalledOnce()
  await act(async () => rerender({ settings: upload('B'), quiet: false }))
  expect(revoke).not.toHaveBeenCalled()
  await act(async () => decoding.get('blob:2')!.resolve())
  expect(result.current.layers.previous?.picture?.id).toBe('A')
  expect(revoke).not.toHaveBeenCalled()
  act(result.current.finish)
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:1')
  unmount()
  expect(revoke).toHaveBeenLastCalledWith('blob:2')
})

it('连续换图丢弃过期解码和旧动画回调；减少动画立即回收退出层', async () => {
  const { result, rerender } = setup()
  await act(async () => rerender({ settings: upload('slow'), quiet: false }))
  await act(async () => rerender({ settings: upload('fast'), quiet: false }))
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:1')
  await act(async () => decoding.get('blob:2')!.resolve())
  const oldFinish = result.current.finish
  await act(async () => decoding.get('blob:1')!.resolve())
  expect(result.current.imageUrl).toBe('blob:2')
  rerender({ settings: defaults, quiet: false })
  act(oldFinish)
  expect(result.current.layers.previous?.picture?.id).toBe('fast')
  rerender({ settings: defaults, quiet: true })
  expect(result.current.layers.previous).toBeUndefined()
  expect(revoke.mock.calls).toEqual([['blob:1'], ['blob:2']])
  rerender({ settings: { ...defaults, wallpaper: 'sage' }, quiet: true })
  expect(result.current.layers.previous).toBeUndefined()
})

it('解码失败不覆盖当前壁纸，退出页面释放未完成图片', async () => {
  const { result, rerender, unmount } = setup()
  const old = result.current.layers.current
  await act(async () => rerender({ settings: upload('broken'), quiet: false }))
  await act(async () => decoding.get('blob:1')!.reject(new Error('解码失败')))
  expect(result.current.imageError).toBe('解码失败')
  expect(result.current.layers.current).toBe(old)
  await act(async () => rerender({ settings: upload('pending'), quiet: false }))
  expect(result.current.imageError).toBeNull()
  unmount()
  await act(async () => decoding.get('blob:2')!.resolve())
  expect(revoke.mock.calls).toEqual([['blob:1'], ['blob:2']])
})
