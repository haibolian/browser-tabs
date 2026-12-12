// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useWorkspace } from './use-workspace'
import { createWorkspace } from '@/lib/workspace'
import { loadWorkspace, saveWorkspace, subscribeWorkspace } from '@/lib/storage'
import { mergeWorkspace, WorkspaceConflict, type WorkspaceVersion } from '@/lib/workspace-merge'
import { cloudUploadTarget, type CloudConnection } from '@/lib/cloud-api'
import { CLOUD_SERVER_URL } from '@/lib/cloud-server'

vi.mock('@/lib/storage', () => ({
  loadWorkspace: vi.fn(),
  saveWorkspace: vi.fn(),
  subscribeWorkspace: vi.fn(),
}))
beforeEach(() => {
  vi.mocked(subscribeWorkspace).mockReturnValue(() => {})
  vi.mocked(loadWorkspace).mockResolvedValue({ workspace: createWorkspace(), revision: 1 })
  vi.mocked(saveWorkspace).mockImplementation(async (workspace, _, base) => ({
    workspace,
    revision: base.revision + 1,
  }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('连续修改只写最新快照，保存后移除离开保护', async () => {
  const { result } = renderHook(() => useWorkspace(null))
  await waitFor(() => expect(result.current.workspace).not.toBeNull())
  await waitFor(() => expect(result.current.saving).toBe(false))
  expect(saveWorkspace).not.toHaveBeenCalled()
  vi.useFakeTimers()
  act(() => result.current.setWorkspace((state) => ({ ...state!, notes: [] })))
  act(() => result.current.setWorkspace((state) => ({ ...state!, todos: [] })))
  expect(result.current.saving).toBe(true)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250)
  })
  expect(saveWorkspace).toHaveBeenCalledTimes(1)
  expect(saveWorkspace).toHaveBeenCalledWith(
    expect.objectContaining({ notes: [], todos: [] }),
    undefined,
    expect.objectContaining({ revision: 1 }),
    undefined,
    [],
  )
  expect(result.current.saving).toBe(false)
  const leave = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(false)
})

it('读取已有工作区和切换登录状态不触发保存，编辑后才排队上传', async () => {
  const saved = createWorkspace()
  const connection: CloudConnection = {
    baseUrl: CLOUD_SERVER_URL,
    session: {
      token: 'session',
      expiresAt: Date.now() + 60_000,
      user: { id: 'user', githubId: '123', login: 'test' },
    },
  }
  vi.mocked(loadWorkspace).mockResolvedValue({ workspace: saved, revision: 1 })
  const { result, rerender } = renderHook(
    (account: CloudConnection | null) => useWorkspace(account),
    {
      initialProps: null as CloudConnection | null,
    },
  )
  await waitFor(() => expect(result.current.workspace).toBe(saved))
  expect(result.current.saving).toBe(false)
  vi.useFakeTimers()
  rerender(connection)
  rerender(null)
  rerender(connection)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500)
  })
  expect(saveWorkspace).not.toHaveBeenCalled()
  act(() => result.current.setWorkspace({ ...saved, todos: [] }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250)
  })
  expect(saveWorkspace).toHaveBeenCalledTimes(1)
  expect(saveWorkspace).toHaveBeenCalledWith(
    result.current.workspace,
    cloudUploadTarget(connection),
    { workspace: saved, revision: 1 },
    undefined,
    [],
  )
})

it('尚未保存时离开会立即提交最新修改，失败后可重试', async () => {
  const { result } = renderHook(() => useWorkspace(null))
  await waitFor(() => expect(result.current.workspace).not.toBeNull())
  await waitFor(() => expect(result.current.saving).toBe(false))
  vi.useFakeTimers()
  vi.mocked(saveWorkspace).mockRejectedValueOnce(new Error('disk full'))
  act(() => result.current.setWorkspace((state) => ({ ...state!, notes: [] })))
  const leave = new Event('beforeunload', { cancelable: true })
  await act(async () => {
    window.dispatchEvent(leave)
  })
  expect(leave.defaultPrevented).toBe(true)
  expect(result.current.saveError).toContain('disk full')
  expect(result.current.saving).toBe(true)
  await act(async () => {
    result.current.retrySave()
  })
  expect(result.current.saveError).toBeNull()
  expect(result.current.saving).toBe(false)
  expect(saveWorkspace).toHaveBeenLastCalledWith(
    expect.objectContaining({ notes: [] }),
    undefined,
    expect.objectContaining({ revision: 1 }),
    undefined,
    [],
  )
})

it('空闲时接受其他标签页通知，未保存的输入和冲突草稿不会被覆盖', async () => {
  const { result } = renderHook(() => useWorkspace(null))
  await waitFor(() => expect(result.current.workspace).not.toBeNull())
  const other = createWorkspace()
  vi.mocked(loadWorkspace).mockResolvedValue({ revision: 2, workspace: other })
  await act(async () => vi.mocked(subscribeWorkspace).mock.calls.at(-1)![0](2))
  expect(result.current.workspace).toBe(other)
  expect(saveWorkspace).not.toHaveBeenCalled()
  vi.useFakeTimers()
  vi.mocked(saveWorkspace).mockRejectedValueOnce(new WorkspaceConflict())
  act(() => result.current.setWorkspace({ ...other, notes: [] }))
  await act(async () => {
    vi.mocked(subscribeWorkspace).mock.calls.at(-1)![0](3)
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(result.current.workspace?.notes).toEqual([])
  expect(result.current.conflict).toBe(true)
  expect(result.current.saving).toBe(true)
  await act(async () => result.current.retrySave('local'))
  expect(result.current.conflict).toBe(false)
  expect(result.current.saving).toBe(false)
  expect(vi.mocked(saveWorkspace).mock.calls.at(-1)![3]).toBe('local')
})

it('并发合并尚未完成时继续输入，下一次提交保留合并结果和最新输入', async () => {
  const { result } = renderHook(() => useWorkspace(null))
  await waitFor(() => expect(result.current.workspace).not.toBeNull())
  const original = result.current.workspace!
  let finish!: (saved: WorkspaceVersion) => void
  const merged = { ...original, todos: [], settings: { ...original.settings, showSeconds: true } }
  vi.mocked(saveWorkspace)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockImplementationOnce(async (workspace, _, base) => ({
      revision: 4,
      workspace: mergeWorkspace(base.workspace, workspace, merged),
    }))
  vi.useFakeTimers()
  act(() => result.current.setWorkspace({ ...original, todos: [] }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250)
  })
  act(() => result.current.setWorkspace((state) => ({ ...state!, notes: [] })))
  await act(async () => {
    finish({ workspace: merged, revision: 3 })
    await result.current.flushWorkspace()
  })
  expect(result.current.workspace).toEqual({ ...merged, notes: [] })
  expect(result.current.saving).toBe(false)
  expect(saveWorkspace).toHaveBeenCalledTimes(2)
})

it('撤销与重做仅响应桌面快捷键，合并写入保留每次重要操作前的快照', async () => {
  const { result } = renderHook(() => useWorkspace(null))
  await waitFor(() => expect(result.current.workspace).not.toBeNull())
  vi.useFakeTimers()
  act(() =>
    result.current.setWorkspace(
      (state) => ({
        ...state!,
        gridLayouts: { desktop: { '5x2': { github: { column: 0, row: 0 } } } },
      }),
      '整理桌面',
    ),
  )
  act(() =>
    result.current.setWorkspace((state) => ({ ...state!, gridLayouts: {} }), '清除其他布局'),
  )
  const input = document.createElement('input')
  document.body.append(input)
  const key = (target: EventTarget, shiftKey = false) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'z',
        ctrlKey: true,
        shiftKey,
      }),
    )
  act(() => {
    key(input)
  })
  expect(result.current.workspace!.gridLayouts).toEqual({})
  input.remove()
  act(() => {
    key(window)
  })
  expect(result.current.workspace!.gridLayouts.desktop['5x2']).toBeTruthy()
  act(() => {
    key(window, true)
  })
  expect(result.current.workspace!.gridLayouts).toEqual({})
  await act(async () => {
    await result.current.flushWorkspace()
  })
  const checkpoints = vi.mocked(saveWorkspace).mock.calls[0][4]!
  expect(checkpoints.map((entry) => entry.reason)).toEqual([
    '整理桌面',
    '清除其他布局',
    '清除其他布局',
  ])
  expect(checkpoints[0].workspace.gridLayouts).toEqual({})
  expect(checkpoints[1].workspace.gridLayouts.desktop['5x2'].github).toEqual({ row: 0, column: 0 })
})
