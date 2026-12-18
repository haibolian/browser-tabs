import { z } from 'zod'
import { widgetSizePresets } from './desktop-layout'

const pathToken = /(?:^|\.)([^.[\]\s"]+)|\[(0|[1-9]\d*)\]|\[("(?:[^"\\]|\\.)*")\]/gy
const bareKey = /^[^.[\]\s"]+$/
const maxPathLength = 1024
const managedRequestHeaders = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'permissions-policy',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
])

export const dataRequestHeadersSchema = z
  .array(
    z.object({
      name: z
        .string()
        .trim()
        .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, '请输入有效的请求头名称')
        .refine((name) => {
          const key = name.toLowerCase()
          return (
            !managedRequestHeaders.has(key) && !key.startsWith('proxy-') && !key.startsWith('sec-')
          )
        }, '此请求头由浏览器管理'),
      value: z.string().refine((value) => {
        try {
          new Headers({ 'X-Value': value })
          return !/[\r\n]/.test(value)
        } catch {
          return false
        }
      }, '请输入有效的请求头值'),
    }),
  )
  .refine(
    (headers) => new Set(headers.map(({ name }) => name.toLowerCase())).size === headers.length,
    '请求头名称不能重复',
  )

export type DataRequestHeader = z.infer<typeof dataRequestHeadersSchema>[number]

function pathKeys(path: string): string[] | null {
  if (path === '$') return []
  if (!path || path.startsWith('.')) return null
  const tokens = new RegExp(pathToken)
  const keys: string[] = []
  while (tokens.lastIndex < path.length) {
    const match = tokens.exec(path)
    if (!match) return null
    if (match[3] === undefined) {
      keys.push(match[1] ?? match[2])
    } else {
      try {
        keys.push(JSON.parse(match[3]))
      } catch {
        return null
      }
    }
  }
  return keys
}

function isEndpoint(value: string) {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false
  const url = new URL(value)
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
}

export const dataEndpointSchema = z
  .string()
  .trim()
  .max(2048, '接口地址过长')
  .refine(isEndpoint, '请输入有效的 HTTP 或 HTTPS 接口地址')
  .transform((value) => new URL(value).href)

export const dataRequestMethods = ['GET', 'POST'] as const

export const dataRequestBodySchema = z
  .string()
  .trim()
  .refine((value) => {
    try {
      JSON.parse(value)
      return true
    } catch {
      return false
    }
  }, '请求体须为有效的 JSON')

const dataPath = z
  .string()
  .trim()
  .max(maxPathLength, '数据路径过长')
  .refine((path) => pathKeys(path) !== null, '请输入有效的数据路径')

const maximumSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('fixed'), value: z.number().positive('上限须大于 0') }),
  z.object({ source: z.literal('path'), path: dataPath }),
])

export const metricDisplayModes = {
  number: '数值',
  bar: '数值 + 进度条',
  ring: '数值 + 进度环',
} as const

export const metricValueModes = {
  raw: '原始数值',
  remainingPercent: '剩余百分比',
} as const

export type MetricValueMode = keyof typeof metricValueModes

export function metricNeedsMaximum({
  display,
  valueMode,
}: {
  display: MetricDisplay
  valueMode?: MetricValueMode
}): boolean {
  return display !== 'number' || valueMode === 'remainingPercent'
}

const metricSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().trim().min(1, '请输入指标名称').max(48, '指标名称过长'),
    path: dataPath,
    unit: z.string().trim().max(16, '单位过长'),
    display: z.enum(Object.keys(metricDisplayModes) as (keyof typeof metricDisplayModes)[]),
    valueMode: z.enum(Object.keys(metricValueModes) as MetricValueMode[]).optional(),
    maximum: maximumSchema.optional(),
  })
  .refine((metric) => !metricNeedsMaximum(metric) || metric.maximum !== undefined, {
    path: ['maximum'],
    message: '请配置上限',
  })

export const publicDataCardSchema = z
  .object({
    id: z.uuid(),
    title: z.string().trim().min(1, '请输入卡片名称').max(48, '卡片名称过长'),
    endpoint: dataEndpointSchema,
    method: z.enum(dataRequestMethods).default('GET'),
    size: z.enum(widgetSizePresets.map((size) => size.id)).default('2x2'),
    metrics: z.array(metricSchema).min(1, '请添加指标'),
  })
  .refine(({ metrics }) => new Set(metrics.map(({ id }) => id)).size === metrics.length, {
    path: ['metrics'],
    message: '指标标识重复',
  })

export const dataCardSchema = publicDataCardSchema
  .safeExtend({
    requestHeaders: dataRequestHeadersSchema.optional(),
    requestBody: dataRequestBodySchema.optional(),
    useBrowserSession: z.literal(true).optional(),
  })
  .refine(({ method, requestBody }) => method === 'POST' || requestBody === undefined, {
    path: ['requestBody'],
    message: '请选择 POST 以发送请求体',
  })

export type DataCard = z.infer<typeof dataCardSchema>
export type DataCardRequest = Pick<
  DataCard,
  'endpoint' | 'method' | 'requestHeaders' | 'requestBody' | 'useBrowserSession'
>
export type DataCardMetric = DataCard['metrics'][number]
export type MetricDisplay = keyof typeof metricDisplayModes

export function dataCardGridId(id: string) {
  return `widget:data:${id}`
}

export function readMetricNumber(payload: unknown, path: string) {
  const keys = pathKeys(path.trim())
  if (!keys) return undefined
  let value = payload
  for (const key of keys) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined
    value = Reflect.get(value, key)
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function metricMaximum(payload: unknown, maximum: DataCardMetric['maximum']) {
  if (!maximum) return undefined
  const value = maximum.source === 'path' ? readMetricNumber(payload, maximum.path) : maximum.value
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined
}

export function numericDataPaths(payload: unknown) {
  const paths: { path: string; value: number }[] = []
  const stack = [{ path: '', value: payload }]
  while (stack.length && paths.length < 200) {
    const { path, value } = stack.pop()!
    if (path.length > maxPathLength) continue
    if (typeof value === 'number' && Number.isFinite(value)) {
      paths.push({ path: path || '$', value })
    } else if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value)
      for (let index = entries.length - 1; index >= 0; index--) {
        const [key, child] = entries[index]
        const next = Array.isArray(value)
          ? `[${key}]`
          : bareKey.test(key) && key !== '$'
            ? path
              ? `.${key}`
              : key
            : `[${JSON.stringify(key)}]`
        stack.push({ path: path + next, value: child })
      }
    }
  }
  return paths
}
