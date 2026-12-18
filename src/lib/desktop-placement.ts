import {
  getIconSize,
  getWidgetSize,
  gridLayoutKey,
  overlaps,
  positionsFromLayout,
  type PlacedEntry,
} from './desktop-layout'
import { dataCardGridId, type DataCard } from './data-card'
import { desktopGridLayout } from './shortcut-drag'
import type { DesktopItem, Workspace } from './workspace'

export type DesktopPoint = { x: number; y: number }
export type InsertionTarget = {
  columns: number
  rows: number
  page: number
  column: number
  row: number
}
export type PlacementControls = {
  target: (point?: DesktopPoint) => InsertionTarget
  reveal: (page: number) => void
}

// 在用户指定页先找最近的完整空位，再向后翻页。已有图标与组件不参与避让。
export function nearestSpace(
  layout: PlacedEntry[],
  item: DesktopItem | DataCard,
  state: Workspace,
  target: InsertionTarget,
) {
  const icon = 'kind' in item
  const id = icon ? item.id : dataCardGridId(item.id)
  const size = icon ? getIconSize(item.id, item.kind, state.iconSizes) : getWidgetSize(item.size)
  const { columns, rows, page } = target
  const width = Math.min(size.columns, columns),
    height = Math.min(size.rows, rows)
  for (let index = page; ; index++) {
    const occupied = layout.filter((entry) => Math.floor(entry.row / rows) === index)
    let best: PlacedEntry | undefined
    let distance = Infinity
    for (let row = 0; row <= rows - height; row++)
      for (let column = 0; column <= columns - width; column++) {
        const delta = (target.row - row) ** 2 + (target.column - column) ** 2
        if (delta >= distance) continue
        const candidate = {
          id,
          columns: width,
          rows: height,
          column,
          row: index * rows + row,
        }
        if (occupied.some((other) => overlaps(candidate, other))) continue
        best = candidate
        distance = delta
      }
    if (best) return best
  }
}

export function placeNewItem(before: Workspace, after: Workspace, target: InsertionTarget) {
  const existing = new Set(before.items.map((entry) => entry.id))
  const item = after.items.find((entry) => !existing.has(entry.id))
  const previousCards = new Set(before.dataCards.map((entry) => entry.id))
  const card = after.settings.showWidgets
    ? after.dataCards.find((entry) => !previousCards.has(entry.id))
    : undefined
  const added = item ?? card
  if (!added) return null
  const { columns, rows } = target
  const layout = desktopGridLayout(before, columns, rows)
  const placed = nearestSpace(layout, added, after, target)
  const key = gridLayoutKey(columns, rows)
  const positions = {
    ...before.gridLayouts.desktop?.[key],
    ...positionsFromLayout([...layout, placed]),
  }
  const desktop = { ...after.gridLayouts.desktop, [key]: positions }
  return {
    workspace: { ...after, gridLayouts: { ...after.gridLayouts, desktop } },
    page: Math.floor(placed.row / rows),
  }
}
