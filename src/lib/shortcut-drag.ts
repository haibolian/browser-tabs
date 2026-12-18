import {
  arrangeDesktop,
  getIconSize,
  getWidgetSize,
  positionsFromLayout,
  responsiveGridPositions,
  type GridPosition,
  type WidgetSize,
} from './desktop-layout'
import { dataCardGridId } from './data-card'
import {
  createId,
  findShortcut,
  getDesktopOrder,
  moveShortcut,
  type Folder,
  type Workspace,
  type Shortcut,
} from './workspace'

export type GridDrop = {
  kind: 'grid'
  folderId: string | null
  layoutKey: string
  position: GridPosition
  index: number
}

export type ItemDrop = {
  kind: 'folder' | 'shortcut'
  itemId: string
  fallback: GridDrop
}

export type FolderOrderDrop = { kind: 'order'; folderId: string; index: number }
export type ShortcutDrop = GridDrop | ItemDrop | FolderOrderDrop

function desktopWidgets(state: Workspace): { id: string; size: WidgetSize }[] {
  if (!state.settings.showWidgets) return []
  return [
    { id: 'widget:todo', size: state.widgetSizes.todo },
    { id: 'widget:notes', size: state.widgetSizes.notes },
    ...state.dataCards.map(({ id, size }) => ({ id: dataCardGridId(id), size })),
  ]
}

// 显示、拖动和建组必须以同一次排布的实际落点为准，不能直接写入未经避让的投影坐标。
export function desktopGridLayout(
  state: Workspace,
  columns: number,
  rows: number,
  items = state.items,
  widgets = desktopWidgets(state),
) {
  const sizes = new Map<string, { columns: number; rows: number }>()
  for (const { id, size } of widgets) sizes.set(id, getWidgetSize(size))
  for (const item of items) sizes.set(item.id, getIconSize(item.id, item.kind, state.iconSizes))
  const entries = getDesktopOrder(state.desktopOrder, [...sizes.keys()]).map((id) => {
    const size = sizes.get(id)!
    return { id, columns: size.columns, rows: size.rows }
  })
  const saved = responsiveGridPositions(
    state.gridLayouts.desktop ?? {},
    columns,
    rows,
    state.desktopPositions,
  )
  return arrangeDesktop(entries, saved, columns, undefined, rows)
}

export function compactFolderLayout(ids: string[], columns: number) {
  return ids.map((id, index) => ({
    id,
    columns: 1,
    rows: 1,
    column: index % columns,
    row: Math.floor(index / columns),
  }))
}

export function reorderFolder(ids: string[], id: string, index: number) {
  const next = ids.filter((entry) => entry !== id)
  next.splice(Math.max(0, Math.min(index, next.length)), 0, id)
  return next
}

export function dropShortcut(state: Workspace, id: string, target: ShortcutDrop): Workspace {
  const shortcut = findShortcut(state.items, id)
  if (!shortcut) return state
  const source = state.items.find(
    (item) => item.kind === 'folder' && item.items.some((child) => child.id === id),
  )
  if (target.kind === 'folder') {
    if (source?.id === target.itemId) return state
    return { ...state, items: moveShortcut(state.items, id, target.itemId) }
  }
  if (target.kind === 'shortcut') {
    const other = state.items.find(
      (item): item is Shortcut => item.id === target.itemId && item.kind === 'shortcut',
    )
    if (!other || other.id === id) return state
    const folder: Folder = {
      id: createId(),
      kind: 'folder',
      title: '新建分组',
      color: '#82976d',
      items: [other, shortcut],
    }
    const items = moveShortcut(state.items, id, null)
      .filter((item) => item.id !== id)
      .map((item) => (item.id === other.id ? folder : item))
    const profiles = { ...state.gridLayouts.desktop }
    const { layoutKey } = target.fallback
    const [columns, rows] = layoutKey.split('x').map(Number)
    const current = positionsFromLayout(desktopGridLayout(state, columns, rows))
    if (!profiles[layoutKey]?.[other.id]) current[other.id] = target.fallback.position
    profiles[layoutKey] = current
    const desktopLayouts = Object.fromEntries(
      Object.entries(profiles).map(([key, positions]) => {
        const next = { ...positions }
        const position = next[other.id]
        delete next[id]
        delete next[other.id]
        if (position) next[folder.id] = position
        return [key, next]
      }),
    )
    return {
      ...state,
      items,
      iconSizes: { ...state.iconSizes, [folder.id]: '1x1' },
      desktopOrder: getDesktopOrder(state.desktopOrder, [
        ...desktopWidgets(state).map((widget) => widget.id),
        ...state.items.map((item) => item.id),
      ])
        .filter((entry) => entry !== id)
        .map((entry) => (entry === other.id ? folder.id : entry)),
      gridLayouts: { ...state.gridLayouts, desktop: desktopLayouts },
    }
  }
  if (target.kind === 'order' || (target.kind === 'grid' && target.folderId)) {
    const items =
      source?.id === target.folderId ? state.items : moveShortcut(state.items, id, target.folderId)
    return {
      ...state,
      items: items.map((item) => {
        if (item.kind !== 'folder' || item.id !== target.folderId) return item
        const order = reorderFolder(
          item.items.map((child) => child.id),
          id,
          target.index,
        )
        return {
          ...item,
          items: order.map((entry) => item.items.find((child) => child.id === entry)!),
        }
      }),
    }
  }
  if (target.kind !== 'grid') return state
  const items = source ? moveShortcut(state.items, id, null) : state.items
  const [columns, rows] = target.layoutKey.split('x').map(Number)
  const layout = desktopGridLayout(state, columns, rows)
  const entries = source
    ? [...layout, { ...getIconSize(id, 'shortcut', state.iconSizes), id }]
    : layout
  const positions = positionsFromLayout(
    arrangeDesktop(
      entries,
      { ...positionsFromLayout(layout), [id]: target.position },
      columns,
      id,
      rows,
    ),
  )
  return {
    ...state,
    items,
    gridLayouts: {
      ...state.gridLayouts,
      desktop: { ...state.gridLayouts.desktop, [target.layoutKey]: positions },
    },
  }
}
