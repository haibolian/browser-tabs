import { useEffect, useMemo, type CSSProperties } from 'react'
import { ChartNoAxesColumn, Pencil, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDataCardSource } from '@/hooks/use-data-card-source'
import {
  metricMaximum,
  metricNeedsMaximum,
  readMetricNumber,
  type DataCard,
  type DataCardMetric,
} from '@/lib/data-card'
import { cn } from '@/lib/utils'
import { WidgetCard, WidgetHeader } from './widget-card'

const numberFormat = new Intl.NumberFormat('zh-CN', {
  maximumFractionDigits: 4,
})

export function DataCardValues({
  metrics,
  payload,
}: {
  metrics: DataCardMetric[]
  payload: unknown
}) {
  return (
    <ul
      className={cn(
        'task-scroll min-h-0 flex-1 overflow-y-auto',
        metrics.length === 1 && 'data-card-single flex flex-col',
      )}
    >
      {metrics.map((metric) => {
        const raw = readMetricNumber(payload, metric.path)
        const max = metricNeedsMaximum(metric) ? metricMaximum(payload, metric.maximum) : undefined
        const ratio =
          raw === undefined || max === undefined ? undefined : Math.min(1, Math.max(0, raw / max))
        const remaining = metric.valueMode === 'remainingPercent'
        const progress = ratio === undefined ? undefined : (remaining ? 1 - ratio : ratio) * 100
        const value = remaining ? progress : raw
        const unit = remaining ? '%' : metric.unit
        const label = metric.name || '未命名指标'
        const mark =
          progress === undefined || metric.display === 'number' ? null : (
            <span
              role="progressbar"
              aria-label={label}
              aria-valuenow={Math.round(progress)}
              style={{ '--data-card-progress': `${progress}%` } as CSSProperties}
              className={metric.display === 'bar' ? 'data-card-bar' : 'data-card-ring'}
            />
          )
        return (
          <li key={metric.id} className="border-b border-surface-border/65 py-1.5 last:border-0">
            <div className="data-card-reading flex min-w-0 items-center justify-between gap-1.5">
              <span className="data-card-label min-w-0 text-[11px] break-words">{label}</span>
              <div className="data-card-measure flex max-w-[60%] items-center gap-1.5 text-right">
                <span className="data-card-number min-w-0 text-xs font-semibold break-words tabular-nums">
                  {value === undefined ? (
                    <span aria-label="数值不可用">—</span>
                  ) : (
                    <>
                      {numberFormat.format(value)}
                      {unit && (
                        <span className="data-card-unit text-[10px] font-normal text-muted-foreground">
                          {unit === '%' ? unit : ` ${unit}`}
                        </span>
                      )}
                    </>
                  )}
                </span>
                {metric.display === 'ring' && mark}
              </div>
            </div>
            {metric.display === 'bar' && mark}
          </li>
        )
      })}
    </ul>
  )
}

export function DataCardView({
  title,
  metrics,
  payload,
  actions,
  status,
  error,
}: {
  title: string
  metrics: DataCardMetric[]
  payload: unknown
  actions?: React.ReactNode
  status?: string
  error?: boolean
}) {
  return (
    <WidgetCard className="data-card-widget flex h-full min-h-0 p-2.5" hoverEffect={false}>
      <WidgetHeader className="mb-1 flex h-6 shrink-0 items-center gap-1">
        <ChartNoAxesColumn size={14} className="shrink-0" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-[11px] font-semibold">{title || '数据卡片'}</h2>
        {actions}
      </WidgetHeader>
      <DataCardValues metrics={metrics} payload={payload} />
      {status && (
        <p
          role="status"
          className={cn(
            'mt-1 text-[10px] leading-tight',
            error ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {status}
        </p>
      )}
    </WidgetCard>
  )
}

export function DataCardWidget({ card, onEdit }: { card: DataCard; onEdit: () => void }) {
  const { source, load } = useDataCardSource()
  const { endpoint, method, requestHeaders, requestBody, useBrowserSession } = card
  const request = useMemo(
    () => ({ endpoint, method, requestHeaders, requestBody, useBrowserSession }),
    [endpoint, method, requestHeaders, requestBody, useBrowserSession],
  )
  useEffect(() => {
    void load(request)
  }, [request, load])
  const current = source?.request === request ? source : null
  const pending = !current || current.pending
  const refreshLabel = current?.needsPermission ? '允许访问并刷新' : '刷新数据'
  return (
    <DataCardView
      title={card.title}
      metrics={card.metrics}
      payload={current?.payload}
      status={
        current?.error
          ? current.payload === undefined
            ? current.error
            : `上次数据 · ${current.error}`
          : pending && current?.payload === undefined
            ? '读取中…'
            : undefined
      }
      error={!!current?.error}
      actions={
        <>
          <Button
            size="icon"
            variant="ghost"
            type="button"
            aria-label={refreshLabel}
            disabled={pending}
            className="size-6 shrink-0 rounded-md"
            onClick={() => void load(request, !!current?.needsPermission)}
          >
            <RefreshCw className="size-3" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            type="button"
            aria-label="编辑数据卡片"
            className="size-6 shrink-0 rounded-md"
            onClick={onEdit}
          >
            <Pencil className="size-3" />
          </Button>
        </>
      }
    />
  )
}
