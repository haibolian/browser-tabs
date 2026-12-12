/// <reference types="vite/client" />
import { iconCacheName, iconKey, iconPath } from './icon-cache-keys'
import type { DesktopItem } from './workspace'

type IconSource = Blob | string
const inflight = new Map<string, Promise<IconSource>>()
const updates = new EventTarget()
const maxIconBytes = 4 * 1024 * 1024
let workerReady: Promise<void> | undefined

async function activateWorker() {
  if (location.protocol === 'chrome-extension:') return
  await navigator.serviceWorker.register(
    import.meta.env.DEV ? './icon-worker.ts' : './background.js',
    { type: 'module' },
  )
  await navigator.serviceWorker.ready
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
    )
  }
}

async function imagePath(id: string) {
  await (workerReady ??= activateWorker().catch((error) => {
    workerReady = undefined
    throw error
  }))
  return new URL(`${iconPath}${id}`, location.href).href
}

async function cacheId(url: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
}

// 两次相隔至少一天的检查都没有引用才清理，给编辑预览和删除撤销留出时间。
export async function cleanupSiteIcons(items: DesktopItem[]) {
  if (!globalThis.caches || !(await caches.has(iconCacheName))) return
  const cache = await caches.open(iconCacheName)
  const marker = iconKey('cleanup')
  const last: { checked: number; unused: string[] } | undefined = await (
    await cache.match(marker)
  )?.json()
  if (last && Date.now() - last.checked < 86_400_000) return
  const unused = new Set((await cache.keys()).map(({ url }) => url))
  unused.delete(marker)
  const sites = items.flatMap((item) => (item.kind === 'folder' ? item.items : [item]))
  const urls = new Set(
    sites
      .map((site) => site.favicon)
      .filter((url): url is string => !!url && /^https?:\/\//i.test(url)),
  )
  await Promise.all([...urls].map(async (url) => unused.delete(iconKey(await cacheId(url)))))
  for (const key of last?.unused ?? []) {
    if (unused.delete(key)) await cache.delete(key, { ignoreVary: true })
  }
  await cache.put(marker, Response.json({ checked: Date.now(), unused: [...unused] }))
}

async function decode(source: IconSource) {
  const image = new Image()
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    image.src = url
    await image.decode()
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
}

async function fetchIcon(url: string, refresh: boolean) {
  const options: RequestInit = {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: refresh ? 'reload' : 'default',
    signal: AbortSignal.timeout(10_000),
  }
  try {
    return await fetch(url, options)
  } catch (error) {
    if (options.signal?.aborted || !navigator.onLine) throw error
    return fetch(url, { ...options, mode: 'no-cors' })
  }
}

async function readIcon(url: string, refresh: boolean): Promise<IconSource> {
  const id = await cacheId(url)
  const cache = await caches.open(iconCacheName)
  const key = iconKey(id)
  const cached = await cache.match(key, { ignoreVary: true })
  const previous = () => (cached!.type === 'opaque' ? imagePath(id) : cached!.blob())
  if (cached && !refresh) return previous()
  try {
    const response = await fetchIcon(url, refresh)
    if (response.type === 'opaque') {
      // 临时键通过浏览器解码验证后再替换旧图，断网、404 和登录页不会污染缓存。
      const temporary = crypto.randomUUID()
      const path = await imagePath(temporary)
      try {
        await cache.put(iconKey(temporary), response.clone())
        await decode(path)
        await cache.put(key, response)
      } finally {
        await cache.delete(iconKey(temporary), { ignoreVary: true })
      }
      return `${await imagePath(id)}?v=${temporary}`
    }
    if (!response.ok) throw new Error('网站图标不可用')
    if (Number(response.headers.get('content-length')) > maxIconBytes)
      throw new Error('网站图标过大')
    const blob = await response.blob()
    if (!blob.size || blob.size > maxIconBytes) throw new Error('网站图标大小无效')
    await decode(blob)
    await cache.put(key, new Response(blob))
    return blob
  } catch (error) {
    if (cached) return previous()
    throw error
  }
}

export function getSiteIcon(url: string, refresh = false): Promise<IconSource> {
  if (!/^https?:\/\//i.test(url) || !globalThis.caches) return Promise.resolve(url)
  const running = inflight.get(url)
  if (running) return running
  const task = readIcon(url, refresh)
    .then((source) => {
      if (refresh) updates.dispatchEvent(new CustomEvent(url, { detail: source }))
      return source
    })
    .catch(() => url)
    .finally(() => inflight.delete(url))
  inflight.set(url, task)
  return task
}

export function subscribeSiteIcon(url: string, receive: (source: IconSource) => void) {
  const listener = (event: Event) => receive((event as CustomEvent<IconSource>).detail)
  updates.addEventListener(url, listener)
  return () => updates.removeEventListener(url, listener)
}
