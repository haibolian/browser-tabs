import { expect, it } from 'vitest'
import { nearestSpace, placeNewItem } from './desktop-placement'
import { createWorkspace, findShortcut } from './workspace'

it('第二页右键添加优先使用点击位置，不填回第一页，也不修改其他尺寸', () => {
  const before = createWorkspace()
  before.settings.showWidgets = false
  before.gridLayouts.desktop = { '8x5': { github: { row: 2, column: 1 } } }
  const added = { ...findShortcut(before.items, 'github')!, id: 'new' }
  const placed = placeNewItem(
    before,
    { ...before, items: [...before.items, added] },
    { columns: 6, rows: 3, page: 1, column: 4, row: 1 },
  )!
  expect(placed.page).toBe(1)
  expect(placed.workspace.gridLayouts.desktop['6x3'].new).toEqual({ column: 4, row: 4 })
  expect(placed.workspace.gridLayouts.desktop['8x5']).toEqual(before.gridLayouts.desktop['8x5'])
  expect(before.gridLayouts.desktop['6x3']).toBeUndefined()
})

it('分组创建时寻找能容纳全部占格的最近空位，整页放不下时再翻页', () => {
  const state = createWorkspace()
  const folder = state.items.find((item) => item.kind === 'folder')!
  const target = { columns: 4, rows: 2, page: 0, column: 1, row: 0 }
  const block = { id: 'widget:notes', columns: 2, rows: 2, row: 0, column: 0 }
  expect(nearestSpace([block], folder, state, target)).toMatchObject({ column: 2, row: 0 })
  expect(nearestSpace([{ ...block, columns: 4 }], folder, state, target)).toMatchObject({
    column: 1,
    row: 2,
  })
})
