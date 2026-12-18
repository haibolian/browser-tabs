import { dataEndpointSchema, type DataCardRequest } from './data-card'

const responseLimit = 1024 * 1024

export async function allowDataCardSource(endpoint: string, request: boolean) {
  if (location.protocol !== 'chrome-extension:') return true
  const url = new URL(endpoint)
  const access = { origins: [`${url.protocol}//${url.hostname}/*`] }
  return request ? chrome.permissions.request(access) : chrome.permissions.contains(access)
}

export async function fetchDataCardSource(
  { endpoint, method, requestHeaders, requestBody, useBrowserSession }: DataCardRequest,
  signal: AbortSignal,
): Promise<unknown> {
  const url = dataEndpointSchema.parse(endpoint)
  const headers = new Headers({ Accept: 'application/json' })
  for (const { name, value } of requestHeaders ?? []) headers.set(name, value)
  const body = method === 'POST' ? requestBody : undefined
  if (body !== undefined && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json')
  const timeout = AbortSignal.timeout(10_000)
  try {
    const response = await fetch(url, {
      method,
      body,
      credentials: useBrowserSession ? 'include' : 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers,
      signal: AbortSignal.any([signal, timeout]),
    })
    if (!response.ok) throw new Error(`接口返回 HTTP ${response.status}`)
    if (!response.body) throw new Error('接口未返回 JSON 数据')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let size = 0
    let json = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > responseLimit) {
        void reader.cancel().catch(() => {})
        throw new Error('接口响应超过 1 MiB')
      }
      json += decoder.decode(value, { stream: true })
    }
    try {
      return JSON.parse(json + decoder.decode())
    } catch {
      throw new Error('接口未返回有效的 JSON')
    }
  } catch (error) {
    if (timeout.aborted) throw new Error('接口请求超时')
    if (error instanceof TypeError) throw new Error('无法连接接口')
    throw error
  }
}
