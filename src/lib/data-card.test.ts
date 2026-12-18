import { afterEach, expect, it, vi } from 'vitest'
import { backupSchema } from './backup'
import {
  dataCardGridId,
  dataCardSchema,
  dataRequestHeadersSchema,
  metricMaximum,
  numericDataPaths,
  readMetricNumber,
} from './data-card'
import { allowDataCardSource, fetchDataCardSource } from './data-card-source'
import { placeNewItem } from './desktop-placement'
import { desktopGridLayout } from './shortcut-drag'
import { createWorkspace, workspaceSchema, type Workspace } from './workspace'
import { mergeWorkspace, WorkspaceConflict } from './workspace-merge'

afterEach(() => vi.unstubAllGlobals())

it('数值路径可读取嵌套数组与特殊键，每条建议都能取回对应值', () => {
  const payload = { $: 1, disks: [{ 'used.gb': 0, total: 60 }], '': -4 }
  const suggestions = numericDataPaths(payload)
  expect(suggestions).toEqual([
    { path: '["$"]', value: 1 },
    { path: 'disks[0]["used.gb"]', value: 0 },
    { path: 'disks[0].total', value: 60 },
    { path: '[""]', value: -4 },
  ])
  for (const { path, value } of suggestions) expect(readMetricNumber(payload, path)).toBe(value)
  expect(readMetricNumber(12, '$')).toBe(12)
  expect(readMetricNumber(payload, 'disks[0].missing')).toBeUndefined()
  expect(readMetricNumber(payload, 'disks[-1].total')).toBeUndefined()
  expect(readMetricNumber(Object.create({ total: 60 }), 'total')).toBeUndefined()
  expect(metricMaximum(payload, { source: 'path', path: 'disks[0].total' })).toBe(60)
  expect(metricMaximum(payload, { source: 'path', path: 'disks[0]["used.gb"]' })).toBeUndefined()
})

it('旧备份默认没有数据卡片，新增卡片的尺寸和落点随备份保存并支持合并', () => {
  const legacy: Partial<Workspace> = createWorkspace()
  delete legacy.dataCards
  const before = workspaceSchema.parse(legacy)
  expect(before.dataCards).toEqual([])

  const card = dataCardSchema.parse({
    id: crypto.randomUUID(),
    title: '家庭服务器',
    endpoint: 'https://example.com/metrics',
    requestHeaders: [{ name: 'Authorization', value: 'Bearer local-token' }],
    metrics: [{ id: 'cpu', name: 'CPU', path: 'cpu.usage', unit: '%', display: 'number' }],
  })
  expect(card.size).toBe('2x2')
  expect(card.method).toBe('GET')
  const placement = placeNewItem(
    before,
    { ...before, dataCards: [card] },
    {
      columns: 8,
      rows: 4,
      page: 1,
      column: 3,
      row: 1,
    },
  )!
  const id = dataCardGridId(card.id)
  expect(placement.workspace.gridLayouts.desktop['8x4'][id]).toEqual({ column: 3, row: 5 })
  expect(
    desktopGridLayout(placement.workspace, 8, 4).find((entry) => entry.id === id),
  ).toMatchObject({
    column: 3,
    row: 5,
    columns: 2,
    rows: 2,
  })
  const backup = backupSchema.parse(
    JSON.parse(
      JSON.stringify({
        format: 'blank-backup',
        version: 1,
        workspace: placement.workspace,
      }),
    ),
  )
  expect(backup.workspace.dataCards[0]).not.toHaveProperty('requestHeaders')
  const merged = mergeWorkspace(
    backup.workspace,
    { ...backup.workspace, dataCards: [{ ...card, title: '主机' }] },
    { ...backup.workspace, dataCards: [{ ...card, size: '2x3' }] },
  )
  expect(merged.dataCards).toEqual([{ ...card, title: '主机', size: '2x3' }])
  expect(merged.gridLayouts.desktop['8x4'][id]).toEqual({ column: 3, row: 5 })
  expect(() =>
    mergeWorkspace(
      placement.workspace,
      {
        ...placement.workspace,
        dataCards: [{ ...card, endpoint: 'https://another.example/metrics', requestHeaders: [] }],
      },
      {
        ...placement.workspace,
        dataCards: [
          { ...card, requestHeaders: [{ name: 'Authorization', value: 'Bearer newer-token' }] },
        ],
      },
    ),
  ).toThrow(WorkspaceConflict)
})

it('GET 继续发送直接请求，并处理错误响应和非 JSON 内容', async () => {
  const endpoint = 'https://example.com/metrics'
  const request = { endpoint, method: 'GET' as const }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('{"data":42}'))
    .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    .mockResolvedValueOnce(new Response('<html>'))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  await expect(
    fetchDataCardSource(
      {
        ...request,
        requestHeaders: [
          { name: 'Authorization', value: 'Bearer local-token' },
          { name: 'Accept', value: 'application/vnd.example+json' },
        ],
      },
      signal,
    ),
  ).resolves.toEqual({ data: 42 })
  expect(fetch).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({
      method: 'GET',
      body: undefined,
      credentials: 'omit',
      redirect: 'error',
      headers: expect.any(Headers),
    }),
  )
  const headers = new Headers(fetch.mock.calls[0][1].headers)
  expect(headers.get('Authorization')).toBe('Bearer local-token')
  expect(headers.get('Accept')).toBe('application/vnd.example+json')
  await expect(fetchDataCardSource(request, signal)).rejects.toThrow('接口返回 HTTP 503')
  await expect(fetchDataCardSource(request, signal)).rejects.toThrow('接口未返回有效的 JSON')
  await expect(
    fetchDataCardSource({ ...request, endpoint: 'https://username:password@example.com' }, signal),
  ).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('POST 发送配置的 JSON 请求体，也可发送空请求体', async () => {
  const endpoint = 'https://example.com/metrics'
  const fetch = vi
    .fn<(endpoint: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => new Response('{"value":42}'))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  const request = { endpoint, method: 'POST' as const }
  const body = '{"metric":"balance"}'
  await expect(fetchDataCardSource({ ...request, requestBody: body }, signal)).resolves.toEqual({
    value: 42,
  })
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body })
  expect(new Headers(fetch.mock.calls[0][1].headers).get('Content-Type')).toBe('application/json')
  await fetchDataCardSource(request, signal)
  expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body: undefined })
  expect(new Headers(fetch.mock.calls[1][1].headers).get('Content-Type')).toBeNull()
})

it('拒绝浏览器管理的请求头、重复名称和包含换行的请求头值', () => {
  for (const headers of [
    [{ name: 'Cookie', value: 'x=1' }],
    [{ name: 'Host', value: 'example.com' }],
    [
      { name: 'X-Key', value: 'a' },
      { name: 'x-key', value: 'b' },
    ],
    [{ name: 'X-Key', value: 'a\nother' }],
  ])
    expect(dataRequestHeadersSchema.safeParse(headers).success).toBe(false)
})

it('启用登录态时由浏览器附带凭据，请求继续拒绝重定向', async () => {
  const endpoint = 'https://example.com/metrics'
  const fetch = vi
    .fn<(endpoint: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(new Response('{"balance":42}'))
  vi.stubGlobal('fetch', fetch)
  await expect(
    fetchDataCardSource(
      { endpoint, method: 'GET', useBrowserSession: true },
      new AbortController().signal,
    ),
  ).resolves.toEqual({ balance: 42 })
  expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'include', redirect: 'error' })
  expect(new Headers(fetch.mock.calls[0][1].headers).has('Cookie')).toBe(false)
})

it('扩展自动加载时检查站点权限，用户操作时仅申请接口对应的访问范围', async () => {
  const contains = vi.fn().mockResolvedValue(false)
  const request = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('location', { protocol: 'chrome-extension:' })
  vi.stubGlobal('chrome', { permissions: { contains, request } })
  const endpoint = 'http://127.0.0.1:8000/data/metrics'
  const access = { origins: ['http://127.0.0.1/*'] }
  await expect(allowDataCardSource(endpoint, false)).resolves.toBe(false)
  expect(contains).toHaveBeenCalledWith(access)
  expect(request).not.toHaveBeenCalled()
  await expect(allowDataCardSource(endpoint, true)).resolves.toBe(true)
  expect(request).toHaveBeenCalledWith(access)
})
