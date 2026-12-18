import { Component, useCallback, useRef, useState, type ReactNode } from 'react'
import { MotionConfig } from 'motion/react'
import { CircleAlert, CloudOff, Feather } from 'lucide-react'
import { Toaster } from 'sonner'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Clock } from '@/components/clock'
import { SettingsDialog } from '@/components/settings-dialog'
import { Shortcuts, type ShortcutCommands } from '@/components/shortcuts/shortcuts'
import { DesktopMenu } from '@/components/shortcuts/desktop-menu'
import { NotesDialog, NotesWidget } from '@/components/widgets/notes-widget'
import { TodoDialog, TodoWidget } from '@/components/widgets/todo-widget'
import { useWorkspace } from '@/hooks/use-workspace'
import type { ConflictChoice } from '@/lib/workspace-merge'
import { useCloudConnection } from '@/hooks/use-cloud-connection'
import { useCloudUpload, type CloudUpload } from '@/hooks/use-cloud-upload'
import { CloudUploadStatus } from '@/components/cloud-upload-status'
import type { CloudConnection } from '@/lib/cloud-api'
import { createId, type Workspace, type Note, type UpdateWorkspace } from '@/lib/workspace'
import { useTheme } from '@/hooks/use-theme'
import { useWallpaper } from '@/hooks/use-wallpaper'
import { useMotionPreference } from '@/hooks/use-motion-preference'
import { cn } from '@/lib/utils'
import { iconAppearanceStyle } from '@/lib/icon-appearance'
import { PushNotifications } from '@/components/push-notifications'

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error)
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-8 text-center">
          <CircleAlert className="text-destructive" />
          <h1 className="text-lg font-medium">页面发生错误</h1>
          <p className="max-w-lg text-sm text-muted-foreground">{this.state.error.message}</p>
          <Button onClick={() => window.location.reload()}>重新加载</Button>
        </div>
      )
    return this.props.children
  }
}

function Desktop({
  workspace,
  update,
  undo,
  redo,
  saving,
  saveError,
  conflict,
  retrySave,
  cloudConnection,
  connectionError,
  cloudUpload,
}: {
  workspace: Workspace
  update: UpdateWorkspace
  undo?: () => void
  redo?: () => void
  saving: boolean
  saveError: string | null
  conflict: boolean
  retrySave: (choice?: ConflictChoice) => void
  cloudConnection: CloudConnection | null
  connectionError: string | null
  cloudUpload: CloudUpload
}) {
  const [panel, setPanel] = useState<'todo' | 'notes' | 'settings' | null>(null)
  const shortcutCommands = useRef<ShortcutCommands | null>(null)
  const resolvedTheme = useTheme(workspace.settings.theme)
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  const [draftNote, setDraftNote] = useState<Note | null>(null)
  const [todoText, setTodoText] = useState('')
  const todoDraft = { text: todoText, setText: setTodoText }
  const quiet = useMotionPreference(workspace.settings.reducedMotion)
  const { imageUrl, imageError, tone, layers, finish } = useWallpaper(
    workspace.settings,
    resolvedTheme,
    quiet,
  )
  function newNote() {
    const id = createId()
    setDraftNote({ id, title: '', content: '', updatedAt: Date.now() })
    setSelectedNoteId(id)
    setPanel('notes')
  }
  function openNote(id?: string) {
    const last = workspace.notes.find((note) => note.id === selectedNoteId)
    const latest = [...workspace.notes].sort((a, b) => b.updatedAt - a.updatedAt)[0]
    setSelectedNoteId(id ?? last?.id ?? latest?.id ?? null)
    setPanel('notes')
  }
  const widgets = workspace.settings.showWidgets
    ? [
        {
          id: 'widget:todo',
          label: '待办',
          size: workspace.widgetSizes.todo,
          content: (
            <TodoWidget
              draft={todoDraft}
              workspace={workspace}
              update={update}
              onExpand={() => setPanel('todo')}
            />
          ),
        },
        {
          id: 'widget:notes',
          label: '随手记',
          size: workspace.widgetSizes.notes,
          content: <NotesWidget notes={workspace.notes} onOpen={openNote} onNew={newNote} />,
        },
      ]
    : []

  return (
    <MotionConfig reducedMotion={quiet ? 'always' : 'never'}>
      <DesktopMenu
        onAdd={(point, url) => shortcutCommands.current?.addShortcut(point, url)}
        onNewFolder={(point) => shortcutCommands.current?.newFolder(point)}
        onAddDataCard={
          workspace.settings.showWidgets
            ? (point) => shortcutCommands.current?.addDataCard(point)
            : undefined
        }
        locked={workspace.settings.layoutLocked}
        onToggleLock={() =>
          update((state) => ({
            ...state,
            settings: { ...state.settings, layoutLocked: !state.settings.layoutLocked },
          }))
        }
        undo={undo}
        redo={redo}
        onSettings={() => setPanel('settings')}
      >
        <div
          style={iconAppearanceStyle(workspace.settings.icons)}
          className={cn('desktop relative flex h-dvh min-h-0 flex-col overflow-hidden', tone)}
        >
          {[layers.previous, layers.current].map(
            (layer) =>
              layer && (
                <div
                  key={layer.background}
                  className={cn(
                    'wallpaper pointer-events-none fixed -z-20',
                    layers.previous && layer === layers.current && 'wallpaper-enter',
                  )}
                  onAnimationEnd={layer === layers.current ? finish : undefined}
                  style={{
                    filter: workspace.settings.wallpaperBlur
                      ? `blur(${workspace.settings.wallpaperBlur}px)`
                      : undefined,
                    inset: -workspace.settings.wallpaperBlur * 2,
                    background: layer.background,
                  }}
                >
                  {layer.picture && (
                    <div
                      className="absolute inset-0 bg-black"
                      style={{ opacity: workspace.settings.imageDim / 100 }}
                    />
                  )}
                </div>
              ),
          )}
          <main
            style={{ maxWidth: Math.max(1220, workspace.settings.icons.maxWidth + 80) }}
            className="mx-auto flex min-h-0 w-full flex-1 flex-col overflow-y-auto px-10 pb-3 pt-5 max-sm:px-5"
          >
            {(saveError || imageError) && (
              <div
                role="alert"
                className="fixed inset-x-3 top-3 z-40 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/50 bg-amber-50/95 px-4 py-2.5 text-xs text-amber-900"
              >
                <span>{saveError || imageError}</span>
                {conflict ? (
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => retrySave('local')}>
                      保留本页修改
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => retrySave('remote')}>
                      采用其他页修改
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => (saveError ? retrySave() : setPanel('settings'))}
                  >
                    {saveError ? '重新保存' : '检查壁纸'}
                  </Button>
                )}
              </div>
            )}
            <Clock showSeconds={workspace.settings.showSeconds} />
            <Shortcuts
              workspace={workspace}
              update={update}
              widgets={widgets}
              commandsRef={shortcutCommands}
            />
            {cloudConnection && !saveError && !imageError && cloudUpload.state.phase !== 'idle' && (
              <div
                className={cn(
                  'fixed right-3 top-3 z-30 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2',
                  cloudUpload.state.phase === 'error'
                    ? 'rounded-xl bg-surface px-3 py-2 shadow-sm'
                    : 'pointer-events-none',
                )}
              >
                <CloudUploadStatus compact state={cloudUpload.state} />
                {cloudUpload.state.phase === 'error' && (
                  <>
                    <Button variant="ghost" size="sm" onClick={cloudUpload.retry}>
                      重试上传
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setPanel('settings')}>
                      云端备份
                    </Button>
                  </>
                )}
              </div>
            )}
          </main>
        </div>
      </DesktopMenu>
      <TodoDialog
        draft={todoDraft}
        open={panel === 'todo'}
        onOpenChange={(open) => {
          if (!open) setPanel(null)
        }}
        workspace={workspace}
        update={update}
      />
      <NotesDialog
        open={panel === 'notes'}
        draft={draftNote}
        setDraft={setDraftNote}
        onOpenChange={(open) => {
          if (!open) {
            setPanel(null)
            setDraftNote(null)
          }
        }}
        selectedId={selectedNoteId}
        onSelect={(id) => {
          setDraftNote(null)
          setSelectedNoteId(id)
        }}
        workspace={workspace}
        update={update}
        onNew={newNote}
        saving={saving}
        saveError={saveError}
      />
      <SettingsDialog
        open={panel === 'settings'}
        onOpenChange={(open) => {
          if (!open) setPanel(null)
        }}
        workspace={workspace}
        update={update}
        imageUrl={imageUrl}
        resolvedTheme={resolvedTheme}
        onArrangeDesktop={(action) => shortcutCommands.current?.arrange(action)}
        cloudConnection={cloudConnection}
        connectionError={connectionError}
        cloudUpload={cloudUpload}
      />
      <Toaster
        position="top-center"
        theme={resolvedTheme}
        toastOptions={{ className: 'blank-toast', duration: 4000 }}
        closeButton
      />
      <PushNotifications connection={cloudConnection} theme={resolvedTheme} />
    </MotionConfig>
  )
}

export default function App() {
  const { connection, error: connectionError } = useCloudConnection()
  const {
    workspace,
    setWorkspace,
    loadError,
    saveError,
    saving,
    conflict,
    retrySave,
    flushWorkspace,
    undo,
    redo,
  } = useWorkspace(connection)
  const cloudUpload = useCloudUpload(connection, flushWorkspace)
  const update: UpdateWorkspace = useCallback(
    (updater, action) => {
      setWorkspace((current) => (current ? updater(current) : current), action)
    },
    [setWorkspace],
  )
  if (loadError)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-8 text-center">
        <CloudOff size={30} className="text-primary/60" />
        <h1 className="text-lg">无法打开本地空间</h1>
        <p className="max-w-lg text-xs leading-6 text-muted-foreground">{loadError}</p>
        <Button onClick={() => window.location.reload()}>重新读取</Button>
      </div>
    )
  if (!workspace)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background">
        <Feather size={30} strokeWidth={1.2} className="animate-pulse text-primary/60" />
        <span className="text-xs tracking-[.3em] text-primary/60">加载中…</span>
      </div>
    )
  return (
    <TooltipProvider>
      <Desktop
        undo={undo}
        redo={redo}
        workspace={workspace}
        update={update}
        saving={saving}
        saveError={saveError}
        retrySave={retrySave}
        conflict={conflict}
        cloudConnection={connection}
        connectionError={connectionError}
        cloudUpload={cloudUpload}
      />
    </TooltipProvider>
  )
}
