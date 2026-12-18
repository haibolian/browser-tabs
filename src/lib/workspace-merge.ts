import { workspaceSchema, type Workspace } from './workspace'
import { pruneLayouts } from './workspace-layouts'
import type { DataCard } from './data-card'

function dataCardParts({ endpoint, method, requestHeaders, requestBody, useBrowserSession, ...appearance }: DataCard) {
  return { request: { endpoint, method, requestHeaders, requestBody, useBrowserSession }, appearance }
}

export type WorkspaceVersion = { workspace: Workspace; revision: number }
export type ConflictChoice = 'local' | 'remote'

export class WorkspaceConflict extends Error {
  constructor() {
    super('其他标签页也修改了相同内容，请选择保留哪一页的修改。')
  }
}

// 对象字段的插入顺序可能因备份校验而改变；数组顺序则是桌面数据的一部分。
export function sameWorkspaceValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a))
    return (
      Array.isArray(b) && a.length === b.length && a.every((v, i) => sameWorkspaceValue(v, b[i]))
    )
  if (Array.isArray(b)) return false
  const entries = Object.entries(a)
  return (
    entries.length === Object.keys(b).length &&
    entries.every(
      ([key, value]) => Object.hasOwn(b, key) && sameWorkspaceValue(value, Reflect.get(b, key)),
    )
  )
}

// 仅在版本落后时比较三份已校验的工作区。未编辑的字段始终使用数据库中的值。
export function mergeWorkspace(
  base: Workspace,
  local: Workspace,
  remote: Workspace,
  choice?: ConflictChoice,
): Workspace {
  function pick<T>(old: T, mine: T, theirs: T): T {
    if (sameWorkspaceValue(old, mine) || sameWorkspaceValue(mine, theirs)) return theirs
    if (sameWorkspaceValue(old, theirs) || choice === 'local') return mine
    if (choice === 'remote') return theirs
    throw new WorkspaceConflict()
  }
  function fields<T extends object>(old: T, mine: T, theirs: T): T {
    const keys = new Set([...Object.keys(mine), ...Object.keys(theirs)])
    const entries = []
    for (const key of keys) {
      const read = (value: T) => (Object.hasOwn(value, key) ? value[key as keyof T] : undefined)
      const value = pick(read(old), read(mine), read(theirs))
      if (value !== undefined) entries.push([key, value])
    }
    return Object.fromEntries(entries) as T
  }
  function rows<T extends { id: string }>(
    old: T[],
    mine: T[],
    theirs: T[],
    merge: (a: T, b: T, c: T) => T,
  ): T[] {
    if (sameWorkspaceValue(old, mine)) return theirs
    if (sameWorkspaceValue(old, theirs)) return mine
    const index = (list: T[]) => new Map(list.map((row) => [row.id, row]))
    const original = index(old),
      left = index(mine),
      right = index(theirs)
    const order = (list: T[]) =>
      list.map((row) => row.id).filter((id) => original.has(id) && left.has(id) && right.has(id))
    const leftOrder = order(mine),
      rightOrder = order(theirs)
    const chosen = pick(order(old), leftOrder, rightOrder)
    const localFirst =
      chosen === leftOrder ||
      (sameWorkspaceValue(leftOrder, rightOrder) && mine.some(({ id }) => !original.has(id)))
    const ids = new Set(
      localFirst ? [...left.keys(), ...right.keys()] : [...right.keys(), ...left.keys()],
    )
    const result: T[] = []
    for (const id of ids) {
      const a = original.get(id),
        b = left.get(id),
        c = right.get(id)
      const row = a && b && c ? merge(a, b, c) : pick(a, b, c)
      if (row) result.push(row)
    }
    return result
  }
  const settings = (state: Workspace) => {
    const { wallpaper, imageId, icons, ...options } = state.settings
    return { options, icons, background: { wallpaper, imageId } }
  }
  const a = settings(base),
    b = settings(local),
    c = settings(remote)
  const gridLayouts: Workspace['gridLayouts'] = {}
  for (const grid of new Set([
    ...Object.keys(local.gridLayouts),
    ...Object.keys(remote.gridLayouts),
  ])) {
    const original = base.gridLayouts[grid],
      left = local.gridLayouts[grid],
      right = remote.gridLayouts[grid]
    // 同一尺寸内的坐标需要一起避让，不能拼接两份独立排布。
    const layouts =
      left && right ? fields(original ?? {}, left, right) : pick(original, left, right)
    if (layouts) gridLayouts[grid] = layouts
  }
  const items = rows(base.items, local.items, remote.items, (old, mine, theirs) => {
    if (old.kind !== 'folder' || mine.kind !== 'folder' || theirs.kind !== 'folder')
      return pick(old, mine, theirs)
    return {
      ...theirs,
      title: pick(old.title, mine.title, theirs.title),
      color: pick(old.color, mine.color, theirs.color),
      items: rows(old.items, mine.items, theirs.items, pick),
    }
  })
  const ids = items.flatMap((item) =>
    item.kind === 'folder' ? [item.id, ...item.items.map((child) => child.id)] : [item.id],
  )
  const merged = {
    version: 1,
    items: new Set(ids).size === ids.length ? items : pick(base.items, local.items, remote.items),
    todos: rows(base.todos, local.todos, remote.todos, fields),
    notes: rows(base.notes, local.notes, remote.notes, (old, mine, theirs) => {
      const updatedAt = Math.max(mine.updatedAt, theirs.updatedAt)
      return fields(old, { ...mine, updatedAt }, { ...theirs, updatedAt })
    }),
    dataCards: rows(base.dataCards, local.dataCards, remote.dataCards, (old, mine, theirs) => {
      const a = dataCardParts(old),
        b = dataCardParts(mine),
        c = dataCardParts(theirs)
      const { endpoint, method, requestHeaders, requestBody, useBrowserSession } = pick(a.request, b.request, c.request)
      return {
        ...fields(a.appearance, b.appearance, c.appearance),
        endpoint,
        method,
        ...(requestHeaders?.length ? { requestHeaders } : {}),
        ...(requestBody !== undefined ? { requestBody } : {}),
        ...(useBrowserSession ? { useBrowserSession } : {}),
      }
    }),
    desktopOrder: pick(base.desktopOrder, local.desktopOrder, remote.desktopOrder),
    desktopPositions: fields(
      base.desktopPositions,
      local.desktopPositions,
      remote.desktopPositions,
    ),
    iconSizes: fields(base.iconSizes, local.iconSizes, remote.iconSizes),
    widgetSizes: fields(base.widgetSizes, local.widgetSizes, remote.widgetSizes),
    gridLayouts,
    settings: {
      ...fields(a.options, b.options, c.options),
      ...pick(a.background, b.background, c.background),
      icons: fields(a.icons, b.icons, c.icons),
    },
  }
  return pruneLayouts(workspaceSchema.parse(merged))
}
