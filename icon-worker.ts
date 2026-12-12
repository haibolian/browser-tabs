import { iconCacheName, iconKey, iconPath } from './src/lib/icon-cache-keys'

// 跨域图片的 opaque 响应不能由页面读取，只能原样返回给图片元素。
const worker = globalThis as unknown as {
  location: Location
  clients: { claim(): Promise<void> }
  addEventListener(
    type: 'activate',
    handler: (event: { waitUntil(task: Promise<void>): void }) => void,
  ): void
  addEventListener(
    type: 'fetch',
    handler: (event: { request: Request; respondWith(response: Promise<Response>): void }) => void,
  ): void
}
const prefix = new URL(iconPath, worker.location.href).href
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()))
worker.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.destination !== 'image' || !request.url.startsWith(prefix)) return
  const id = new URL(request.url).pathname.split('/').at(-1)!
  if (!/^[a-f0-9-]{32,64}$/.test(id)) return
  event.respondWith(
    caches
      .open(iconCacheName)
      .then(
        async (cache) => (await cache.match(iconKey(id), { ignoreVary: true })) ?? Response.error(),
      ),
  )
})
