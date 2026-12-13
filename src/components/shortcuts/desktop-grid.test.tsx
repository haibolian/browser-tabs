// @vitest-environment jsdom
import { createRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast, type Action } from 'sonner'
import { DesktopGrid } from './desktop-grid'
import { ShortcutDnd } from './shortcut-dnd'
import { Shortcuts, type ShortcutCommands } from './shortcuts'
import { useWorkspace } from '@/hooks/use-workspace'
import { CLOUD_SERVER_URL } from '@/lib/cloud-server'
import { cloudUploadTarget, type CloudConnection } from '@/lib/cloud-api'
import { loadWorkspace, saveWorkspace } from '@/lib/storage'
import { createWorkspace, findShortcut, type Workspace } from '@/lib/workspace'

vi.mock('@/lib/storage', () => ({
  loadWorkspace: vi.fn(),
  saveWorkspace: vi.fn(),
  subscribeWorkspace: () => () => {},
}))
vi.mock('sonner', () => ({ toast: vi.fn() }))

let resizeViewport: (width: number, height: number) => void

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(node: Element) {
        if (node.classList.contains('slot-viewport')) {
          resizeViewport = (width, height) =>
            this.callback(
              [{ contentRect: new DOMRect(0, 0, width, height) } as ResizeObserverEntry],
              this,
            )
        }
      }
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 360,
    bottom: 200,
    width: 360,
    height: 200,
    toJSON() {},
  }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const connection: CloudConnection = {
  baseUrl: CLOUD_SERVER_URL,
  session: {
    token: 'session',
    expiresAt: Date.now() + 60_000,
    user: { id: 'user', githubId: '123', login: 'test' },
  },
}

async function renderSavedDesktop(saved: Workspace) {
  const commands = createRef<ShortcutCommands>()
  vi.mocked(loadWorkspace).mockResolvedValue({ workspace: saved, revision: 1 })
  vi.mocked(saveWorkspace).mockImplementation(async (workspace, _, base) => ({
    workspace,
    revision: base.revision + 1,
  }))
  function Desktop() {
    const { workspace, setWorkspace } = useWorkspace(connection)
    if (!workspace) return null
    return (
      <Shortcuts
        workspace={workspace}
        update={(edit, action) => setWorkspace((current) => current && edit(current), action)}
        commandsRef={commands}
        widgets={[]}
      />
    )
  }
  vi.useFakeTimers()
  await act(async () => {
    render(<Desktop />)
  })
  return commands
}

it('连续改变宽高、停顿、还原均不保存；整理后继续缩放只保存整理时的网格', async () => {
  const saved = createWorkspace()
  saved.settings.showWidgets = false
  saved.gridLayouts.desktop = { '8x4': { github: { column: 7, row: 3 } } }
  const commands = await renderSavedDesktop(saved)
  const grid = screen.getByLabelText('桌面图标与小组件')
  const resize = async (width: number, height: number) => {
    act(() => resizeViewport(width, height))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(32)
    })
    return grid.dataset.layoutKey!
  }
  const github = () => grid.querySelector<HTMLElement>('[data-grid-id="github"]')?.style.translate
  expect(await resize(720, 360)).toBe('8x4')
  expect(github()).toBe('630px 270px')
  const grids = new Set<string>()
  for (let i = 0; i < 18; i++) grids.add(await resize(714 - i * 30, 400 - i * 15))
  expect(grids.size).toBeGreaterThan(6)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000)
    window.dispatchEvent(new Event('pagehide'))
  })
  expect(await resize(0, 0)).toBe('1x1')
  expect(await resize(720, 360)).toBe('8x4')
  expect(github()).toBe('630px 270px')
  expect(saveWorkspace).not.toHaveBeenCalled()
  expect(await resize(450, 270)).toBe('5x3')
  act(() => commands.current!.arrange('compact'))
  await resize(680, 460)
  await resize(720, 360)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500)
  })
  expect(saveWorkspace).toHaveBeenCalledTimes(1)
  const [snapshot, target] = vi.mocked(saveWorkspace).mock.calls[0]
  expect(target).toBe(cloudUploadTarget(connection))
  expect(snapshot.gridLayouts.desktop).toEqual({
    ...saved.gridLayouts.desktop,
    '5x3': expect.objectContaining({ github: { column: 0, row: 0 } }),
  })
})

it('仅保留当前布局可清除旧缩放记录，撤销后恢复全部原坐标', async () => {
  const saved = createWorkspace()
  saved.settings.showWidgets = false
  saved.gridLayouts = {
    desktop: {
      '8x4': { github: { column: 7, row: 3 } },
      '4x2': { github: { column: 3, row: 1 } },
      '1x1': { github: { column: 0, row: 12 } },
    },
    'folder:tools': { '3x2': { mdn: { column: 0, row: 0 } } },
  }
  const commands = await renderSavedDesktop(saved)
  act(() => commands.current!.arrange('keep-current'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  const [snapshot] = vi.mocked(saveWorkspace).mock.calls[0]
  expect(vi.mocked(saveWorkspace).mock.calls[0][4]).toEqual([
    expect.objectContaining({ reason: '清除其他布局', workspace: saved }),
  ])
  expect(snapshot.gridLayouts.desktop).toEqual({
    '4x2': expect.objectContaining({ github: { column: 3, row: 1 } }),
  })
  expect(Object.keys(snapshot.gridLayouts.desktop['4x2'])).toHaveLength(saved.items.length)
  expect(snapshot.gridLayouts['folder:tools']).toEqual(saved.gridLayouts['folder:tools'])
  const action = vi.mocked(toast).mock.calls[0][1]?.action as Action
  render(<button onClick={action.onClick}>{action.label}</button>)
  fireEvent.click(screen.getByRole('button', { name: '撤销' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(saveWorkspace).toHaveBeenLastCalledWith(
    saved,
    cloudUploadTarget(connection),
    expect.objectContaining({ revision: 2 }),
    undefined,
    [],
  )
})

function Grid() {
  const [workspace, update] = useState<Workspace>(() => {
    const state = createWorkspace()
    const base = findShortcut(state.items, 'github')!
    return {
      ...state,
      items: Array.from({ length: 80 }, (_, i) => ({
        ...base,
        id: `site-${i}`,
        title: `网站${i}`,
      })),
    }
  })
  return (
    <ShortcutDnd workspace={workspace} update={update}>
      <DesktopGrid
        items={workspace.items}
        workspace={workspace}
        onAdd={() => {}}
        onPositionsChange={() => {}}
        onIconSizeChange={() => {}}
        onOpenFolder={() => {}}
        onEdit={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
        onUngroup={() => {}}
      />
    </ShortcutDnd>
  )
}

it('80 个网站只挂载当前页，翻页后卸载前一页并恢复当前页链接', async () => {
  render(<Grid />)
  await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(8))
  expect(screen.queryByRole('link', { name: '打开网站：网站8' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(screen.queryByRole('link', { name: '打开网站：网站0' })).toBeNull()
  expect(screen.getByRole('link', { name: '打开网站：网站8' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '上一页' }))
  expect(screen.getByRole('link', { name: '打开网站：网站0' })).toBeTruthy()
})

it('键盘拖拽跨页时保留来源，取消后回到原页和原位', async () => {
  render(<Grid />)
  const source = screen.getByRole('link', { name: '打开网站：网站0' })
  source.focus()
  fireEvent.keyDown(source, { key: ' ', code: 'Space' })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  fireEvent.keyDown(window, { key: 'PageDown', code: 'PageDown' })
  await waitFor(() =>
    expect(document.querySelector('.desktop-grid')?.getAttribute('data-page')).toBe('2'),
  )
  expect(document.querySelector('[data-grid-id="site-0"]')).not.toBeNull()
  fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
  await waitFor(() =>
    expect(document.querySelector('.desktop-grid')?.getAttribute('data-page')).toBe('1'),
  )
  expect(screen.getByRole('link', { name: '打开网站：网站0' })).toBeTruthy()
})

it('悬停建组先显示两个图标的预览，取消时从浮层最后的位置回到来源', async () => {
  render(<Grid />)
  const source = screen.getByRole('link', { name: '打开网站：网站0' })
  const tile = source.closest<HTMLElement>('[data-grid-id]')!
  const animate = vi.fn()
  tile.animate = animate
  tile.getBoundingClientRect = () => new DOMRect(0, 0, 60, 60)
  tile.getClientRects = () =>
    Object.assign([tile.getBoundingClientRect()], { item: () => tile.getBoundingClientRect() })
  fireEvent.mouseDown(source, { button: 0, clientX: 30, clientY: 30 })
  fireEvent.mouseMove(document, { clientX: 50, clientY: 30 })
  fireEvent.mouseMove(document, { clientX: 120, clientY: 30 })
  await waitFor(() =>
    expect(document.querySelector('[data-grid-id="site-1"] .group-pair')).not.toBeNull(),
  )
  const overlay = document.querySelector<HTMLElement>('.shortcut-drag-overlay')!
  expect(overlay.dataset.merging).toBe('true')
  overlay.getBoundingClientRect = () => new DOMRect(90, 0, 60, 60)
  fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
  await waitFor(() => expect(document.querySelector('.group-pair')).toBeNull())
  expect(animate).toHaveBeenCalledOnce()
  expect(animate.mock.calls[0][0][0].transform).toBe('translate(90px, 0px) scale(1, 1)')
  expect(screen.getAllByRole('link')).toHaveLength(8)
})

it('空白处滚轮和横向触控板手势每次翻一页，页码可跳转，输入框和组件内滚动不翻页', () => {
  render(<Grid />)
  const grid = screen.getByLabelText('桌面图标与小组件')
  fireEvent.wheel(grid, { deltaY: 100 })
  fireEvent.wheel(grid, { deltaY: 90 })
  expect(grid.dataset.page).toBe('2')
  fireEvent.wheel(grid, { deltaX: -100 })
  expect(grid.dataset.page).toBe('1')
  fireEvent.keyDown(grid, { code: 'PageDown' })
  expect(grid.dataset.page).toBe('2')
  fireEvent.change(screen.getByRole('combobox', { name: '跳转桌面页' }), { target: { value: '5' } })
  expect(grid.dataset.page).toBe('6')
  render(
    <div className="desktop-widget">
      <input aria-label="测试输入" />
      <div data-testid="list" />
    </div>,
  )
  fireEvent.keyDown(screen.getByLabelText('测试输入'), { code: 'PageDown' })
  fireEvent.wheel(screen.getByTestId('list'), { deltaY: 90 })
  expect(grid.dataset.page).toBe('6')
})

it('布局锁定后不能键盘拖拽、改尺寸或整理，解锁后仍可使用原坐标', async () => {
  const state = createWorkspace()
  state.settings.layoutLocked = true
  const commands = await renderSavedDesktop(state)
  const source = screen.getByRole('link', { name: '打开网站：GitHub' })
  expect(source.hasAttribute('aria-roledescription')).toBe(false)
  fireEvent.keyDown(source, { key: ' ', code: 'Space' })
  expect(screen.getByLabelText('桌面图标与小组件').dataset.sorting).toBe('false')
  fireEvent.contextMenu(source)
  expect(screen.queryByRole('menuitem', { name: '布局' })).toBeNull()
  expect(screen.queryByRole('menuitem', { name: '移动到' })).toBeNull()
  act(() => commands.current!.arrange('compact'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(saveWorkspace).not.toHaveBeenCalled()
})

it('拖到网格右边缘停留后翻页，Esc 取消回到来源页且不会创建分组', async () => {
  render(<Grid />)
  const grid = screen.getByLabelText('桌面图标与小组件')
  const source = screen.getByRole('link', { name: '打开网站：网站0' })
  fireEvent.mouseDown(source, { button: 0, clientX: 20, clientY: 30 })
  fireEvent.mouseMove(document, { clientX: 50, clientY: 30 })
  fireEvent.mouseMove(document, { clientX: 351, clientY: 66 })
  await waitFor(() => expect(grid.dataset.sorting).toBe('true'))
  expect(grid.dataset.page).toBe('1')
  await waitFor(() => expect(grid.dataset.page).toBe('2'), { timeout: 1200 })
  fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
  await waitFor(() => expect(grid.dataset.page).toBe('1'))
  expect(screen.getAllByRole('link')).toHaveLength(8)
})
