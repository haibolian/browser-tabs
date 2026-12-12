import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanupSiteIcons, getSiteIcon, subscribeSiteIcon } from './site-icon-cache'
import { createWorkspace, findShortcut } from './workspace'

const url = 'https://example.com/favicon.ico'
const fetchIcon = vi.fn<typeof fetch>()
const images = new Map<string, Response>()
const decode = vi.fn()
beforeEach(() => {
  vi.stubGlobal('caches', {
    has: async () => true,
    open: async () => ({
      keys: async () => [...images.keys()].map((key) => new Request(key)),
      match: async (key: string) => images.get(key)?.clone(),
      put: async (key: string, image: Response) => images.set(key, image),
      delete: async (key: string) => images.delete(key),
    }),
  })
  vi.stubGlobal('fetch', fetchIcon)
  vi.stubGlobal(
    'Image',
    class {
      decode = decode
    },
  )
  vi.stubGlobal('location', new URL('chrome-extension://test/index.html'))
  vi.stubGlobal('navigator', { onLine: false })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  images.clear()
})

it('首次离线不保存失败结果，再次联网后补存，刷新会更新已显示的图标', async () => {
  fetchIcon
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response('first'))
    .mockResolvedValueOnce(new Response('changed'))
  expect(await getSiteIcon(url)).toBe(url)
  expect(images.size).toBe(0)
  await getSiteIcon(url)
  const receive = vi.fn()
  const unsubscribe = subscribeSiteIcon(url, receive)
  await getSiteIcon(url, true)
  unsubscribe()
  expect(await receive.mock.calls[0][0].text()).toBe('changed')
  expect(await ((await getSiteIcon(url)) as Blob).text()).toBe('changed')
  expect(fetchIcon).toHaveBeenCalledTimes(3)
})

it('清理长期未使用的图片，保留分组内图标和撤销删除后重新引用的图片', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { items } = createWorkspace()
  const child = findShortcut(items, 'mdn')!
  const restored = findShortcut(items, 'github')!
  child.favicon = url
  const second = `${url}?2`,
    removed = `${url}?3`
  fetchIcon.mockImplementation(async () => new Response('icon'))
  await Promise.all([url, second, removed].map((site) => getSiteIcon(site)))
  await cleanupSiteIcons(items)
  await cleanupSiteIcons(items)
  await getSiteIcon(removed)
  expect(fetchIcon).toHaveBeenCalledTimes(3)
  restored.favicon = second
  vi.setSystemTime(Date.now() + 86_400_001)
  await cleanupSiteIcons(items)
  await getSiteIcon(url)
  await getSiteIcon(second)
  expect(fetchIcon).toHaveBeenCalledTimes(3)
  await getSiteIcon(removed)
  expect(fetchIcon).toHaveBeenCalledTimes(4)
})

it('相同网站图标只请求一次，后续离线打开直接使用已缓存图片', async () => {
  fetchIcon.mockResolvedValueOnce(
    new Response('icon', { headers: { 'content-type': 'image/png' } }),
  )
  await Promise.all([getSiteIcon(url), getSiteIcon(url)])
  const saved = await getSiteIcon(url)
  expect(await (saved as Blob).text()).toBe('icon')
  expect(fetchIcon).toHaveBeenCalledTimes(1)
  expect(fetchIcon).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }),
  )
  expect(await getSiteIcon('data:image/png;base64,YQ==')).toBe('data:image/png;base64,YQ==')
})

it('刷新遇到断网、HTTP 失败或无效图片时保留旧图；成功后更新缓存', async () => {
  fetchIcon
    .mockResolvedValueOnce(new Response('old'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response('html'))
    .mockResolvedValueOnce(new Response('new'))
  await getSiteIcon(url)
  decode.mockRejectedValueOnce(new Error('decode'))
  for (let i = 0; i < 3; i++)
    expect(await ((await getSiteIcon(url, true)) as Blob).text()).toBe('old')
  await getSiteIcon(url, true)
  expect(await ((await getSiteIcon(url)) as Blob).text()).toBe('new')
})

it('无跨域读取权限的图片仅在可解码后替换缓存，临时记录会回收', async () => {
  const opaque = {
    type: 'opaque',
    clone() {
      return this
    },
  } as Response
  fetchIcon.mockResolvedValue(opaque)
  const first = await getSiteIcon(url)
  expect(first).toContain('__blank_site_icon__/')
  expect(images.size).toBe(1)
  decode.mockRejectedValueOnce(new Error('invalid'))
  expect(await getSiteIcon(url, true)).toBe(String(first).split('?')[0])
  expect(images.size).toBe(1)
  expect(await getSiteIcon(url)).toBe(String(first).split('?')[0])
  expect(fetchIcon).toHaveBeenCalledTimes(2)
})
