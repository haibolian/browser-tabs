// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getSiteIcon, subscribeSiteIcon } from '@/lib/site-icon-cache'
import { SiteIcon, type SiteIconData } from './site-icon'

vi.mock('@/lib/site-icon-cache', () => ({ getSiteIcon: vi.fn(), subscribeSiteIcon: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const url = 'https://example.com/favicon.ico'
const site: SiteIconData = { icon: 'globe', color: '#005566', iconSource: 'site', favicon: url }

it('断网时首次加载失败，恢复联网后自动补存并显示，后续刷新替换旧图并释放本地地址', async () => {
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi
        .fn()
        .mockReturnValueOnce('blob:first')
        .mockReturnValueOnce('blob:updated')
      static revokeObjectURL = revoke
    },
  )
  vi.mocked(getSiteIcon)
    .mockResolvedValueOnce(url)
    .mockResolvedValueOnce(new Blob(['icon']))
  const status = vi.fn()
  const view = render(<SiteIcon site={site} onImageStatus={status} />)
  const image = () => view.container.querySelector('img')
  await waitFor(() => expect(image()?.src).toBe(url))
  fireEvent.error(image()!)
  expect(screen.getByLabelText('图标加载失败')).toBeTruthy()
  expect(status).toHaveBeenCalledWith(url, false)
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(image()?.src).toBe('blob:first'))
  fireEvent.load(image()!)
  expect(status).toHaveBeenLastCalledWith(url, true)
  act(() =>
    vi
      .mocked(subscribeSiteIcon)
      .mock.calls.at(-1)![1](new Blob(['updated'])),
  )
  expect(image()?.src).toBe('blob:updated')
  expect(revoke).toHaveBeenCalledWith('blob:first')
  view.unmount()
  expect(revoke).toHaveBeenLastCalledWith('blob:updated')
  expect(getSiteIcon).toHaveBeenCalledTimes(2)
})

it('内嵌图标离线直接显示，无需访问缓存或网站', () => {
  const data = 'data:image/png;base64,YQ=='
  const view = render(<SiteIcon site={{ ...site, iconSource: 'upload', uploadedIcon: data }} />)
  expect(view.container.querySelector('img')?.src).toBe(data)
  expect(getSiteIcon).not.toHaveBeenCalled()
})
