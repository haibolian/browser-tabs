import type { Workspace, WorkspaceAction, SnapshotReason } from './workspace'
import { mergeWorkspace, sameWorkspaceValue } from './workspace-merge'

export const snapshotLimit = 10
export type Checkpoint = { id: string; time: number; reason: SnapshotReason; workspace: Workspace }
export type HistoryDirection = 'undo' | 'redo'
const layoutKeys = [
  'items',
  'dataCards',
  'desktopOrder',
  'desktopPositions',
  'gridLayouts',
  'iconSizes',
  'widgetSizes',
] as const
type Change = {
  before: Partial<Workspace>
  after: Partial<Workspace>
  layout: boolean
  reason?: SnapshotReason
}

function isReplacement(action?: WorkspaceAction) {
  return (
    action === '导入备份' ||
    action === '恢复云端备份' ||
    action === '恢复历史版本' ||
    action === '撤销导入'
  )
}

// 只记录结构操作。输入框使用浏览器的文本撤销，回退布局也不能覆盖之后的文字编辑。
export class WorkspaceHistory {
  private undo: Change[] = []
  private redo: Change[] = []

  clear() {
    this.undo = []
    this.redo = []
  }

  record(before: Workspace, after: Workspace, action?: WorkspaceAction) {
    if (isReplacement(action)) return this.clear()
    const layout = layoutKeys.some((key) => before[key] !== after[key])
    const keys: (keyof Workspace)[] = layout ? [...layoutKeys] : []
    for (const key of ['todos', 'notes'] as const) {
      if (
        before[key].length > after[key].length ||
        (action === '撤销操作' && before[key] !== after[key])
      )
        keys.push(key)
    }
    if (!keys.length) return
    const pick = (state: Workspace) => Object.fromEntries(keys.map((key) => [key, state[key]]))
    const from = pick(before),
      to = pick(after)
    if (sameWorkspaceValue(from, to)) return
    const last = this.undo.at(-1)
    if (
      action === '撤销操作' &&
      last &&
      sameWorkspaceValue(last.after, from) &&
      sameWorkspaceValue(last.before, to)
    ) {
      this.redo.push(this.undo.pop()!)
      return
    }
    this.undo.push({
      before: from,
      after: to,
      layout,
      reason: action === '撤销操作' ? undefined : action,
    })
    if (this.undo.length > 30) this.undo.shift()
    this.redo = []
  }

  can(direction: HistoryDirection, locked: boolean) {
    const entry = this[direction].at(-1)
    return !!entry && !(entry.layout && locked)
  }

  step(current: Workspace, direction: HistoryDirection) {
    const entry = this[direction].at(-1)
    if (!entry || !this.can(direction, current.settings.layoutLocked)) return null
    const undo = direction === 'undo'
    const from = undo ? entry.after : entry.before
    const to = undo ? entry.before : entry.after
    // 其他标签页可能已写入不同项目，复用保存时的三方合并，冲突时不覆盖。
    const workspace = mergeWorkspace({ ...current, ...from }, { ...current, ...to }, current)
    this[direction].pop()
    this[undo ? 'redo' : 'undo'].push(entry)
    return { workspace, reason: undo ? undefined : entry.reason }
  }
}
