import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core'
import type { Workspace, UpdateWorkspace } from '@/lib/workspace'
import { dropShortcut } from '@/lib/shortcut-drag'
import { folderAppearanceStyle, gridSpacing, iconAppearanceStyle } from '@/lib/icon-appearance'
import { ItemVisual } from './site-tile'
import { getIconSize } from '@/lib/desktop-layout'
import { duration, prefersReducedMotion } from '@/lib/motion'
import { moveTile } from './use-grid-motion'
import {
  ShortcutDragContext,
  type GridDragData,
  type ShortcutDragData,
  type TargetDragData,
} from './shortcut-drag-context'

const collisionDetection: CollisionDetection = (args) => {
  const point = args.pointerCoordinates ?? {
    x: args.collisionRect.left + args.collisionRect.width / 2,
    y: args.collisionRect.top + args.collisionRect.height / 2,
  }
  const surfaces = args.droppableContainers.filter((container) => {
    if (container.data.current?.kind !== 'surface') return false
    if (container.node.current?.closest('.folder-panel[data-state="closed"]')) return false
    const rect = container.data.current?.folderId
      ? container.node.current?.closest('.folder-panel')?.getBoundingClientRect()
      : args.droppableRects.get(container.id)
    return (
      rect &&
      point.x >= rect.left &&
      point.x <= rect.right &&
      point.y >= rect.top &&
      point.y <= rect.bottom
    )
  })
  surfaces.sort((a, b) => Number(!!b.data.current?.folderId) - Number(!!a.data.current?.folderId))
  const surface = surfaces[0]?.data.current as GridDragData | undefined
  return surface?.collision(args) ?? []
}

export function ShortcutDnd({
  workspace,
  update,
  children,
}: {
  workspace: Workspace
  update: UpdateWorkspace
  children: ReactNode
}) {
  const [active, setActive] = useState<(ShortcutDragData & { id: string }) | null>(null)
  const [readyId, setReadyId] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const candidate = useRef<string | null>(null)
  const ready = useRef<string | null>(null)
  const sourceData = useRef<ShortcutDragData>({})
  const overlay = useRef<HTMLDivElement>(null)
  const landing = useRef<{ id: string; box: DOMRect } | null>(null)
  useLayoutEffect(() => {
    const drop = landing.current
    if (active || !drop) return
    landing.current = null
    if (prefersReducedMotion()) return
    // 先让网格提交最终落点，再从拖拽浮层最后一帧移动到真实节点。
    const findTarget = (selector: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
        (tile) =>
          (tile.dataset.gridId ?? tile.dataset.previewId) === drop.id &&
          !tile.closest('.folder-panel[data-state="closed"], .leaving-tile') &&
          tile.getClientRects().length,
      )
    const destination =
      findTarget('.desktop-grid > [data-grid-id]') ??
      findTarget('.folder-preview-item[data-preview-id]')
    if (!destination) return
    const animation = moveTile(
      destination,
      drop.box,
      destination.getBoundingClientRect(),
      duration.normal,
    )
    if (!animation) return
    const stop = () => animation.cancel()
    window.addEventListener('resize', stop, { once: true })
    return () => {
      window.removeEventListener('resize', stop)
      stop()
    }
  }, [active])
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const stepX = workspace.settings.icons.size + workspace.settings.icons.gapX
  const stepY = gridSpacing(workspace.settings.icons).rowStep
  const keyboardCoordinates: KeyboardCoordinateGetter = (event, { currentCoordinates }) => {
    const delta = {
      ArrowRight: [stepX, 0],
      ArrowLeft: [-stepX, 0],
      ArrowDown: [0, stepY],
      ArrowUp: [0, -stepY],
    }[event.code]
    if (!delta) return
    event.preventDefault()
    return { x: currentCoordinates.x + delta[0], y: currentCoordinates.y + delta[1] }
  }
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 7 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      scrollBehavior: 'auto',
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  )
  function clearCandidate() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    candidate.current = null
    ready.current = null
    setReadyId(null)
  }
  function finish() {
    const source =
      overlay.current ??
      document.querySelector<HTMLElement>('.desktop-widget[data-dragging="true"] > div')
    if (source && active && !prefersReducedMotion()) {
      landing.current = { id: active.item?.id ?? active.id, box: source.getBoundingClientRect() }
    }
    clearCandidate()
    setActive(null)
    sourceData.current = {}
  }
  return (
    <ShortcutDragContext.Provider
      value={{
        activeId: active?.id ?? null,
        activeItem: active?.item ?? null,
        sourceFolderId: active?.folderId ?? null,
        readyId,
      }}
    >
      <DndContext
        sensors={sensors}
        autoScroll={false}
        collisionDetection={(args) =>
          collisionDetection({
            ...args,
            active: { ...args.active, data: { current: sourceData.current } },
          })
        }
        onDragStart={({ active }) => {
          clearCandidate()
          sourceData.current = { ...active.data.current }
          setActive({ ...sourceData.current, id: String(active.id) })
        }}
        onDragOver={({ over }) => {
          const drop = (over?.data.current as TargetDragData | undefined)?.drop
          const next = drop?.kind === 'shortcut' ? drop.itemId : null
          if (candidate.current === next) return
          clearCandidate()
          candidate.current = next
          if (next)
            timer.current = setTimeout(() => {
              ready.current = next
              setReadyId(next)
            }, duration.group)
        }}
        onDragCancel={finish}
        onDragEnd={({ active, over }) => {
          const item =
            sourceData.current.item ?? (active.data.current as ShortcutDragData | undefined)?.item
          const drop = (over?.data.current as TargetDragData | undefined)?.drop
          if (!workspace.settings.layoutLocked && item?.kind === 'shortcut' && drop) {
            const target =
              drop.kind === 'shortcut' && ready.current !== drop.itemId ? drop.fallback : drop
            update((state) =>
              state.settings.layoutLocked ? state : dropShortcut(state, item.id, target),
            )
          }
          finish()
        }}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              '按空格抓起，方向键移动，空格放下，Escape 取消。拖到网站中央停留可创建分组。',
          },
        }}
      >
        {children}
        {createPortal(
          <DragOverlay dropAnimation={null} zIndex={100}>
            {active?.item && (
              <div
                ref={overlay}
                className="shortcut-drag-overlay size-full"
                data-merging={!!readyId}
                style={{
                  ...iconAppearanceStyle(workspace.settings.icons),
                  ...(active.folderId ? folderAppearanceStyle(workspace.settings.icons) : {}),
                }}
              >
                <ItemVisual
                  item={active.item}
                  size={getIconSize(active.item.id, active.item.kind, workspace.iconSizes).id}
                  appearance={workspace.settings.icons}
                  showLabel={active.surface !== 'preview'}
                  mini={active.mini}
                />
              </div>
            )}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
    </ShortcutDragContext.Provider>
  )
}
