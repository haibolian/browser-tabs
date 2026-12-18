import { useCallback, useEffect, useRef, useState } from 'react'
import { allowDataCardSource, fetchDataCardSource } from '@/lib/data-card-source'
import type { DataCardRequest } from '@/lib/data-card'

type Source = {
  request: DataCardRequest
  pending: boolean
  payload?: unknown
  error?: string
  needsPermission?: boolean
}

export function useDataCardSource() {
  const [source, setSource] = useState<Source | null>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  const reset = useCallback(() => {
    active.current?.abort()
    setSource(null)
  }, [])

  const load = useCallback(async (options: DataCardRequest, requestAccess = false) => {
    active.current?.abort()
    const request = new AbortController()
    active.current = request
    const update = (result: Partial<Source>) => {
      if (request.signal.aborted) return
      setSource((previous) => ({
        payload: previous?.request === options ? previous.payload : undefined,
        request: options,
        pending: false,
        ...result,
      }))
    }
    update({ pending: true })
    try {
      const allowed = await allowDataCardSource(options.endpoint, requestAccess)
      if (request.signal.aborted) return
      if (!allowed) {
        update({ needsPermission: true, error: '需要接口访问权限' })
        return
      }
      update({ payload: await fetchDataCardSource(options, request.signal) })
    } catch (error) {
      update({ error: error instanceof Error ? error.message : '接口读取失败' })
    }
  }, [])

  return { source, load, reset }
}
