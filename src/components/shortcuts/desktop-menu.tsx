import { useEffect, useRef, type ReactElement } from 'react'
import {
  ChartNoAxesColumn,
  FolderPlus,
  Plus,
  Settings2,
  Lock,
  LockOpen,
  Undo2,
  Redo2,
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { normalizeUrl } from '@/lib/workspace'
import type { DesktopPoint } from '@/lib/desktop-placement'

const interactive =
  '[data-grid-id], a, button, input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], nav, [role="alert"]'
function blank(target: EventTarget | null) {
  return target instanceof Element && !target.closest(interactive)
}
function readLink(data: DataTransfer | null) {
  if (!data || data.files.length) return
  const text = (
    data
      .getData('text/uri-list')
      .split(/\r?\n/)
      .find((line) => line && !line.startsWith('#')) || data.getData('text/plain')
  ).trim()
  if (
    !text ||
    /\s/.test(text) ||
    (!/^https?:\/\//i.test(text) && !/^[\p{L}\d.-]+\.[\p{L}]{2,}(?:[/:?#]|$)/u.test(text))
  )
    return
  try {
    return normalizeUrl(text)
  } catch {
    return
  }
}

export function DesktopMenu({
  children,
  onAdd,
  onNewFolder,
  onAddDataCard,
  onSettings,
  locked,
  onToggleLock,
  undo,
  redo,
}: {
  children: ReactElement
  onAdd: (point?: DesktopPoint, url?: string) => void
  onNewFolder: (point?: DesktopPoint) => void
  onAddDataCard?: (point?: DesktopPoint) => void
  onSettings: () => void
  locked?: boolean
  onToggleLock?: () => void
  undo?: () => void
  redo?: () => void
}) {
  const point = useRef<DesktopPoint | undefined>(undefined)
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      if (
        event.defaultPrevented ||
        !blank(event.target) ||
        document.querySelector('[role="dialog"], [role="menu"], [data-sorting="true"]')
      )
        return
      const url = readLink(event.clipboardData)
      if (!url) return
      event.preventDefault()
      onAdd(undefined, url)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [onAdd])
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onDoubleClick={(event) => {
          if (
            event.button === 0 &&
            blank(event.target) &&
            !document.querySelector('[role="dialog"]')
          )
            onAdd({ x: event.clientX, y: event.clientY })
        }}
        onDragOver={(event) => {
          if (!blank(event.target)) return
          if (
            event.dataTransfer.types.some(
              (type) => type === 'text/uri-list' || type === 'text/plain',
            )
          ) {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={(event) => {
          if (!blank(event.target)) return
          event.preventDefault()
          const url = readLink(event.dataTransfer)
          if (url) onAdd({ x: event.clientX, y: event.clientY }, url)
        }}
        onContextMenuCapture={(event) => {
          if (
            (event.target as Element).closest('input, textarea, select, [contenteditable="true"]')
          )
            event.stopPropagation()
        }}
        onContextMenu={(event) => {
          if (!blank(event.target)) event.preventDefault()
          point.current =
            event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="桌面菜单">
        <ContextMenuItem onAction={() => onAdd(point.current)}>
          <Plus />
          添加图标
        </ContextMenuItem>
        <ContextMenuItem onAction={() => onNewFolder(point.current)}>
          <FolderPlus />
          新建分组
        </ContextMenuItem>
        {onAddDataCard && (
          <ContextMenuItem onAction={() => onAddDataCard(point.current)}>
            <ChartNoAxesColumn />
            添加数据卡片
          </ContextMenuItem>
        )}
        {(undo || redo) && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem disabled={!undo} onAction={undo}>
              <Undo2 />
              撤销
            </ContextMenuItem>
            <ContextMenuItem disabled={!redo} onAction={redo}>
              <Redo2 />
              重做
            </ContextMenuItem>
          </>
        )}
        <ContextMenuSeparator />
        {onToggleLock && (
          <ContextMenuItem onAction={onToggleLock}>
            {locked ? <LockOpen /> : <Lock />}
            {locked ? '解锁布局' : '锁定布局'}
          </ContextMenuItem>
        )}
        <ContextMenuItem onAction={onSettings}>
          <Settings2 />
          设置
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
