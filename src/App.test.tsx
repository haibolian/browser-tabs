// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

it('可以添加、读取、调整尺寸和删除包含多种指标样式的数据卡片', async () => {
  Element.prototype.scrollIntoView ??= vi.fn()
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(920)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(470)
  let cpu = 42
  const requestBody = '{"metrics":"server"}'
  const fetch = vi.fn(async (_endpoint: string, request: RequestInit) => {
    if (new Headers(request.headers).get('Authorization') !== 'Bearer demo-token')
      return new Response(null, { status: 401 })
    if (request.method !== 'POST' || request.body !== requestBody)
      return new Response(null, { status: 400 })
    return new Response(
      JSON.stringify({
        data: { requests: 1284, disks: [{ used: 68, total: 100 }], usedQuota: 25, cpu },
      }),
    )
  })
  vi.stubGlobal('fetch', fetch)

  render(<App />)
  const grid = await screen.findByLabelText('桌面图标与小组件')
  fireEvent.contextMenu(grid)
  fireEvent.click(await screen.findByRole('menuitem', { name: '添加数据卡片' }))
  const editor = within(await screen.findByRole('dialog', { name: '添加数据卡片' }))
  const fill = (label: string, value: string) =>
    fireEvent.change(editor.getByLabelText(label, { exact: true }), { target: { value } })
  const choose = async (label: string, name: string | RegExp) => {
    fireEvent.keyDown(editor.getByRole('combobox', { name: label }), { key: 'ArrowDown' })
    const list = await screen.findByRole('listbox')
    expect(list.getAttribute('data-slot')).toBe('select-content')
    fireEvent.keyDown(within(list).getByRole('option', { name }), { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  }
  fill('卡片名称', '家庭服务器')
  fill('接口地址', 'https://example.com/metrics')
  expect(editor.getByRole('combobox', { name: '请求方法' }).textContent).toBe('GET')
  await choose('请求方法', 'POST')
  fill('请求体（JSON，可选）', '{"metrics":')
  fireEvent.click(editor.getByRole('button', { name: '添加请求头' }))
  fill('请求头名称 1', 'Authorization')
  fill('请求头值 1', 'Bearer demo-token')
  expect(editor.getByLabelText('请求头值 1').getAttribute('type')).toBe('password')
  fireEvent.click(editor.getByRole('button', { name: '测试接口' }))
  await editor.findByText('请求体须为有效的 JSON')
  expect(fetch).not.toHaveBeenCalled()
  fill('请求体（JSON，可选）', requestBody)
  fireEvent.click(editor.getByRole('button', { name: '测试接口' }))
  await editor.findByText('接口连接成功')
  expect(document.querySelector('.data-card-editor select, .data-card-editor datalist')).toBeNull()

  fill('名称', '今日请求')
  await choose('选择数据路径', /^data\.requests/)
  expect(editor.getByLabelText<HTMLInputElement>('数据路径').value).toBe('data.requests')
  fireEvent.click(editor.getByRole('button', { name: '添加指标' }))
  fill('名称', '磁盘空间')
  fill('数据路径', 'data.disks[0].used')
  fill('单位（可选）', 'GB')
  await choose('显示方式', '数值 + 进度条')
  await choose('上限来源', '数据路径')
  await choose('选择上限路径', /^data\.disks\[0\]\.total/)
  await choose('显示值', '剩余百分比')
  expect(editor.getByRole('progressbar', { name: '磁盘空间' }).getAttribute('aria-valuenow')).toBe(
    '32',
  )
  expect(editor.getByText('32')).toBeTruthy()

  fireEvent.click(editor.getByRole('button', { name: '添加指标' }))
  fill('名称', '剩余额度')
  fill('数据路径', 'data.usedQuota')
  await choose('显示值', '剩余百分比')
  expect(editor.getByLabelText<HTMLInputElement>('上限', { exact: true }).value).toBe('100')
  expect(editor.getByText('75')).toBeTruthy()
  expect(editor.queryByRole('progressbar', { name: '剩余额度' })).toBeNull()

  fireEvent.click(editor.getByRole('button', { name: '添加指标' }))
  fill('名称', 'CPU 使用率')
  fill('数据路径', 'data.cpu')
  fill('单位（可选）', '%')
  await choose('显示方式', '数值 + 进度环')
  fireEvent.click(editor.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() =>
    expect(vi.mocked(saveWorkspace).mock.lastCall?.[0].dataCards[0]?.title).toBe('家庭服务器'),
  )
  const card = vi.mocked(saveWorkspace).mock.lastCall![0].dataCards[0]
  expect(card.metrics.map((metric) => metric.display)).toEqual(['number', 'bar', 'number', 'ring'])
  expect(card.metrics[2]).toMatchObject({
    valueMode: 'remainingPercent',
    maximum: { source: 'fixed', value: 100 },
  })
  expect(card).toMatchObject({ method: 'POST', requestBody })
  expect(card.requestHeaders).toEqual([{ name: 'Authorization', value: 'Bearer demo-token' }])
  const heading = screen.getByRole('heading', { name: '家庭服务器' })
  expect(await screen.findByText('1,284')).toBeTruthy()
  expect(await screen.findByText('75')).toBeTruthy()
  const cpuProgress = await screen.findByRole('progressbar', { name: 'CPU 使用率' })
  expect(cpuProgress.getAttribute('aria-valuenow')).toBe('42')
  cpu = 64
  await click('刷新数据')
  await waitFor(() =>
    expect(
      screen.getByRole('progressbar', { name: 'CPU 使用率' }).getAttribute('aria-valuenow'),
    ).toBe('64'),
  )

  fireEvent.contextMenu(heading)
  fireEvent.click(await screen.findByRole('menuitem', { name: /宽幅/ }))
  await waitFor(() =>
    expect(vi.mocked(saveWorkspace).mock.lastCall![0].dataCards[0].size).toBe('4x2'),
  )
  fireEvent.contextMenu(screen.getByRole('heading', { name: '家庭服务器' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除数据卡片' }))
  await waitFor(() => expect(vi.mocked(saveWorkspace).mock.lastCall![0].dataCards).toEqual([]))
  expect(screen.queryByRole('heading', { name: '家庭服务器' })).toBeNull()
})

it('手填 Cookie 时提示改用浏览器登录态，开启后可测试和刷新数据卡片', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(920)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(470)
  const fetch = vi.fn(async (endpoint: string, request: RequestInit) => {
    if (endpoint !== 'https://example.com/metrics' || request.credentials !== 'include')
      return new Response(null, { status: 401 })
    return new Response('{"balance":46.28}')
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.contextMenu(await screen.findByLabelText('桌面图标与小组件'))
  fireEvent.click(await screen.findByRole('menuitem', { name: '添加数据卡片' }))
  const editor = within(await screen.findByRole('dialog', { name: '添加数据卡片' }))
  const fill = (label: string, value: string) =>
    fireEvent.change(editor.getByLabelText(label, { exact: true }), { target: { value } })
  fill('卡片名称', '燃气余额')
  fill('接口地址', 'https://example.com/metrics')
  const session = editor.getByRole('switch', { name: '使用浏览器登录态' })
  expect(session.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(editor.getByRole('button', { name: '添加请求头' }))
  fill('请求头名称 1', 'cookie')
  fireEvent.click(editor.getByRole('button', { name: '测试接口' }))
  expect(await editor.findByText('请删除 Cookie 请求头，并开启「使用浏览器登录态」')).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()

  fireEvent.click(editor.getByRole('button', { name: '删除请求头 1' }))
  fireEvent.click(session)
  expect(session.getAttribute('aria-checked')).toBe('true')
  fill('接口地址', 'https://another.example/metrics')
  expect(session.getAttribute('aria-checked')).toBe('false')
  fill('接口地址', 'https://example.com/metrics')
  fireEvent.click(editor.getByRole('button', { name: '测试接口' }))
  expect(await editor.findByText('接口连接成功')).toBeTruthy()
  fill('名称', '余额')
  fill('数据路径', 'balance')
  fireEvent.click(editor.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() =>
    expect(vi.mocked(saveWorkspace).mock.lastCall?.[0].dataCards[0]?.useBrowserSession).toBe(true),
  )
  expect(await screen.findByText('46.28')).toBeTruthy()
  const beforeRefresh = fetch.mock.calls.length
  await click('刷新数据')
  await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(beforeRefresh))
  expect(fetch.mock.lastCall?.[1].credentials).toBe('include')
})
