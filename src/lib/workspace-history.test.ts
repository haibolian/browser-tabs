import { expect, it } from 'vitest'
import { WorkspaceHistory } from './workspace-history'
import { createWorkspace, moveShortcut, ungroupFolder } from './workspace'
import { WorkspaceConflict } from './workspace-merge'

it('撤销、重做移动和解散分组时保留后续的备忘编辑与外观偏好', () => {
  const history = new WorkspaceHistory()
  const a = createWorkspace()
  const b = { ...a, items: moveShortcut(a.items, 'github', 'tools') }
  const c = { ...b, items: ungroupFolder(b.items, 'tools') }
  history.record(a, b)
  history.record(b, c)
  const edited = {
    ...c,
    settings: { ...c.settings, showSeconds: true },
    notes: c.notes.map((note) => ({ ...note, title: '后续编辑' })),
  }
  history.record(c, edited)
  const first = history.step(edited, 'undo')!.workspace
  expect(first.items).toEqual(b.items)
  expect(first.notes).toEqual(edited.notes)
  expect(first.settings.showSeconds).toBe(true)
  const second = history.step(first, 'undo')!.workspace
  expect(second.items).toEqual(a.items)
  expect(history.step(second, 'redo')!.workspace.items).toEqual(b.items)
  expect(history.can('redo', true)).toBe(false)
  history.record(b, { ...b, iconSizes: { github: '2x1' } })
  expect(history.can('redo', false)).toBe(false)
})

it('仅保留最近30次操作，导入后清空旧历史', () => {
  const history = new WorkspaceHistory()
  let current = createWorkspace()
  for (let column = 0; column < 35; column++) {
    const next = { ...current, desktopPositions: { github: { row: 0, column } } }
    history.record(current, next)
    current = next
  }
  for (let n = 0; n < 30; n++) current = history.step(current, 'undo')!.workspace
  expect(current.desktopPositions.github.column).toBe(4)
  expect(history.can('undo', false)).toBe(false)
  history.record(current, createWorkspace(), '导入备份')
  expect(history.can('redo', false)).toBe(false)
})

it('待办和备忘删除可撤销；已由提示撤销时不会再追加相反记录', () => {
  const history = new WorkspaceHistory()
  const a = createWorkspace(),
    b = { ...a, todos: a.todos.slice(1) },
    c = { ...b, notes: b.notes.slice(1) }
  history.record(a, b)
  history.record(b, c)
  history.record(c, b, '撤销操作')
  const restored = history.step(b, 'undo')!.workspace
  expect(restored).toEqual(a)
  expect(history.step(restored, 'redo')!.workspace).toEqual(b)
  expect(history.step(b, 'redo')!.workspace).toEqual(c)
})

it('其他标签页修改同一尺寸后，不能用旧撤销记录覆盖', () => {
  const history = new WorkspaceHistory()
  const a = createWorkspace()
  history.record(a, { ...a, iconSizes: { github: '2x1' } })
  expect(() => history.step({ ...a, iconSizes: { github: '4x2' } }, 'undo')).toThrow(
    WorkspaceConflict,
  )
})
