import type { DesktopItem, Workspace } from './workspace'
import { dataCardGridId } from './data-card'

function keepKeys<T>(record: Record<string, T>, ids: Set<string>) {
  const keys = Object.keys(record)
  if (keys.every((key) => ids.has(key))) return record
  return Object.fromEntries(keys.filter((key) => ids.has(key)).map((key) => [key, record[key]]))
}

export function pruneLayouts(state: Workspace): Workspace {
  const desktop = new Set([
    'widget:todo',
    'widget:notes',
    ...state.dataCards.map((card) => dataCardGridId(card.id)),
  ])
  const icons = new Set<string>()
  const grids = new Map([['desktop', desktop]])
  for (const item of state.items) {
    desktop.add(item.id)
    icons.add(item.id)
    if (item.kind === 'folder') {
      const children = new Set(item.items.map((child) => child.id))
      for (const id of children) icons.add(id)
      grids.set(`folder:${item.id}`, children)
    }
  }
  const iconSizes = keepKeys(state.iconSizes, icons)
  const desktopPositions = keepKeys(state.desktopPositions, desktop)
  const desktopOrder = [...new Set(state.desktopOrder.filter((id) => desktop.has(id)))]
  let gridLayouts = keepKeys(state.gridLayouts, new Set(grids.keys()))
  for (const [grid, layouts] of Object.entries(gridLayouts)) {
    for (const [key, positions] of Object.entries(layouts)) {
      const valid = keepKeys(positions, grids.get(grid)!)
      const empty = Object.keys(valid).length === 0
      if (valid === positions && !empty) continue
      if (gridLayouts === state.gridLayouts) gridLayouts = { ...gridLayouts }
      if (gridLayouts[grid] === layouts) gridLayouts[grid] = { ...layouts }
      if (empty) delete gridLayouts[grid][key]
      else gridLayouts[grid][key] = valid
    }
    if (!Object.keys(gridLayouts[grid]).length) {
      if (gridLayouts === state.gridLayouts) gridLayouts = { ...gridLayouts }
      delete gridLayouts[grid]
    }
  }
  if (
    iconSizes === state.iconSizes &&
    desktopPositions === state.desktopPositions &&
    desktopOrder.length === state.desktopOrder.length &&
    gridLayouts === state.gridLayouts
  )
    return state
  return { ...state, iconSizes, desktopPositions, desktopOrder, gridLayouts }
}

function insert<T>(items: T[], index: number, item: T) {
  const next = [...items]
  next.splice(index < 0 ? next.length : index, 0, item)
  return next
}

// 撤销只补回被删项目，保留删除后其他项目的编辑。
export function restoreItem(state: Workspace, before: Workspace, item: DesktopItem): Workspace {
  const ids = new Set([item.id])
  if (item.kind === 'folder') for (const child of item.items) ids.add(child.id)
  if (
    state.items.some(
      (entry) =>
        ids.has(entry.id) ||
        (entry.kind === 'folder' && entry.items.some((child) => ids.has(child.id))),
    )
  )
    return state
  const parent = before.items.find(
    (entry) => entry.kind === 'folder' && entry.items.some((child) => child.id === item.id),
  )
  let items = state.items
  if (
    item.kind === 'shortcut' &&
    parent?.kind === 'folder' &&
    items.some((entry) => entry.kind === 'folder' && entry.id === parent.id)
  ) {
    const index = parent.items.findIndex((child) => child.id === item.id)
    items = items.map((entry) =>
      entry.kind === 'folder' && entry.id === parent.id
        ? { ...entry, items: insert(entry.items, index, item) }
        : entry,
    )
  } else {
    items = insert(
      items,
      before.items.findIndex((entry) => entry.id === item.id),
      item,
    )
  }
  const gridLayouts = { ...state.gridLayouts }
  for (const [grid, layouts] of Object.entries(before.gridLayouts)) {
    for (const [key, positions] of Object.entries(layouts)) {
      const restored = keepKeys(positions, ids)
      if (!Object.keys(restored).length) continue
      gridLayouts[grid] = {
        ...gridLayouts[grid],
        [key]: { ...restored, ...gridLayouts[grid]?.[key] },
      }
    }
  }
  const index = before.desktopOrder.indexOf(item.id)
  return pruneLayouts({
    ...state,
    items,
    gridLayouts,
    desktopOrder: index < 0 ? state.desktopOrder : insert(state.desktopOrder, index, item.id),
    desktopPositions: { ...keepKeys(before.desktopPositions, ids), ...state.desktopPositions },
    iconSizes: { ...keepKeys(before.iconSizes, ids), ...state.iconSizes },
  })
}
