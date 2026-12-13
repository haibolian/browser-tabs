// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App'
import { createWorkspace } from './lib/workspace'
import { loadWorkspace, saveWorkspace } from './lib/storage'

vi.mock('@/lib/storage', () => ({
  loadWorkspace: vi.fn(),
  saveWorkspace: vi.fn(),
  subscribeWorkspace: () => () => {},
}))
vi.mock('@/hooks/use-cloud-connection', () => ({
  useCloudConnection: () => ({ connection: null, error: null }),
}))

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, 1100, 460),
  )
  vi.mocked(loadWorkspace).mockResolvedValue({ workspace: createWorkspace(), revision: 1 })
  vi.mocked(saveWorkspace).mockImplementation(async (workspace, _, base) => ({
    workspace,
    revision: base.revision + 1,
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))

it('分组、待办和随手记从对应桌面单元展开，开合不触发工作区保存', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300)
  render(<App />)
  const grid = await screen.findByLabelText('桌面图标与小组件')
  expect(grid.parentElement?.classList.contains('overflow-hidden')).toBe(true)
  expect(grid.closest('main')?.classList.contains('overflow-y-auto')).toBe(true)
  for (const [name, origin] of [
    ['展开分组：开发工具', 'folder'],
    ['打开待办清单', 'widget'],
    ['打开随手记', 'widget'],
  ]) {
    await click(name)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.dataset.origin).toBe(origin)
    expect(dialog.style.getPropertyValue('--panel-from')).toContain('scale(')
    await click('关闭弹窗')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
  expect(saveWorkspace).not.toHaveBeenCalled()
})

it('待办在桌面和弹窗间共享草稿，关闭再打开也不丢失，未提交不写工作区', async () => {
  render(<App />)
  fireEvent.change(await screen.findByLabelText('添加待办'), { target: { value: '桌面输入' } })
  await click('展开待办')
  expect((await screen.findByLabelText<HTMLInputElement>('在弹窗添加待办')).value).toBe('桌面输入')
  fireEvent.change(screen.getByLabelText('在弹窗添加待办'), { target: { value: '在弹窗继续输入' } })
  await click('关闭弹窗')
  expect((await screen.findByLabelText<HTMLInputElement>('添加待办')).value).toBe('在弹窗继续输入')
  await click('展开待办')
  expect((await screen.findByLabelText<HTMLInputElement>('在弹窗添加待办')).value).toBe(
    '在弹窗继续输入',
  )
  expect(saveWorkspace).not.toHaveBeenCalled()
})

it('新建空白备忘不提交；首次输入创建一篇，重新打开定位到上次编辑的内容', async () => {
  render(<App />)
  await click('新建备忘')
  fireEvent.change(await screen.findByLabelText('备忘录标题'), { target: { value: '  ' } })
  await click('关闭弹窗')
  await screen.findByRole('button', { name: '打开随手记' })
  expect(screen.queryByText('无标题备忘')).toBeNull()
  expect(saveWorkspace).not.toHaveBeenCalled()
  await click('新建备忘')
  fireEvent.change(await screen.findByLabelText('备忘录正文'), { target: { value: '正文先写' } })
  fireEvent.change(screen.getByLabelText('备忘录标题'), { target: { value: '后加标题' } })
  await waitFor(() => expect(saveWorkspace).toHaveBeenCalledOnce())
  const saved = vi.mocked(saveWorkspace).mock.calls[0][0]
  expect(saved.notes).toHaveLength(3)
  expect(saved.notes[0]).toMatchObject({ title: '后加标题', content: '正文先写' })
  await click('关闭弹窗')
  fireEvent.click(await screen.findByRole('heading', { name: '留住一闪而过的灵感' }))
  fireEvent.change(await screen.findByLabelText('备忘录标题'), {
    target: { value: '刚修改的备忘' },
  })
  await click('关闭弹窗')
  await click('打开随手记')
  expect((await screen.findByLabelText<HTMLInputElement>('备忘录标题')).value).toBe('刚修改的备忘')
})

it('右键锁定后不再注册可拖动按钮，解锁时恢复，切换期间没有 React 警告', async () => {
  const error = vi.spyOn(console, 'error')
  render(<App />)
  const grid = await screen.findByLabelText('桌面图标与小组件')
  fireEvent.contextMenu(grid)
  fireEvent.click(await screen.findByRole('menuitem', { name: '锁定布局' }))
  await waitFor(() => expect(grid.dataset.locked).toBe('true'))
  expect(screen.queryByLabelText('拖动待办组件')).toBeNull()
  fireEvent.contextMenu(grid)
  fireEvent.click(await screen.findByRole('menuitem', { name: '解锁布局' }))
  await waitFor(() => expect(grid.dataset.locked).toBe('false'))
  expect(screen.getByLabelText('拖动待办组件')).toBeTruthy()
  expect(error).not.toHaveBeenCalled()
})
