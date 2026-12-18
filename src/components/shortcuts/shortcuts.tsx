import { useCallback, useRef, useState, useImperativeHandle, type RefObject } from 'react'
import { FolderClosed, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  moveShortcut,
  removeShortcut,
  ungroupFolder,
  type DesktopItem,
  type Folder,
  type Shortcut,
  type Workspace,
  type UpdateWorkspace,
} from '@/lib/workspace'
import { folderAppearanceStyle, gridSpacing } from '@/lib/icon-appearance'
import { restoreItem } from '@/lib/workspace-layouts'
import { placeNewItem, type DesktopPoint, type PlacementControls } from '@/lib/desktop-placement'
import { sameWorkspaceValue } from '@/lib/workspace-merge'
import { dataCardGridId, type DataCard } from '@/lib/data-card'
import type { DesktopLayoutAction, GridPositions, WidgetSize } from '@/lib/desktop-layout'
import { DataCardEditor } from '@/components/widgets/data-card-editor'
import { DataCardWidget } from '@/components/widgets/data-card-widget'
import { IconGrid, type DesktopWidget, type ReadDesktopLayout } from './icon-grid'
import { ShortcutEditor } from './shortcut-editor'
import { FolderEditor } from './folder-editor'
import { ShortcutDnd } from './shortcut-dnd'
import { FolderDialogContent } from './folder-dialog'

export type ShortcutCommands = {
  addShortcut: (point?: DesktopPoint, url?: string) => void
  newFolder: (point?: DesktopPoint) => void
  addDataCard: (point?: DesktopPoint) => void
  arrange: (action: DesktopLayoutAction) => void
}

type EditorState =
  | {
      kind: 'shortcut'
      item: Shortcut | null
      parentId: string | null
      point?: DesktopPoint
      url?: string
    }
  | { kind: 'folder'; item: Folder | null; point?: DesktopPoint }
  | { kind: 'data-card'; item: DataCard | null; point?: DesktopPoint }
  | null

export function Shortcuts({
  workspace,
  update,
  widgets,
  commandsRef,
}: {
  workspace: Workspace
  update: UpdateWorkspace
  widgets: DesktopWidget[]
  commandsRef: RefObject<ShortcutCommands | null>
}) {
  const arrangeRef = useRef<ReadDesktopLayout | null>(null)
  const placementRef = useRef<PlacementControls | null>(null)
  const locked = workspace.settings.layoutLocked
  const { size, maxWidth } = workspace.settings.icons
  const { rowStep, labelHeight } = gridSpacing(workspace.settings.icons)
  // 组件至少占两行，另留出名称、视口内边距和分页栏。
  const hasWidgets =
    widgets.length > 0 || (workspace.settings.showWidgets && workspace.dataCards.length > 0)
  const minHeight = size + (hasWidgets ? rowStep : 0) + labelHeight + 16 + 36
  const [folderId, setFolderId] = useState<string | null>(null)
  const [folderOpen, setFolderOpen] = useState(false)
  const closeFolder = useCallback(() => setFolderOpen(false), [])
  const [editor, setEditor] = useState<EditorState>(null)
  useImperativeHandle(
    commandsRef,
    () => ({
      addShortcut: (point, url) =>
        setEditor({ kind: 'shortcut', item: null, parentId: null, point, url }),
      newFolder: (point) => setEditor({ kind: 'folder', item: null, point }),
      addDataCard: (point) => setEditor({ kind: 'data-card', item: null, point }),
      arrange: (action) => {
        if (locked) return
        const layout = arrangeRef.current?.(action)
        if (!layout) return
        const previous = workspace.gridLayouts.desktop
        const desktop = {
          ...(action === 'compact' ? previous : {}),
          [layout.key]: layout.positions,
        }
        if (sameWorkspaceValue(previous, desktop)) return
        update(
          (state) => ({ ...state, gridLayouts: { ...state.gridLayouts, desktop } }),
          action === 'compact' ? '整理桌面' : '清除其他布局',
        )
        toast(action === 'compact' ? '桌面已整理' : '已清除其他尺寸的桌面布局', {
          action: {
            label: '撤销',
            onClick: () =>
              update((state) => {
                if (
                  state.settings.layoutLocked ||
                  !sameWorkspaceValue(state.gridLayouts.desktop, desktop)
                )
                  return state
                const gridLayouts = { ...state.gridLayouts }
                if (previous) gridLayouts.desktop = previous
                else delete gridLayouts.desktop
                return { ...state, gridLayouts }
              }, '撤销操作'),
          },
        })
      },
    }),
    [update, workspace.gridLayouts.desktop, locked],
  )
  const folder = workspace.items.find(
    (item): item is Folder => item.id === folderId && item.kind === 'folder',
  )

  function move(id: string, target: string | null) {
    if (locked) return
    update((state) => ({ ...state, items: moveShortcut(state.items, id, target) }))
    toast(target ? '已收进分组' : '已移回桌面')
  }
  function edit(item: DesktopItem) {
    const parent = workspace.items.find(
      (entry) => entry.kind === 'folder' && entry.items.some((child) => child.id === item.id),
    )
    setEditor(
      item.kind === 'folder'
        ? { kind: 'folder', item }
        : { kind: 'shortcut', item, parentId: parent?.id ?? null },
    )
  }
  function remove(item: DesktopItem) {
    update(
      (state) => ({ ...state, items: removeShortcut(state.items, item.id) }),
      item.kind === 'folder' && item.items.length ? '删除分组' : undefined,
    )
    toast(
      item.kind === 'folder'
        ? `「${item.title}」及其中 ${item.items.length} 个网站已删除`
        : `「${item.title}」已删除`,
      {
        action: {
          label: '撤销',
          onClick: () => update((state) => restoreItem(state, workspace, item), '撤销操作'),
        },
      },
    )
  }
  function ungroup(id: string) {
    if (locked) return
    update((state) => ({ ...state, items: ungroupFolder(state.items, id) }))
    setFolderOpen(false)
    toast('分组已解散，网站已移回桌面')
  }
  const handlers = {
    workspace,
    locked,
    onMove: move,
    onEdit: edit,
    onDelete: remove,
    onUngroup: ungroup,
    onOpenFolder: (id: string) => {
      setFolderId(id)
      setFolderOpen(true)
    },
  }

  const updateEditor: UpdateWorkspace = (change) => {
    const controls = placementRef.current
    const target = !editor?.item && controls?.target(editor?.point)
    let reveal: number | undefined
    update((state) => {
      const next = change(state)
      if (!target) return next
      const result = placeNewItem(state, next, target)
      reveal = result?.page
      return result?.workspace ?? next
    })
    if (reveal !== undefined) controls?.reveal(reveal)
  }

  function saveDataCard(original: DataCard | null, card: DataCard) {
    updateEditor((state) => {
      if (!original) return { ...state, dataCards: [...state.dataCards, card] }
      const current = state.dataCards.find(({ id }) => id === original.id)
      if (!current || !sameWorkspaceValue({ ...current, size: original.size }, original))
        throw new Error('此数据卡片已在其他标签页修改，请重新打开编辑器')
      const next = { ...card, size: current.size }
      if (sameWorkspaceValue(current, next)) return state
      return {
        ...state,
        dataCards: state.dataCards.map((item) => (item.id === card.id ? next : item)),
      }
    })
  }

  function removeDataCard(card: DataCard) {
    update((state) => ({
      ...state,
      dataCards: state.dataCards.filter(({ id }) => id !== card.id),
    }))
    toast(`「${card.title}」已删除`)
  }

  const dataWidgets = workspace.settings.showWidgets
    ? workspace.dataCards.map((card) => {
        const editCard = () => setEditor({ kind: 'data-card', item: card })
        return {
          id: dataCardGridId(card.id),
          label: card.title,
          size: card.size,
          content: <DataCardWidget card={card} onEdit={editCard} />,
          onEdit: editCard,
          onRemove: () => removeDataCard(card),
        }
      })
    : []

  function resizeWidget(id: string, size: WidgetSize, key: string, positions: GridPositions) {
    update((state) => {
      if (state.settings.layoutLocked) return state
      const next = withLayout(state, 'desktop', key, positions)
      if (id === 'widget:todo' || id === 'widget:notes') {
        const sizeKey = id === 'widget:todo' ? 'todo' : 'notes'
        return { ...next, widgetSizes: { ...next.widgetSizes, [sizeKey]: size } }
      }
      if (!state.dataCards.some((card) => dataCardGridId(card.id) === id)) return state
      return {
        ...next,
        dataCards: state.dataCards.map((card) =>
          dataCardGridId(card.id) === id ? { ...card, size } : card,
        ),
      }
    })
  }

  function saveLayout(gridId: string, key: string, positions: GridPositions) {
    update((state) => {
      const next = withLayout(state, gridId, key, positions)
      if (gridId === 'desktop') return next
      return {
        ...next,
        items: next.items.map((item) =>
          item.kind === 'folder' && `folder:${item.id}` === gridId
            ? {
                ...item,
                items: [...item.items].sort(
                  (a, b) =>
                    (positions[a.id]?.row ?? 0) - (positions[b.id]?.row ?? 0) ||
                    (positions[a.id]?.column ?? 0) - (positions[b.id]?.column ?? 0),
                ),
              }
            : item,
        ),
      }
    })
  }

  function withLayout(
    state: Workspace,
    gridId: string,
    key: string,
    positions: GridPositions,
  ): Workspace {
    return {
      ...state,
      gridLayouts: {
        ...state.gridLayouts,
        [gridId]: { ...state.gridLayouts[gridId], [key]: positions },
      },
    }
  }

  return (
    <ShortcutDnd workspace={workspace} update={update}>
      <section
        id="shortcuts"
        className="mx-auto flex min-h-0 w-full flex-1 flex-col"
        style={{ maxWidth, minHeight }}
        aria-label="网站与小组件"
      >
        <IconGrid
          {...handlers}
          items={workspace.items}
          widgets={[...widgets, ...dataWidgets]}
          arrangeRef={arrangeRef}
          placementRef={placementRef}
          onPositionsChange={(key, positions) => saveLayout('desktop', key, positions)}
          onWidgetSizeChange={resizeWidget}
          onIconSizeChange={(id, size, layoutKey, positions) =>
            update((state) => ({
              ...withLayout(state, 'desktop', layoutKey, positions),
              iconSizes: { ...state.iconSizes, [id]: size },
            }))
          }
          onAdd={() => setEditor({ kind: 'shortcut', item: null, parentId: null })}
        />
        <Dialog open={folderOpen && !!folder} onOpenChange={setFolderOpen}>
          <FolderDialogContent
            folderId={folderId}
            onDragOutside={closeFolder}
            aria-describedby={undefined}
            style={folderAppearanceStyle(workspace.settings.icons)}
            className="folder-panel max-w-[820px] overflow-hidden bg-surface/95 px-7 py-5 text-foreground"
          >
            <DialogHeader className="mb-3 shrink-0 flex-row items-center gap-2">
              <DialogTitle className="flex min-w-0 items-center gap-2.5 text-lg">
                <FolderClosed size={20} className="shrink-0 text-muted-foreground" />
                <span className="truncate">{folder?.title}</span>
              </DialogTitle>
              {folder && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0"
                  aria-label="编辑分组"
                  onClick={() => edit(folder)}
                >
                  <Pencil className="!size-3.5" />
                </Button>
              )}
            </DialogHeader>
            {folder && (
              <IconGrid
                {...handlers}
                items={folder.items}
                folderId={folder.id}
                onPositionsChange={(key, positions) =>
                  saveLayout(`folder:${folder.id}`, key, positions)
                }
                onAdd={() => setEditor({ kind: 'shortcut', item: null, parentId: folder.id })}
                onIconSizeChange={(id, size, key, positions) =>
                  update((state) => ({
                    ...withLayout(state, `folder:${folder.id}`, key, positions),
                    iconSizes: { ...state.iconSizes, [id]: size },
                  }))
                }
              />
            )}
          </FolderDialogContent>
        </Dialog>
        {editor?.kind === 'shortcut' && (
          <ShortcutEditor
            key={editor.item?.id ?? `new-${editor.parentId}`}
            item={editor.item}
            initialParentId={editor.parentId}
            initialUrl={editor.url}
            workspace={workspace}
            onClose={() => setEditor(null)}
            update={updateEditor}
          />
        )}
        {editor?.kind === 'folder' && (
          <FolderEditor
            key={editor.item?.id ?? 'new-folder'}
            item={editor.item}
            onClose={() => setEditor(null)}
            update={updateEditor}
          />
        )}
        {editor?.kind === 'data-card' && (
          <DataCardEditor
            key={editor.item?.id ?? 'new-data-card'}
            card={editor.item}
            onClose={() => setEditor(null)}
            onSave={(card) => saveDataCard(editor.item, card)}
          />
        )}
      </section>
    </ShortcutDnd>
  )
}
