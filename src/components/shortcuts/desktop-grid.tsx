import {
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type RefObject,
} from 'react'
import { useDndMonitor, useDraggable, useDroppable, type CollisionDetection } from '@dnd-kit/core'
import { CSS, getEventCoordinates, type Transform } from '@dnd-kit/utilities'
import { useGridPaging } from './use-grid-paging'
import { useGridMotion } from './use-grid-motion'
import { duration } from '@/lib/motion'
import { motion, MotionConfigContext } from 'motion/react'
import { Check, ChevronLeft, ChevronRight, Maximize2, Pencil, Trash2 } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  arrangeDesktop,
  positionsFromLayout,
  widgetSizePresets,
  getWidgetSize,
  type PlacedEntry,
  type WidgetSize,
  type IconSize,
  getIconSize,
  iconSizePresets,
  gridLayoutKey,
  getGridTrackCount,
  gridTarget,
  type DesktopLayoutAction,
  type GridPositions,
} from '@/lib/desktop-layout'
import type { DesktopItem, Workspace } from '@/lib/workspace'
import type { PlacementControls } from '@/lib/desktop-placement'
import { gridSpacing } from '@/lib/icon-appearance'
import { SiteTile, type TileHandlers } from './site-tile'
import { WidgetDragContext } from '@/components/widgets/widget-drag-context'
import { ActionVisual } from './action-visual'
import {
  compactFolderLayout,
  desktopGridLayout,
  reorderFolder,
  type GridDrop,
  type ShortcutDrop,
} from '@/lib/shortcut-drag'
import { useShortcutDrag, type TargetDragData } from './shortcut-drag-context'

type TilePosition = { left: number; top: number; width: number; height: number; hidden?: boolean }

function useDragClickGuard(isDragging: boolean) {
  const dragged = useRef(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = isDragging
    if (isDragging) dragged.current = true
  }, [isDragging])
  useEffect(() => {
    const reset = () => {
      dragged.current = false
    }
    const keyDown = () => {
      if (!active.current) reset()
    }
    const click = (event: MouseEvent) => {
      if (!dragged.current) return
      event.preventDefault()
      event.stopPropagation()
      dragged.current = false
    }
    // Cancel the link default before dnd-kit stops click propagation at the document.
    window.addEventListener('click', click, true)
    window.addEventListener('pointerdown', reset, true)
    window.addEventListener('keydown', keyDown, true)
    return () => {
      window.removeEventListener('click', click, true)
      window.removeEventListener('pointerdown', reset, true)
      window.removeEventListener('keydown', keyDown, true)
    }
  }, [])
}

function draggableStyle(
  position: TilePosition,
  dragging: boolean,
  isDragging: boolean,
  transform: Transform | null,
): CSSProperties {
  return {
    left: 0,
    top: 0,
    translate: `${position.left}px ${position.top}px`,
    width: position.width,
    height: position.height,
    display: position.hidden ? 'none' : undefined,
    transform: dragging && isDragging ? CSS.Translate.toString(transform) : undefined,
    zIndex: dragging && isDragging ? 50 : undefined,
  }
}

export type DesktopWidget = {
  id: string
  label: string
  size: WidgetSize
  content: ReactNode
  onEdit?: () => void
  onRemove?: () => void
}

function CellTarget({ id, drop, style }: { id: string; drop: GridDrop; style: CSSProperties }) {
  const { setNodeRef } = useDroppable({
    id,
    data: { drop },
  })
  return (
    <div
      ref={setNodeRef}
      style={style}
      className="slot-cell pointer-events-none absolute rounded-xl"
      aria-hidden
    />
  )
}

function DraggableSite({
  item,
  position,
  workspace,
  handlers,
  dragging,
  folderId,
  onResize,
  dropTarget,
}: {
  item: DesktopItem
  position: TilePosition
  workspace: Workspace
  handlers: TileHandlers
  dragging: boolean
  folderId?: string
  onResize: (size: IconSize) => void
  dropTarget: ShortcutDrop
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `grid:${folderId ?? 'desktop'}:${item.id}`,
    disabled: workspace.settings.layoutLocked,
    data: { item, folderId: folderId ?? null },
  })
  const drop = useDroppable({
    id: `target:${folderId ?? 'desktop'}:${item.id}`,
    data: { drop: dropTarget },
    disabled: !!folderId || position.hidden,
  })
  const { activeItem, readyId } = useShortcutDrag()
  const hiddenSource = activeItem?.id === item.id
  return (
    <div
      ref={(node) => {
        setNodeRef(node)
        drop.setNodeRef(node)
      }}
      data-grid-id={item.id}
      data-dragging={dragging && isDragging}
      style={{
        ...draggableStyle(position, dragging, false, null),
        opacity: hiddenSource ? 0 : 1,
        pointerEvents: hiddenSource ? 'none' : undefined,
      }}
      className="absolute min-w-0"
    >
      <SiteTile
        {...handlers}
        item={item}
        folders={workspace.items.filter((entry) => entry.kind === 'folder')}
        currentFolderId={folderId ?? null}
        openInNewTab={workspace.settings.openInNewTab}
        drag={workspace.settings.layoutLocked ? undefined : { attributes, listeners }}
        pendingGroup={drop.isOver && item.kind === 'shortcut' && readyId !== item.id}
        merging={
          drop.isOver &&
          item.kind === 'shortcut' &&
          readyId === item.id &&
          activeItem?.kind === 'shortcut'
            ? activeItem
            : undefined
        }
        isOver={drop.isOver && (item.kind === 'folder' || readyId === item.id)}
        size={folderId ? '1x1' : getIconSize(item.id, item.kind, workspace.iconSizes).id}
        onResize={onResize}
        appearance={workspace.settings.icons}
      />
    </div>
  )
}

function DraggableWidget({
  locked,
  widget,
  position,
  dragging,
  onResize,
}: {
  widget: DesktopWidget
  locked: boolean
  position: TilePosition
  dragging: boolean
  onResize: (size: WidgetSize) => void
}) {
  const { attributes, listeners, setNodeRef, isDragging, transform } = useDraggable({
    id: widget.id,
    disabled: locked,
  })
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={locked && !widget.onEdit && !widget.onRemove}>
        <div
          ref={setNodeRef}
          data-grid-id={widget.id}
          data-dragging={dragging && isDragging}
          className="desktop-widget absolute min-h-0"
          style={draggableStyle(position, dragging, isDragging, transform)}
        >
          <WidgetDragContext.Provider
            value={locked ? null : { attributes, listeners, label: widget.label }}
          >
            <div className="h-full min-h-0">{widget.content}</div>
          </WidgetDragContext.Provider>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={`${widget.label}${widget.onEdit ? '菜单' : '尺寸菜单'}`}>
        {widget.onEdit && (
          <ContextMenuItem onAction={widget.onEdit}>
            <Pencil />
            编辑数据卡片
          </ContextMenuItem>
        )}
        {widget.onRemove && (
          <ContextMenuItem onAction={widget.onRemove}>
            <Trash2 />
            删除数据卡片
          </ContextMenuItem>
        )}
        {!locked && (widget.onEdit || widget.onRemove) && <ContextMenuSeparator />}
        {!locked &&
          widgetSizePresets.map((preset) => (
            <ContextMenuItem key={preset.id} onAction={() => onResize(preset.id)}>
              <Maximize2 />
              {preset.label}
              <span className="ml-auto pl-4 text-[10px] text-muted-foreground">
                {preset.columns} × {preset.rows}
              </span>
              {widget.size === preset.id && <Check className="text-primary" />}
            </ContextMenuItem>
          ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function FolderAddTile({ position, onAdd }: { position: TilePosition; onAdd: () => void }) {
  return (
    <div
      data-grid-id="action:add"
      className="absolute"
      style={draggableStyle(position, false, false, null)}
    >
      <button
        type="button"
        onClick={onAdd}
        aria-label="在分组中添加网站"
        className="site-launch relative block size-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <ActionVisual label="添加网站" />
      </button>
    </div>
  )
}

export type ReadDesktopLayout = (action: DesktopLayoutAction) => {
  key: string
  positions: GridPositions
}

export type DesktopGridProps = TileHandlers & {
  items: DesktopItem[]
  workspace: Workspace
  widgets?: DesktopWidget[]
  folderId?: string
  arrangeRef?: RefObject<ReadDesktopLayout | null>
  placementRef?: RefObject<PlacementControls | null>
  onAdd: () => void
  onPositionsChange: (key: string, positions: GridPositions) => void
  onWidgetSizeChange?: (
    id: string,
    size: WidgetSize,
    layoutKey: string,
    positions: GridPositions,
  ) => void
  onIconSizeChange: (
    id: string,
    size: IconSize,
    layoutKey: string,
    positions: GridPositions,
  ) => void
}

export function DesktopGrid({
  items,
  workspace,
  widgets = [],
  folderId,
  arrangeRef,
  placementRef,
  onAdd,
  onPositionsChange,
  onWidgetSizeChange,
  onIconSizeChange,
  ...handlers
}: DesktopGridProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const appearance = workspace.settings.icons
  const quiet =
    useContext(MotionConfigContext).reducedMotion === 'always' || workspace.settings.reducedMotion
  const drag = useShortcutDrag()
  const dragId = drag.activeItem?.id ?? drag.activeId
  const [metrics, setMetrics] = useState<{ columns: number; rows: number } | null>(null)
  const [target, setTarget] = useState<GridDrop | null>(null)
  const [pageIndex, setPageIndex] = useState(0)
  const [hoverPage, setHoverPage] = useState<number | null>(null)
  const [edge, setEdge] = useState(0)
  const startPage = useRef(0)
  const [folderAvailable, setFolderAvailable] = useState(window.innerHeight * 0.88 - 110)
  useDragClickGuard(!!dragId)
  const columnStep = appearance.size + appearance.gapX
  const { rowStep, labelHeight, gapY } = gridSpacing(appearance)
  const viewportPaddingX = Math.max(8, appearance.gapX / 2)
  const viewportPaddingY = folderId ? 16 : 8
  const columns = metrics?.columns ?? 1
  const contentRows = Math.ceil((items.length + 1) / columns)
  const contentHeight = contentRows * rowStep - gapY + labelHeight + viewportPaddingY * 2
  const folderPaged = contentHeight > folderAvailable
  const folderRows = folderPaged
    ? getGridTrackCount(
        folderAvailable - viewportPaddingY * 2 - 36,
        appearance.size,
        gapY,
        labelHeight,
      )
    : contentRows
  const rows = folderId ? folderRows : (metrics?.rows ?? 1)
  const folderHeight = Math.min(
    folderAvailable,
    folderRows * rowStep - gapY + labelHeight + viewportPaddingY * 2 + (folderPaged ? 36 : 0),
  )
  const layoutKey = gridLayoutKey(columns, rows)
  const gridId = folderId ? `folder:${folderId}` : 'desktop'
  const layout = folderId
    ? compactFolderLayout([...items.map((item) => item.id), 'action:add'], columns)
    : desktopGridLayout(workspace, columns, rows, items, widgets)
  const active = layout.find((entry) => entry.id === dragId)
  const preview =
    active && target
      ? folderId
        ? compactFolderLayout(
            [
              ...reorderFolder(
                items.map((item) => item.id),
                active.id,
                target.index,
              ),
              'action:add',
            ],
            columns,
          )
        : arrangeDesktop(
            layout,
            { ...positionsFromLayout(layout), [active.id]: target.position },
            columns,
            active.id,
            rows,
          )
      : layout
  const pageCount = Math.max(1, ...preview.map((entry) => Math.floor(entry.row / rows) + 1))
  const page = Math.min(pageIndex, pageCount - 1)
  useImperativeHandle(placementRef, () => ({
    target(point) {
      const rect = rootRef.current?.getBoundingClientRect()
      const column =
        point && rect ? Math.floor((point.x - rect.left + appearance.gapX / 2) / columnStep) : 0
      const row = point && rect ? Math.floor((point.y - rect.top + gapY / 2) / rowStep) : 0
      return {
        columns,
        rows,
        page,
        column: Math.min(columns - 1, Math.max(0, column)),
        row: Math.min(rows - 1, Math.max(0, row)),
      }
    },
    reveal: setPageIndex,
  }))

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    // 窗口可以连续缩放。只在槽位数量变化时重排，测量结果不写入工作区。
    const measure = (width: number, height: number) => {
      const columns = getGridTrackCount(width, appearance.size, appearance.gapX)
      const rows = getGridTrackCount(height, appearance.size, gapY, labelHeight)
      setMetrics((current) =>
        current?.columns === columns && current.rows === rows ? current : { columns, rows },
      )
    }
    // 弹窗展开时的 transform 不参与网格测量。
    const bounds = viewport.getBoundingClientRect()
    measure(
      (viewport.clientWidth || bounds.width) - viewportPaddingX * 2,
      (viewport.clientHeight || bounds.height) - viewportPaddingY * 2,
    )
    const observer = new ResizeObserver(([{ contentRect }]) =>
      measure(contentRect.width, contentRect.height),
    )
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [appearance.size, appearance.gapX, gapY, labelHeight, viewportPaddingX, viewportPaddingY])

  useLayoutEffect(() => {
    if (!folderId || !viewportRef.current) return
    const shell = viewportRef.current.parentElement!
    const panel = shell.closest<HTMLElement>('.folder-panel')!
    const measure = () =>
      setFolderAvailable(
        Math.max(0, window.innerHeight * 0.88 - (panel.offsetHeight - shell.offsetHeight)),
      )
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [folderId])

  useImperativeHandle(arrangeRef, () => (action: DesktopLayoutAction) => {
    if (action === 'keep-current') return { key: layoutKey, positions: positionsFromLayout(layout) }
    setPageIndex(0)
    return {
      key: layoutKey,
      positions: positionsFromLayout(arrangeDesktop(layout, {}, columns, undefined, rows)),
    }
  })

  useGridMotion({
    grid: rootRef,
    geometry: `${layoutKey}:${columnStep}:${rowStep}:${appearance.size}`,
    page,
    rows,
    entries: preview,
    position,
    dragId,
    quiet,
  })
  const turnPage = useCallback(
    (nextPage: number) => {
      setPageIndex(Math.max(0, Math.min(pageCount - 1, nextPage)))
      setTarget(null)
    },
    [pageCount],
  )
  useGridPaging({
    grid: rootRef,
    quiet,
    layoutKey,
    page,
    pageCount,
    folder: !!folderId,
    dragging: !!dragId,
    turnPage,
  })
  useEffect(() => {
    const next = hoverPage ?? page + edge
    if (!dragId || next < 0 || next >= pageCount || next === page) return
    const timer = setTimeout(() => turnPage(next), 450)
    return () => clearTimeout(timer)
  }, [dragId, hoverPage, edge, page, pageCount, turnPage])

  function cellId(column: number, row: number) {
    return `cell:${gridId}:${column}:${row}`
  }
  function gridDrop(column: number, row: number): GridDrop {
    return {
      kind: 'grid',
      folderId: folderId ?? null,
      layoutKey,
      position: { column, row },
      index: Math.min(items.length, row * columns + column),
    }
  }
  const collision: CollisionDetection = (args) => {
    const rect = rootRef.current?.getBoundingClientRect()
    if (!rect || (args.active.data.current?.item?.kind === 'folder' && folderId)) return []
    const point = args.pointerCoordinates ?? {
      x: args.collisionRect.left + args.collisionRect.width / 2,
      y: args.collisionRect.top + args.collisionRect.height / 2,
    }
    if (folderId && (point.y < rect.top || point.y > rect.bottom)) return []
    const sourceItem = args.active.data.current?.item as DesktopItem | undefined
    if (args.pointerCoordinates && !folderId && sourceItem?.kind === 'shortcut') {
      const candidate = layout.find((entry) => {
        if (Math.floor(entry.row / rows) !== page || entry.id === sourceItem.id) return false
        const item = items.find((item) => item.id === entry.id)
        if (!item) return false
        const inset = item.kind === 'shortcut' ? 0.25 : 0
        const x = rect.left + entry.column * columnStep
        const y = rect.top + (entry.row % rows) * rowStep
        const width = entry.columns * columnStep - appearance.gapX
        const height = entry.rows * rowStep - gapY
        return (
          point.x >= x + width * inset &&
          point.x <= x + width * (1 - inset) &&
          point.y >= y + height * inset &&
          point.y <= y + height * (1 - inset)
        )
      })
      if (candidate) {
        if (candidate.id === args.active.data.current?.folderId) {
          const child = args.droppableContainers.find((container) => {
            if (container.data.current?.previewFolderId !== candidate.id) return false
            const rect = args.droppableRects.get(container.id)
            return (
              rect &&
              point.x >= rect.left &&
              point.x <= rect.right &&
              point.y >= rect.top &&
              point.y <= rect.bottom
            )
          })
          if (child) return [{ id: child.id }]
        }
        return [{ id: `target:desktop:${candidate.id}` }]
      }
    }
    const current = active ?? { id: sourceItem?.id ?? '', columns: 1, rows: 1 }
    const location = folderId
      ? {
          column: Math.max(
            0,
            Math.min(
              columns - 1,
              Math.floor((point.x - rect.left + appearance.gapX / 2) / columnStep),
            ),
          ),
          row:
            page * rows +
            Math.max(0, Math.min(rows - 1, Math.floor((point.y - rect.top + gapY / 2) / rowStep))),
        }
      : gridTarget(
          (args.collisionRect.left - rect.left) / columnStep,
          (args.collisionRect.top - rect.top) / rowStep,
          current,
          columns,
          rows,
          page,
        )
    return [{ id: cellId(location.column, location.row) }]
  }
  const surface = useDroppable({
    id: `surface:${gridId}`,
    data: { kind: 'surface', folderId: folderId ?? null, collision },
  })
  function reset() {
    setTarget(null)
    setHoverPage(null)
    setEdge(0)
  }
  useDndMonitor({
    onDragStart: () => {
      startPage.current = page
    },
    onDragMove: ({ over, activatorEvent, delta }) => {
      const origin = getEventCoordinates(activatorEvent)
      const rect = viewportRef.current?.getBoundingClientRect()
      if (origin && rect && pageCount > 1) {
        const x = origin.x + delta.x,
          y = origin.y + delta.y
        const inside =
          y >= rect.top &&
          y <= rect.bottom &&
          (folderId
            ? x >= rect.left && x <= rect.right
            : !document.querySelector('.folder-panel[data-state="open"]'))
        setEdge(!inside ? 0 : x < rect.left + 22 ? -1 : x > rect.right - 22 ? 1 : 0)
      }
      const drop = (over?.data.current as TargetDragData | undefined)?.drop
      setTarget(drop?.kind === 'grid' && drop.folderId === (folderId ?? null) ? drop : null)
    },
    onDragOver: ({ over }) => {
      const drop = (over?.data.current as TargetDragData | undefined)?.drop
      setTarget(drop?.kind === 'grid' && drop.folderId === (folderId ?? null) ? drop : null)
    },
    onDragCancel: () => {
      setPageIndex(startPage.current)
      reset()
    },
    onDragEnd: ({ active: dragged, over }) => {
      if (!over || workspace.settings.layoutLocked) {
        setPageIndex(startPage.current)
        return reset()
      }
      const drop = (over?.data.current as TargetDragData | undefined)?.drop
      if (!dragged.data.current?.item || dragged.data.current.item.kind === 'folder') {
        if (active && drop?.kind === 'grid' && drop.folderId === (folderId ?? null)) {
          const next = arrangeDesktop(
            layout,
            { ...positionsFromLayout(layout), [active.id]: drop.position },
            columns,
            active.id,
            rows,
          )
          onPositionsChange(layoutKey, positionsFromLayout(next))
        }
      }
      reset()
    },
  })
  function position(entry: PlacedEntry, hidden = false): TilePosition {
    return {
      left: entry.column * columnStep,
      top: (entry.row % rows) * rowStep,
      width: entry.columns * columnStep - appearance.gapX,
      height: entry.rows * rowStep - gapY,
      hidden,
    }
  }
  function resizeWidget(widget: DesktopWidget, size: WidgetSize) {
    const preset = getWidgetSize(size)
    const resized = layout.map((entry) =>
      entry.id === widget.id ? { ...entry, columns: preset.columns, rows: preset.rows } : entry,
    )
    onWidgetSizeChange?.(
      widget.id,
      size,
      layoutKey,
      positionsFromLayout(
        arrangeDesktop(resized, positionsFromLayout(layout), columns, widget.id, rows),
      ),
    )
  }
  function resizeIcon(item: DesktopItem, size: IconSize) {
    const preset = iconSizePresets.find((entry) => entry.id === size)!
    const resized = layout.map((entry) =>
      entry.id === item.id ? { ...entry, columns: preset.columns, rows: preset.rows } : entry,
    )
    onIconSizeChange(
      item.id,
      size,
      layoutKey,
      positionsFromLayout(
        arrangeDesktop(resized, positionsFromLayout(layout), columns, item.id, rows),
      ),
    )
  }
  return (
    <div
      className={`flex min-h-0 w-full flex-col ${folderId ? 'shrink' : 'flex-1'}`}
      style={folderId ? { height: folderHeight } : undefined}
    >
      <div
        ref={(node) => {
          viewportRef.current = node
          surface.setNodeRef(node)
        }}
        className="slot-viewport min-h-0 flex-1 overflow-hidden"
        style={{ paddingInline: viewportPaddingX, paddingBlock: viewportPaddingY }}
      >
        <div
          ref={rootRef}
          className="desktop-grid relative mx-auto"
          tabIndex={folderId ? undefined : 0}
          aria-label={folderId ? '分组网站' : '桌面图标与小组件'}
          data-layout-key={layoutKey}
          data-page={page + 1}
          data-sorting={!!dragId}
          data-locked={workspace.settings.layoutLocked}
          data-folder={!!folderId}
          style={{
            width: columns * columnStep - appearance.gapX,
            height: rows * rowStep - gapY + labelHeight,
            visibility: metrics ? 'visible' : 'hidden',
          }}
        >
          {Array.from({ length: rows }, (_, row) =>
            Array.from({ length: columns }, (_, column) => (
              <CellTarget
                key={`${page}:${column}:${row}`}
                id={cellId(column, page * rows + row)}
                drop={gridDrop(column, page * rows + row)}
                style={{
                  left: column * columnStep,
                  top: row * rowStep,
                  width: appearance.size,
                  height: appearance.size,
                }}
              />
            )),
          )}
          {active && target && !folderId && (
            <motion.div
              className="pointer-events-none absolute rounded-2xl border border-primary/20 bg-primary/8"
              initial={false}
              style={{
                width: active.columns * columnStep - appearance.gapX,
                height: active.rows * rowStep - gapY,
              }}
              animate={{
                x: target.position.column * columnStep,
                y: (target.position.row % rows) * rowStep,
              }}
              transition={{
                type: 'tween',
                duration: quiet ? 0 : duration.quick / 1000,
                ease: 'easeOut',
              }}
            />
          )}
          {preview.map((entry) => {
            const source = entry.id === dragId && active ? active : entry
            const sourcePosition = position(
              source,
              entry.id !== dragId && Math.floor(entry.row / rows) !== page,
            )
            const widget = widgets.find((widget) => widget.id === entry.id)
            if (widget)
              return (
                <DraggableWidget
                  key={entry.id}
                  locked={workspace.settings.layoutLocked}
                  widget={widget}
                  position={sourcePosition}
                  dragging={!!dragId}
                  onResize={(size) => resizeWidget(widget, size)}
                />
              )
            // Keep the drag source registered while crossing a page boundary.
            if (
              Math.floor(entry.row / rows) !== page &&
              entry.id !== dragId &&
              entry.id !== drag.sourceFolderId
            )
              return null
            const item = items.find((item) => item.id === entry.id)
            if (item)
              return (
                <DraggableSite
                  key={entry.id}
                  item={item}
                  position={sourcePosition}
                  workspace={workspace}
                  handlers={handlers}
                  dragging={!!dragId}
                  folderId={folderId}
                  onResize={(size) => resizeIcon(item, size)}
                  dropTarget={{
                    kind: item.kind === 'folder' ? 'folder' : 'shortcut',
                    itemId: item.id,
                    fallback: gridDrop(
                      layout.find((source) => source.id === entry.id)!.column,
                      layout.find((source) => source.id === entry.id)!.row,
                    ),
                  }}
                />
              )
            return folderId ? (
              <FolderAddTile key={entry.id} position={sourcePosition} onAdd={onAdd} />
            ) : null
          })}
        </div>
      </div>
      {(!folderId || pageCount > 1) && (
        <div className="h-9 shrink-0">
          {pageCount > 1 && (
            <nav
              className="grid-pagination flex h-9 shrink-0 items-center justify-center gap-3"
              aria-label={folderId ? '分组分页' : '桌面分页'}
            >
              <button
                type="button"
                className="grid-page-button"
                aria-label="上一页"
                disabled={page === 0}
                onClick={() => turnPage(page - 1)}
                onPointerEnter={() => setHoverPage(page - 1)}
                onPointerLeave={() => setHoverPage(null)}
              >
                <ChevronLeft size={17} />
              </button>
              <span
                className="relative min-w-12 rounded-md text-center text-xs tabular-nums focus-within:ring-2 focus-within:ring-primary/40"
                aria-live="polite"
              >
                {page + 1} / {pageCount}
                {pageCount <= 100 ? (
                  <select
                    aria-label={folderId ? '跳转分组页' : '跳转桌面页'}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    value={page}
                    onChange={(event) => turnPage(Number(event.target.value))}
                  >
                    {Array.from({ length: pageCount }, (_, index) => (
                      <option key={index} value={index}>
                        {index + 1}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    key={page}
                    type="number"
                    min={1}
                    max={pageCount}
                    defaultValue={page + 1}
                    aria-label={folderId ? '跳转分组页' : '跳转桌面页'}
                    className="absolute inset-0 h-full w-full cursor-pointer bg-surface text-center text-foreground opacity-0 focus:opacity-100"
                    onFocus={(event) => event.currentTarget.select()}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        event.currentTarget.value &&
                        event.currentTarget.validity.valid
                      )
                        turnPage(event.currentTarget.valueAsNumber - 1)
                      if (event.key === 'Escape') event.currentTarget.blur()
                    }}
                  />
                )}
              </span>
              <button
                type="button"
                className="grid-page-button"
                aria-label="下一页"
                disabled={page + 1 >= pageCount}
                onClick={() => turnPage(page + 1)}
                onPointerEnter={() => setHoverPage(page + 1)}
                onPointerLeave={() => setHoverPage(null)}
              >
                <ChevronRight size={17} />
              </button>
            </nav>
          )}
        </div>
      )}
    </div>
  )
}
