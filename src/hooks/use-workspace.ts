import { useCallback, useEffect, useState, type SetStateAction } from 'react'
import type { Workspace } from '@/lib/workspace'
import { holdDraftImage, loadWorkspace, saveWorkspace, subscribeWorkspace } from '@/lib/storage'
import { cloudUploadTarget, type CloudConnection } from '@/lib/cloud-api'
import { SaveQueue } from '@/lib/save-queue'
import { pruneLayouts } from '@/lib/workspace-layouts'
import {
  WorkspaceConflict,
  type ConflictChoice,
  type WorkspaceVersion,
} from '@/lib/workspace-merge'

type Draft = { workspace: Workspace; target?: string; choice?: ConflictChoice }
type Edit = SetStateAction<Workspace | null>
type View = {
  workspace: Workspace | null
  saving: boolean
  failure: Error | null
  loadError: string | null
}
const initial: View = { workspace: null, saving: false, failure: null, loadError: null }

function createSession(render: (state: View) => void) {
  let base: WorkspaceVersion | null = null
  let pending: Draft | null = null
  let newest = 0
  let active = false
  async function refresh(revision?: number) {
    if (revision !== undefined) newest = Math.max(newest, revision)
    if (pending || (revision !== undefined && base && revision <= base.revision)) return
    try {
      const saved = await loadWorkspace(base?.revision)
      if (!active || pending || !saved || (base && saved.revision <= base.revision)) return
      base = saved
      render({ ...initial, workspace: saved.workspace })
    } catch (error) {
      if (active && !base)
        render({
          ...initial,
          loadError: `无法读取本地数据：${error instanceof Error ? error.message : String(error)}`,
        })
    }
  }
  const queue = new SaveQueue<Draft, WorkspaceVersion>(
    (draft) => saveWorkspace(draft.workspace, draft.target, base!, draft.choice),
    (draft, saved) => {
      if (pending !== draft) {
        // 写入时仍在输入：下一份草稿基于刚提交的本页内容，尚未包含合并进来的其他页修改。
        base =
          saved.workspace === draft.workspace ? saved : { workspace: draft.workspace, revision: -1 }
        return
      }
      base = saved
      pending = null
      if (!active) return
      render({ ...initial, workspace: saved.workspace })
      if (newest > saved.revision) void refresh(newest)
    },
    (error) => {
      if (active && pending)
        render({
          ...initial,
          workspace: pending.workspace,
          saving: true,
          failure: error instanceof Error ? error : new Error(String(error)),
        })
    },
  )
  return {
    start() {
      active = true
      const visible = () => {
        if (document.visibilityState === 'visible') void refresh()
      }
      const unsubscribe = subscribeWorkspace(refresh)
      void refresh()
      window.addEventListener('focus', visible)
      window.addEventListener('pageshow', visible)
      document.addEventListener('visibilitychange', visible)
      return () => {
        active = false
        unsubscribe()
        window.removeEventListener('focus', visible)
        window.removeEventListener('pageshow', visible)
        document.removeEventListener('visibilitychange', visible)
        void queue.flush()
      }
    },
    edit(edit: Edit, target?: string) {
      const current = pending?.workspace ?? base?.workspace
      if (!current) return
      const next = typeof edit === 'function' ? edit(current) : edit
      if (!next || next === current) return
      const updated = next.items === current.items ? next : pruneLayouts(next)
      pending = { workspace: updated, target }
      render({ ...initial, workspace: updated, saving: true })
      queue.enqueue(pending)
    },
    retrySave(choice?: ConflictChoice) {
      if (choice && pending) {
        pending = { ...pending, choice }
        queue.enqueue(pending)
      }
      void queue.flush()
    },
    async flushWorkspace() {
      await queue.flush()
      if (pending) throw new Error('请先解决本地保存问题')
    },
  }
}

export function useWorkspace(connection: CloudConnection | null) {
  const [{ workspace, loadError, failure, saving }, render] = useState(initial)
  const [session] = useState(() => createSession(render))
  useEffect(() => session.start(), [session])
  const draftImage = saving ? workspace?.settings.imageId : null
  useEffect(() => {
    if (draftImage) return holdDraftImage(draftImage)
  }, [draftImage])
  const setWorkspace = useCallback(
    (edit: Edit) => {
      session.edit(edit, connection ? cloudUploadTarget(connection) : undefined)
    },
    [connection, session],
  )

  useEffect(() => {
    if (!saving) return
    const flush = () => session.retrySave()
    const warnOnLeave = (event: BeforeUnloadEvent) => {
      flush()
      event.preventDefault()
    }
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('beforeunload', warnOnLeave)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flushWhenHidden)
    return () => {
      window.removeEventListener('beforeunload', warnOnLeave)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flushWhenHidden)
    }
  }, [saving, session])

  return {
    workspace,
    setWorkspace,
    loadError,
    saving,
    saveError: failure && `保存失败：${failure.message}`,
    conflict: failure instanceof WorkspaceConflict,
    retrySave: session.retrySave,
    flushWorkspace: session.flushWorkspace,
  }
}
