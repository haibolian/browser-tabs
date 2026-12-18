import { useCallback, useEffect, useState, type SetStateAction } from 'react'
import { toast } from 'sonner'
import type { Workspace, WorkspaceAction } from '@/lib/workspace'
import {
  WorkspaceHistory,
  snapshotLimit,
  type Checkpoint,
  type HistoryDirection,
} from '@/lib/workspace-history'
import { holdDraftImage, loadWorkspace, saveWorkspace, subscribeWorkspace } from '@/lib/storage'
import { cloudUploadTarget, type CloudConnection } from '@/lib/cloud-api'
import { SaveQueue } from '@/lib/save-queue'
import { pruneLayouts } from '@/lib/workspace-layouts'
import {
  WorkspaceConflict,
  type ConflictChoice,
  type WorkspaceVersion,
} from '@/lib/workspace-merge'

type Draft = {
  workspace: Workspace
  target?: string
  choice?: ConflictChoice
  checkpoints: Checkpoint[]
}
type Edit = SetStateAction<Workspace | null>
type View = {
  workspace: Workspace | null
  checkpoints: Checkpoint[]
  saving: boolean
  failure: Error | null
  loadError: string | null
}
const initial: View = {
  workspace: null,
  checkpoints: [],
  saving: false,
  failure: null,
  loadError: null,
}

function createSession(render: (state: View) => void) {
  let base: WorkspaceVersion | null = null
  let pending: Draft | null = null
  let newest = 0
  let active = false
  const history = new WorkspaceHistory()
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
    (draft) => saveWorkspace(draft.workspace, draft.target, base!, draft.choice, draft.checkpoints),
    (draft, saved) => {
      if (draft.choice === 'remote') history.clear()
      if (pending !== draft) {
        if (pending && draft.checkpoints.length) {
          pending.checkpoints = pending.checkpoints.filter(
            (entry) => !draft.checkpoints.includes(entry),
          )
        }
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
          checkpoints: pending.checkpoints,
          saving: true,
          failure: error instanceof Error ? error : new Error(String(error)),
        })
    },
  )
  function edit(change: Edit, target?: string, action?: WorkspaceAction, replay = false) {
    const current = pending?.workspace ?? base?.workspace
    if (!current) return
    const next = typeof change === 'function' ? change(current) : change
    if (!next || next === current) return
    const updated =
      next.items === current.items && next.dataCards === current.dataCards ? next : pruneLayouts(next)
    if (!replay) history.record(current, updated, action)
    let checkpoints = pending?.checkpoints ?? initial.checkpoints
    if (action && action !== '撤销操作' && action !== '撤销导入') {
      const entry: Checkpoint = {
        id: crypto.randomUUID(),
        time: Date.now(),
        reason: action,
        workspace: current,
      }
      checkpoints = [...checkpoints, entry].slice(-snapshotLimit)
    }
    pending = { workspace: updated, target, checkpoints }
    render({ ...initial, workspace: updated, checkpoints, saving: true })
    queue.enqueue(pending)
  }
  return {
    edit,
    can: (direction: HistoryDirection) =>
      history.can(
        direction,
        (pending?.workspace ?? base?.workspace)?.settings.layoutLocked ?? false,
      ),
    replay(direction: HistoryDirection, target?: string) {
      const current = pending?.workspace ?? base?.workspace
      if (!current) return
      try {
        const next = history.step(current, direction)
        if (next) edit(next.workspace, target, next.reason, true)
      } catch {
        toast.error('相关内容已变化，无法执行此操作')
      }
    },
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
  const [{ workspace, loadError, failure, saving, checkpoints }, render] = useState(initial)
  const [session] = useState(() => createSession(render))
  useEffect(() => session.start(), [session])
  const draftImage = saving ? workspace?.settings.imageId : null
  useEffect(() => {
    const ids = new Set([
      draftImage,
      ...checkpoints.map((entry) => entry.workspace.settings.imageId),
    ])
    const release = [...ids].map((id) => (id ? holdDraftImage(id) : undefined))
    return () => release.forEach((unlock) => unlock?.())
  }, [draftImage, checkpoints])
  const target = connection ? cloudUploadTarget(connection) : undefined
  const setWorkspace = useCallback(
    (edit: Edit, action?: WorkspaceAction) => {
      session.edit(edit, target, action)
    },
    [target, session],
  )

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'z'
      )
        return
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input, textarea, select, [contenteditable], [role="menu"], [role="textbox"]',
        )
      )
        return
      if (
        document.querySelector(
          '.icon-editor, .settings-panel, .data-card-editor, [data-sorting="true"]',
        )
      )
        return
      const direction = event.shiftKey ? 'redo' : 'undo'
      if (!session.can(direction)) return
      event.preventDefault()
      session.replay(direction, target)
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [session, target])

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
    undo: session.can('undo') ? () => session.replay('undo', target) : undefined,
    redo: session.can('redo') ? () => session.replay('redo', target) : undefined,
  }
}
