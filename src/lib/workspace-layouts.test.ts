import { expect, it } from 'vitest'
import {
  createWorkspace,
  findShortcut,
  moveShortcut,
  removeShortcut,
  ungroupFolder,
} from './workspace'
import { pruneLayouts, restoreItem } from './workspace-layouts'

function fixture() {
  const state = createWorkspace()
  const positions = { tools: { column: 3, row: 1 }, 'widget:todo': { column: 0, row: 0 } }
  state.desktopPositions = positions
  state.desktopOrder = ['tools', 'github', 'widget:todo']
  state.settings.showWidgets = false
  state.gridLayouts = {
    desktop: { '6x3': positions, '12x4': { tools: { column: 8, row: 3 } } },
    'folder:tools': { '5x3': { mdn: { column: 0, row: 1 } } },
  }
  state.iconSizes = { github: '2x1', tools: '4x2', mdn: '1x2' }
  return state
}

it('删除分组清除所有尺寸的残留坐标、子图标尺寸，撤销恢复原顺序和隐藏组件', () => {
  const state = fixture()
  const deleted = pruneLayouts({ ...state, items: removeShortcut(state.items, 'tools') })
  expect(deleted.desktopPositions).toEqual({ 'widget:todo': { column: 0, row: 0 } })
  expect(deleted.desktopOrder).toEqual(['github', 'widget:todo'])
  expect(deleted.gridLayouts.desktop['12x4']).toBeUndefined()
  expect(deleted.gridLayouts.desktop['6x3'].tools).toBeUndefined()
  expect(deleted.gridLayouts['folder:tools']).toBeUndefined()
  expect(deleted.iconSizes).toEqual({ github: '2x1' })
  expect(
    restoreItem(
      deleted,
      state,
      state.items.find((item) => item.id === 'tools')!,
    ),
  ).toEqual(state)
})

it('组内删除可原位撤销，解散分组或移动图标仅清除失效坐标', () => {
  const state = fixture()
  const deleted = pruneLayouts({ ...state, items: removeShortcut(state.items, 'mdn') })
  expect(deleted.iconSizes.mdn).toBeUndefined()
  expect(restoreItem(deleted, state, findShortcut(state.items, 'mdn')!)).toEqual(state)
  const ungrouped = pruneLayouts({ ...state, items: ungroupFolder(state.items, 'tools') })
  expect(ungrouped.gridLayouts['folder:tools']).toBeUndefined()
  expect(ungrouped.iconSizes.mdn).toBe('1x2')
  const moved = pruneLayouts({ ...state, items: moveShortcut(state.items, 'mdn', null) })
  expect(moved.gridLayouts['folder:tools']).toBeUndefined()
  expect(moved.iconSizes.mdn).toBe('1x2')
  expect(pruneLayouts(moved)).toBe(moved)
})
