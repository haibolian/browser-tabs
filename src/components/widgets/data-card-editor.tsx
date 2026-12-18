import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useDataCardSource } from '@/hooks/use-data-card-source'
import {
  dataCardSchema,
  dataEndpointSchema,
  dataRequestBodySchema,
  dataRequestHeadersSchema,
  dataRequestMethods,
  metricDisplayModes,
  metricMaximum,
  metricNeedsMaximum,
  metricValueModes,
  numericDataPaths,
  readMetricNumber,
  type DataCard,
  type DataCardMetric,
  type DataCardRequest,
  type DataRequestHeader,
  type MetricDisplay,
  type MetricValueMode,
} from '@/lib/data-card'
import { allowDataCardSource } from '@/lib/data-card-source'
import { cn } from '@/lib/utils'
import { createId } from '@/lib/workspace'
import { DataCardView } from './data-card-widget'

type MetricDraft = Omit<DataCardMetric, 'maximum'> & {
  maximumSource: 'fixed' | 'path'
  maximumValue: string
  maximumPath: string
}

type HeaderDraft = DataRequestHeader & { id: string; visible: boolean }

function endpointOrigin(value: string) {
  const result = dataEndpointSchema.safeParse(value)
  return result.success ? new URL(result.data).origin : null
}

function draftMetric(metric?: DataCardMetric): MetricDraft {
  const maximum = metric?.maximum
  return {
    id: metric?.id ?? createId(),
    name: metric?.name ?? '',
    path: metric?.path ?? '',
    unit: metric?.unit ?? '',
    display: metric?.display ?? 'number',
    ...(metric?.valueMode ? { valueMode: metric.valueMode } : {}),
    maximumSource: maximum?.source ?? 'fixed',
    maximumValue: maximum?.source === 'fixed' ? String(maximum.value) : '100',
    maximumPath: maximum?.source === 'path' ? maximum.path : '',
  }
}

function readDraft({
  maximumSource,
  maximumValue,
  maximumPath,
  ...metric
}: MetricDraft): DataCardMetric {
  if (!metricNeedsMaximum(metric)) return metric
  return {
    ...metric,
    maximum:
      maximumSource === 'fixed'
        ? { source: 'fixed', value: Number(maximumValue) }
        : { source: 'path', path: maximumPath },
  }
}

function PathField({
  label,
  value,
  suggestions,
  form,
  onChange,
}: {
  label: string
  value: string
  suggestions: ReturnType<typeof numericDataPaths>
  form: string
  onChange: (path: string) => void
}) {
  const inputId = useId()
  const hasSuggestions = suggestions.length > 0
  return (
    <div className="form-label min-w-0">
      <label htmlFor={inputId}>{label}</label>
      <div className="relative min-w-0">
        <Input
          id={inputId}
          form={form}
          required
          className={cn('h-9 min-w-0 font-mono', hasSuggestions && 'pr-10')}
          value={value}
          maxLength={1024}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
        {hasSuggestions && (
          <Select value="" onValueChange={onChange}>
            <SelectTrigger
              aria-label={`选择${label}`}
              className="absolute inset-y-0.5 right-0.5 h-auto w-8 justify-center gap-0 rounded-[10px] border-0 bg-transparent px-0 hover:bg-primary/8"
            />
            <SelectContent align="end" className="max-w-[min(22rem,calc(100vw-3rem))]">
              {suggestions.map(({ path, value }) => (
                <SelectItem key={path} value={path} textValue={path} className="font-mono">
                  {path} · {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  )
}

export function DataCardEditor({
  card,
  onSave,
  onClose,
}: {
  card: DataCard | null
  onSave: (value: DataCard) => void
  onClose: () => void
}) {
  const [id] = useState(() => card?.id ?? createId())
  const [open, setOpen] = useState(true)
  const [title, setTitle] = useState(card?.title ?? '')
  const [endpoint, setEndpoint] = useState(card?.endpoint ?? '')
  const [method, setMethod] = useState(card?.method ?? 'GET')
  const [sessionOrigin, setSessionOrigin] = useState(() =>
    card?.useBrowserSession ? endpointOrigin(card.endpoint) : null,
  )
  const [bodyDraft, setBodyDraft] = useState(() => ({
    value: card?.requestBody ?? '',
    origin: endpointOrigin(card?.endpoint ?? ''),
  }))
  const [drafts, setDrafts] = useState(() => card?.metrics.map(draftMetric) ?? [draftMetric()])
  const [storedHeaders, setStoredHeaders] = useState<HeaderDraft[]>(() =>
    (card?.requestHeaders ?? []).map((header) => ({ ...header, id: createId(), visible: false })),
  )
  const [headerOrigin, setHeaderOrigin] = useState(() => endpointOrigin(card?.endpoint ?? ''))
  const [index, setIndex] = useState(0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pendingSave = useRef<AbortController | null>(null)
  const endpointInput = useRef<HTMLInputElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const formId = useId()
  const browserSessionId = useId()
  const { source, load, reset } = useDataCardSource()
  const {
    endpoint: savedEndpoint,
    method: savedMethod,
    requestHeaders: savedHeaders,
    requestBody: savedBody,
    useBrowserSession: savedSession,
  } = card ?? {}
  const testing = source?.pending ?? false
  const payload = source?.payload
  const suggestions = useMemo(() => numericDataPaths(payload), [payload])
  const metric = drafts[index]
  const metrics = drafts.map(readDraft)
  const origin = endpointOrigin(endpoint)
  const useBrowserSession = origin !== null && origin === sessionOrigin
  const headers = !headerOrigin || origin === headerOrigin ? storedHeaders : []
  const body = !bodyDraft.origin || origin === bodyDraft.origin ? bodyDraft.value : ''
  useEffect(() => () => pendingSave.current?.abort(), [])
  useEffect(() => {
    if (savedEndpoint && savedMethod) {
      void load({
        endpoint: savedEndpoint,
        method: savedMethod,
        requestHeaders: savedHeaders,
        requestBody: savedBody,
        useBrowserSession: savedSession,
      })
    }
  }, [savedEndpoint, savedMethod, savedHeaders, savedBody, savedSession, load])

  function close() {
    pendingSave.current?.abort()
    reset()
    setOpen(false)
  }

  function revise(patch: Partial<MetricDraft>) {
    setDrafts(drafts.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)))
    setError('')
  }

  function replaceHeaders(next: HeaderDraft[]) {
    setStoredHeaders(next)
    setHeaderOrigin(origin)
    setError('')
    reset()
  }

  function parseHeaders() {
    if (headers.some(({ name }) => name.trim().toLowerCase() === 'cookie')) {
      setError(
        useBrowserSession
          ? '请删除手动填写的 Cookie 请求头'
          : '请删除 Cookie 请求头，并开启「使用浏览器登录态」',
      )
      return null
    }
    const result = dataRequestHeadersSchema.safeParse(
      headers
        .filter(({ name, value }) => name.trim() || value)
        .map(({ name, value }) => ({ name, value })),
    )
    if (!result.success) {
      setError(result.error.issues[0].message)
      return null
    }
    return result.data
  }

  function parseRequest(): DataCardRequest | null {
    const result = dataEndpointSchema.safeParse(endpoint)
    if (!result.success) {
      setError(result.error.issues[0].message)
      endpointInput.current?.focus()
      return null
    }
    const requestHeaders = parseHeaders()
    if (!requestHeaders) return null
    const request: DataCardRequest = {
      endpoint: result.data,
      method,
      requestHeaders: requestHeaders.length ? requestHeaders : undefined,
      ...(useBrowserSession ? { useBrowserSession } : {}),
    }
    if (method === 'POST' && body.trim()) {
      const parsed = dataRequestBodySchema.safeParse(body)
      if (!parsed.success) {
        setError(parsed.error.issues[0].message)
        return null
      }
      request.requestBody = parsed.data
    }
    return request
  }

  function testEndpoint() {
    const request = parseRequest()
    if (!request) return
    setError('')
    void load(request, true)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingSave.current) return
    const options = parseRequest()
    if (!options) return
    const result = dataCardSchema.safeParse({
      ...options,
      id,
      title,
      metrics,
      size: card?.size ?? '2x2',
    })
    if (!result.success) {
      const issue = result.error.issues[0]
      setError(issue.message)
      if (typeof issue.path[1] === 'number') setIndex(issue.path[1])
      return
    }
    if (
      source?.request.endpoint === options.endpoint &&
      source.request.method === options.method &&
      source.request.requestBody === options.requestBody &&
      source.request.useBrowserSession === options.useBrowserSession &&
      !source.pending &&
      !source.error &&
      payload !== undefined
    ) {
      for (const [i, item] of result.data.metrics.entries()) {
        const missingValue = readMetricNumber(payload, item.path) === undefined
        const missingMaximum =
          metricNeedsMaximum(item) && metricMaximum(payload, item.maximum) === undefined
        if (!missingValue && !missingMaximum) continue
        setIndex(i)
        setError(
          missingValue ? `「${item.name}」的数据路径未返回数值` : `「${item.name}」的上限须大于 0`,
        )
        return
      }
    }
    const request = new AbortController()
    pendingSave.current = request
    setError('')
    setSaving(true)
    try {
      const allowed =
        result.data.endpoint === card?.endpoint ||
        (await allowDataCardSource(result.data.endpoint, true))
      if (request.signal.aborted) return
      if (!allowed) throw new Error('需要接口访问权限')
      onSave(result.data)
      close()
    } catch (failure) {
      if (!request.signal.aborted)
        setError(failure instanceof Error ? failure.message : '无法保存数据卡片')
    } finally {
      pendingSave.current = null
      if (!request.signal.aborted) setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent
        className="data-card-editor max-w-[680px] overflow-y-auto max-sm:p-4"
        aria-describedby={undefined}
        inert={!open}
        onCloseAutoFocus={onClose}
      >
        <DialogHeader className="mb-4">
          <DialogTitle>{card ? '编辑数据卡片' : '添加数据卡片'}</DialogTitle>
        </DialogHeader>
        <div className="grid items-center gap-5 sm:grid-cols-[160px_minmax(0,1fr)]">
          <div
            className="mx-auto h-[150px] w-[160px] max-w-full"
            role="group"
            aria-label="卡片预览"
          >
            <DataCardView title={title} metrics={metrics} payload={payload} />
          </div>
          <div className="min-w-0">
            <form id={formId} onSubmit={(event) => void save(event)} noValidate />
            <fieldset className="grid min-w-0 gap-3" disabled={saving}>
              <label className="form-label">
                卡片名称
                <Input
                  autoFocus
                  form={formId}
                  required
                  className="h-9"
                  maxLength={48}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value)
                    setError('')
                  }}
                />
              </label>
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-2">
                <div className="form-label">
                  请求方法
                  <Select
                    value={method}
                    onValueChange={(value) => {
                      setMethod(value as DataCardRequest['method'])
                      setError('')
                      reset()
                    }}
                  >
                    <SelectTrigger aria-label="请求方法" className="h-9 w-[82px] px-2.5">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {dataRequestMethods.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <label className="form-label min-w-0">
                  接口地址
                  <Input
                    ref={endpointInput}
                    form={formId}
                    type="url"
                    required
                    className="h-9"
                    maxLength={2048}
                    spellCheck={false}
                    value={endpoint}
                    onChange={(event) => {
                      setEndpoint(event.target.value)
                      setError('')
                      reset()
                    }}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  className="h-9"
                  disabled={testing}
                  onClick={testEndpoint}
                >
                  {testing ? '测试中…' : '测试接口'}
                </Button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={browserSessionId} className="text-sm">
                  使用浏览器登录态
                </label>
                <Switch
                  id={browserSessionId}
                  checked={useBrowserSession}
                  disabled={!origin || saving}
                  onCheckedChange={(checked) => {
                    setSessionOrigin(checked ? origin : null)
                    setError('')
                    reset()
                  }}
                />
              </div>
              {method === 'POST' && (
                <label className="form-label min-w-0">
                  请求体（JSON，可选）
                  <textarea
                    form={formId}
                    rows={3}
                    spellCheck={false}
                    className="min-h-[68px] w-full min-w-0 resize-y rounded-xl border border-input bg-field/50 px-3 py-2 font-mono text-xs outline-none focus-visible:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary/10"
                    value={body}
                    onChange={(event) => {
                      setBodyDraft({ value: event.target.value, origin })
                      setError('')
                      reset()
                    }}
                  />
                </label>
              )}
              <fieldset className="min-w-0 space-y-2 border-t border-surface-border pt-2">
                <legend className="pr-2 text-sm font-medium">请求头</legend>
                {headers.map((header, i) => (
                  <div
                    key={header.id}
                    className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] gap-1"
                  >
                    <Input
                      form={formId}
                      aria-label={`请求头名称 ${i + 1}`}
                      placeholder="名称"
                      className="h-9 min-w-0 px-2"
                      spellCheck={false}
                      value={header.name}
                      onChange={(event) =>
                        replaceHeaders(
                          headers.map((item) =>
                            item.id === header.id ? { ...item, name: event.target.value } : item,
                          ),
                        )
                      }
                    />
                    <Input
                      form={formId}
                      aria-label={`请求头值 ${i + 1}`}
                      placeholder="值"
                      type={header.visible ? 'text' : 'password'}
                      autoComplete="off"
                      className="h-9 min-w-0 px-2"
                      value={header.value}
                      onChange={(event) =>
                        replaceHeaders(
                          headers.map((item) =>
                            item.id === header.id ? { ...item, value: event.target.value } : item,
                          ),
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-9"
                      aria-label={`${header.visible ? '隐藏' : '显示'}请求头值 ${i + 1}`}
                      onClick={() =>
                        setStoredHeaders(
                          headers.map((item) =>
                            item.id === header.id ? { ...item, visible: !item.visible } : item,
                          ),
                        )
                      }
                    >
                      {header.visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-9"
                      aria-label={`删除请求头 ${i + 1}`}
                      onClick={() => replaceHeaders(headers.filter(({ id }) => id !== header.id))}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  className="h-8"
                  onClick={() =>
                    replaceHeaders([
                      ...headers,
                      { id: createId(), name: '', value: '', visible: false },
                    ])
                  }
                >
                  <Plus className="size-3.5" />
                  添加请求头
                </Button>
              </fieldset>
              {source && !source.pending && (
                <p
                  role={source.error ? 'alert' : 'status'}
                  className={
                    source.error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
                  }
                >
                  {source.error ?? (suggestions.length ? '接口连接成功' : '响应中没有数值')}
                </p>
              )}
              <fieldset className="min-w-0 space-y-2.5 border-t border-surface-border pt-2">
                <legend className="pr-2 text-sm font-medium">指标</legend>
                <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
                  <Select
                    value={metric.id}
                    onValueChange={(value) =>
                      setIndex(drafts.findIndex((item) => item.id === value))
                    }
                  >
                    <SelectTrigger aria-label="编辑指标" className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {drafts.map(({ id, name }) => (
                        <SelectItem key={id} value={id}>
                          {name.trim() || '未命名指标'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9"
                    onClick={() => {
                      setDrafts([...drafts, draftMetric()])
                      setIndex(drafts.length)
                      setError('')
                      nameInput.current?.focus()
                    }}
                  >
                    <Plus className="size-3.5" />
                    添加指标
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9"
                    aria-label="删除当前指标"
                    disabled={drafts.length === 1}
                    onClick={() => {
                      setDrafts(drafts.filter((_, i) => i !== index))
                      setIndex(Math.min(index, drafts.length - 2))
                      setError('')
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2.5">
                  <label className="form-label min-w-0">
                    名称
                    <Input
                      ref={nameInput}
                      form={formId}
                      required
                      className="h-9"
                      value={metric.name}
                      maxLength={48}
                      onChange={(event) => revise({ name: event.target.value })}
                    />
                  </label>
                  <div className="form-label min-w-0">
                    显示方式
                    <Select
                      value={metric.display}
                      onValueChange={(value) => revise({ display: value as MetricDisplay })}
                    >
                      <SelectTrigger aria-label="显示方式" className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(metricDisplayModes).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <PathField
                    label="数据路径"
                    form={formId}
                    value={metric.path}
                    suggestions={suggestions}
                    onChange={(path) => revise({ path })}
                  />
                  <div className="form-label min-w-0">
                    显示值
                    <Select
                      value={metric.valueMode ?? 'raw'}
                      onValueChange={(value) => revise({ valueMode: value as MetricValueMode })}
                    >
                      <SelectTrigger aria-label="显示值" className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(metricValueModes).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {metric.valueMode !== 'remainingPercent' && (
                    <label className="form-label min-w-0">
                      单位（可选）
                      <Input
                        className="h-9"
                        form={formId}
                        value={metric.unit}
                        maxLength={16}
                        onChange={(event) => revise({ unit: event.target.value })}
                      />
                    </label>
                  )}
                  {metricNeedsMaximum(metric) && (
                    <>
                      <div className="form-label min-w-0">
                        上限来源
                        <Select
                          value={metric.maximumSource}
                          onValueChange={(value) =>
                            revise({ maximumSource: value === 'path' ? 'path' : 'fixed' })
                          }
                        >
                          <SelectTrigger aria-label="上限来源" className="h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="fixed">固定数值</SelectItem>
                            <SelectItem value="path">数据路径</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      {metric.maximumSource === 'path' ? (
                        <PathField
                          label="上限路径"
                          form={formId}
                          value={metric.maximumPath}
                          suggestions={suggestions}
                          onChange={(maximumPath) => revise({ maximumPath })}
                        />
                      ) : (
                        <label className="form-label min-w-0">
                          上限
                          <Input
                            required
                            form={formId}
                            className="h-9"
                            type="number"
                            step="any"
                            value={metric.maximumValue}
                            onChange={(event) => revise({ maximumValue: event.target.value })}
                          />
                        </label>
                      )}
                    </>
                  )}
                </div>
              </fieldset>
            </fieldset>
            {error && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {error}
              </p>
            )}
            <footer className="mt-3 flex justify-end gap-2 border-t border-surface-border pt-3">
              <Button type="button" variant="ghost" onClick={close}>
                取消
              </Button>
              <Button type="submit" form={formId} disabled={saving}>
                {saving ? '保存中…' : '保存'}
              </Button>
            </footer>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
