import 'fake-indexeddb/auto'
import { afterAll, expect, it, vi } from 'vitest'
import {
  acknowledgeCloudUpload,
  exportWorkspace,
  importWorkspace,
  loadCloudUpload,
  loadWorkspace,
  saveWorkspace as commit,
  queueManualBackup,
  cleanupImages,
  holdDraftImage,
  listSnapshots,
  loadSnapshot,
  loadImage,
  loadWallpaperImage,
  saveImage,
} from './storage'
import { createWorkspace, findShortcut, workspaceSchema, type Workspace } from './workspace'
import { WorkspaceConflict } from './workspace-merge'

async function saveWorkspace(workspace: Workspace, target?: string) {
  return commit(workspace, target, (await loadWorkspace())!)
}

// IndexedDB is exercised through its normal transaction API; only the DOM event target is supplied.
vi.stubGlobal('window', new EventTarget())
afterAll(() => vi.unstubAllGlobals())

it('同时首次打开使用同一份初始数据，未修改时无需重新读取快照', async () => {
  const [a, b] = await Promise.all([loadWorkspace(), loadWorkspace()])
  expect(a).toEqual(b)
  expect(await loadWorkspace(a!.revision)).toBeNull()
})

it('数据卡片的请求方法随工作区备份，请求头、请求体和浏览器登录态开关保存在本机', async () => {
  const workspace = createWorkspace()
  const card = {
    id: crypto.randomUUID(),
    title: '本机数据',
    endpoint: 'https://example.com/data',
    method: 'POST' as const,
    size: '2x2' as const,
    metrics: [{ id: 'value', name: '数值', path: 'value', unit: '', display: 'number' as const }],
    requestHeaders: [{ name: 'Authorization', value: 'Bearer local-only' }],
    requestBody: '{"key":"local-body"}',
    useBrowserSession: true as const,
  }
  workspace.dataCards = [card]
  const target = 'data-card-local-headers'
  await saveWorkspace(workspace, target)
  expect((await loadWorkspace())?.workspace.dataCards).toEqual([card])
  const queued = (await loadCloudUpload(target)).pending?.workspace.dataCards[0]
  expect(queued?.method).toBe('POST')
  expect(queued).not.toHaveProperty('requestHeaders')
  expect(queued).not.toHaveProperty('requestBody')
  expect(queued).not.toHaveProperty('useBrowserSession')
  const exported = await exportWorkspace(workspace)
  expect(exported).not.toContain('local-only')
  expect(exported).not.toContain('local-body')
  const imported = (await importWorkspace(exported)).workspace.dataCards[0]
  expect(imported.method).toBe('POST')
  expect(imported).not.toHaveProperty('requestHeaders')
  expect(imported).not.toHaveProperty('requestBody')
  expect(imported).not.toHaveProperty('useBrowserSession')
})

it('历史版本和工作区一起提交，保留最近十份，过期快照不再占用壁纸', async () => {
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const initial = createWorkspace()
    await saveImage('old-snapshot', new Blob(['old-wallpaper']))
    initial.settings.imageId = 'old-snapshot'
    const base = await saveWorkspace(initial)
    const current = createWorkspace()
    const first = await commit(current, undefined, base, undefined, [
      { id: 'original', time: now, reason: '导入备份', workspace: initial },
    ])
    clock.mockReturnValue(now + 120_000)
    await cleanupImages()
    const saved = await loadSnapshot('original')
    expect(saved.workspace).toEqual(initial)
    expect(await saved.image!.text()).toBe('old-wallpaper')
    expect((await loadWorkspace())!.workspace).toEqual(current)
    const checkpoints = Array.from({ length: 10 }, (_, n) => ({
      id: `version-${n}`,
      time: now + n + 1,
      reason: '整理桌面' as const,
      workspace: current,
    }))
    await commit({ ...current, todos: [] }, undefined, first, undefined, checkpoints)
    const entries = await listSnapshots()
    expect(entries).toHaveLength(10)
    expect(entries[0].id).toBe('version-9')
    await expect(loadSnapshot('original')).rejects.toThrow('已过期')
    await cleanupImages()
    await expect(loadImage('old-snapshot')).rejects.toThrow('找不到')
  } finally {
    clock.mockRestore()
  }
})

it('保存发生冲突时不留下未执行操作的快照', async () => {
  const base = await saveWorkspace(createWorkspace())
  await commit({ ...base.workspace, iconSizes: { github: '2x1' } }, undefined, base)
  const previous = await listSnapshots()
  await expect(
    commit({ ...base.workspace, iconSizes: { github: '4x2' } }, undefined, base, undefined, [
      { id: 'no-write', time: Date.now(), reason: '整理桌面', workspace: base.workspace },
    ]),
  ).rejects.toThrow(WorkspaceConflict)
  expect(await listSnapshots()).toEqual(previous)
})

it('校验改变字段顺序不产生冲突，组内排序和不同网站的修改都能保留', async () => {
  const base = await saveWorkspace(createWorkspace())
  const a = workspaceSchema.parse(base.workspace)
  const b = structuredClone(base.workspace)
  findShortcut(a.items, 'github')!.title = '甲页修改'
  findShortcut(a.items, 'mdn')!.title = '文档'
  findShortcut(b.items, 'figma')!.title = '乙页修改'
  findShortcut(b.items, 'react')!.title = '框架'
  const tools = b.items.find((item) => item.kind === 'folder')!
  tools.items.reverse()
  await commit(a, undefined, base)
  const {
    workspace: { items },
  } = await commit(b, undefined, base)
  expect(findShortcut(items, 'github')!.title).toBe('甲页修改')
  expect(findShortcut(items, 'figma')!.title).toBe('乙页修改')
  expect(findShortcut(items, 'mdn')!.title).toBe('文档')
  expect(findShortcut(items, 'react')!.title).toBe('框架')
  expect(items.find((item) => item.kind === 'folder')!.items.map(({ id }) => id)).toEqual(
    tools.items.map(({ id }) => id),
  )
})

it('两个标签页从同一版本并发提交不同待办、备忘和设置，云端队列包含合并结果', async () => {
  const base = await saveWorkspace(createWorkspace())
  const a = structuredClone(base.workspace),
    b = structuredClone(base.workspace)
  a.todos[0].done = true
  a.notes[0].content = '甲页的正文'
  a.settings.showSeconds = true
  b.todos[1].done = true
  b.notes[0].title = '乙页的标题'
  b.settings.icons.gapY = 0
  await Promise.all([commit(a, 'concurrent', base), commit(b, 'concurrent', base)])
  const result = (await loadWorkspace())!
  expect(result.workspace.todos.every((todo) => todo.done)).toBe(true)
  expect(result.workspace.notes[0]).toMatchObject({ title: '乙页的标题', content: '甲页的正文' })
  expect(result.workspace.settings.showSeconds).toBe(true)
  expect(result.workspace.settings.icons.gapY).toBe(0)
  expect((await loadCloudUpload('concurrent')).pending?.workspace).toEqual(result.workspace)
  await queueManualBackup('manual-test')
  expect((await loadCloudUpload('manual-test')).manual[0].workspace).toEqual(result.workspace)
  expect(await loadWorkspace()).toEqual(result)
})

it.each(['local', 'remote'] as const)(
  '同一字段冲突时不写入，选择 %s 后保留其他无冲突修改',
  async (choice) => {
    const base = await saveWorkspace(createWorkspace())
    const a = structuredClone(base.workspace),
      b = structuredClone(base.workspace)
    a.notes[0].content = '甲'
    a.todos[0].done = true
    b.notes[0].content = '乙'
    b.todos[1].done = true
    const target = `conflict-${choice}`
    const first = await commit(a, target, base)
    const job = await loadCloudUpload(target)
    await expect(commit(b, target, base)).rejects.toBeInstanceOf(WorkspaceConflict)
    expect(await loadWorkspace()).toEqual(first)
    expect(await loadCloudUpload(target)).toEqual(job)
    const result = await commit(b, target, base, choice)
    expect(result.workspace.notes[0].content).toBe(choice === 'local' ? '乙' : '甲')
    expect(result.workspace.todos.every((todo) => todo.done)).toBe(true)
  },
)

it('清理旧壁纸与亮度缓存时保留当前、临时上传、其他账号和手动备份引用，确认上传后可回收', async () => {
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const state = createWorkspace()
    const withImage = (imageId: string) => ({ ...state, settings: { ...state.settings, imageId } })
    for (const id of ['old', 'pending', 'manual', 'current'])
      await saveImage(id, new Blob([id]), 0.3)
    await saveWorkspace(withImage('old'))
    await saveWorkspace(withImage('pending'), 'other-image-account')
    await saveWorkspace(withImage('manual'))
    await queueManualBackup('manual-image')
    await saveWorkspace(withImage('current'))
    await cleanupImages()
    expect(await (await loadImage('old')).text()).toBe('old')
    clock.mockReturnValue(now + 120_000)
    await saveImage('uploading', new Blob(['uploading']))
    await cleanupImages()
    await expect(loadImage('old')).rejects.toThrow('找不到')
    for (const id of ['pending', 'manual', 'current', 'uploading'])
      expect(await (await loadImage(id)).text()).toBe(id)
    const summary = {
      id: 'ok',
      createdAt: now,
      updatedAt: now,
      bytes: 1,
      todos: 0,
      notes: 0,
      sites: 0,
    }
    await acknowledgeCloudUpload(
      'manual-image',
      (await loadCloudUpload('manual-image')).manual[0],
      summary,
    )
    await cleanupImages()
    await expect(loadImage('manual')).rejects.toThrow('找不到')
    expect((await loadWallpaperImage('current')).brightness).toBe(0.3)
    await saveWorkspace(createWorkspace())
  } finally {
    clock.mockRestore()
  }
})

it('等待用户解决保存冲突的壁纸不因超时被其他标签页回收', async () => {
  await saveWorkspace(createWorkspace())
  await saveImage('conflict-draft', new Blob(['draft']))
  const release = holdDraftImage('conflict-draft')!
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000)
  try {
    await cleanupImages()
    expect(await (await loadImage('conflict-draft')).text()).toBe('draft')
    release()
    await vi.waitFor(async () => {
      await cleanupImages()
      await expect(loadImage('conflict-draft')).rejects.toThrow('找不到')
    })
  } finally {
    release()
    clock.mockRestore()
  }
})

it.each(['google', undefined])('导入搜索引擎为 %s 的 v1 备份时保留桌面和内容', async (engine) => {
  const workspace = createWorkspace()
  workspace.gridLayouts = { desktop: { '12x5': { github: { column: 9, row: 2 } } } }
  const raw = JSON.stringify({
    format: 'blank-backup',
    version: 1,
    workspace: { ...workspace, settings: { ...workspace.settings, searchEngine: engine } },
  })
  const restored = await importWorkspace(raw)
  const exported = JSON.parse(await exportWorkspace(restored.workspace))
  expect(exported.workspace).toEqual({
    ...workspace,
    settings: { ...workspace.settings, searchEngine: engine ?? 'bing' },
  })
})

it('已分析的壁纸重开时使用缓存亮度和原图片，不再次解码', async () => {
  const blob = new Blob(['image'], { type: 'image/webp' })
  await saveImage('cached-wallpaper', blob, 0.42)
  const loaded = await loadWallpaperImage('cached-wallpaper')
  expect(loaded.brightness).toBe(0.42)
  expect(await loaded.blob.text()).toBe('image')
})

it('本机保存和待上传内容一起持久化，重新读取时保留原请求标识', async () => {
  const workspace = createWorkspace()
  const target = 'persistence-test'
  await saveWorkspace(workspace, target)
  expect((await loadWorkspace())!.workspace).toEqual(workspace)
  const queued = await loadCloudUpload(target)
  expect(queued.pending?.workspace).toEqual(workspace)
  expect((await loadCloudUpload(target)).pending?.id).toBe(queued.pending?.id)
})

it('普通初始化保存不上传，不同服务器或账号的队列独立', async () => {
  const workspace = createWorkspace()
  await saveWorkspace(workspace)
  expect(await loadCloudUpload('untouched-account')).toEqual({
    pending: null,
    manual: [],
    lastUpload: null,
  })
  await saveWorkspace(workspace, 'first-account')
  const first = await loadCloudUpload('first-account')
  const changed = { ...workspace, todos: [] }
  await saveWorkspace(changed, 'second-account')
  expect(await loadCloudUpload('first-account')).toEqual(first)
  expect((await loadCloudUpload('second-account')).pending?.workspace.todos).toEqual([])
})

it('旧上传完成不会清除之后的修改，新上传完成后才清空待上传状态', async () => {
  const target = 'newer-edit-test'
  const workspace = createWorkspace()
  await saveWorkspace(workspace, target)
  const first = (await loadCloudUpload(target)).pending!
  await saveWorkspace({ ...workspace, todos: [] }, target)
  const second = (await loadCloudUpload(target)).pending!
  const backup = {
    id: 'saved-first',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    bytes: 100,
    todos: 2,
    notes: 2,
    sites: 9,
  }
  await acknowledgeCloudUpload(target, first, backup)
  expect((await loadCloudUpload(target)).pending?.id).toBe(second.id)
  expect((await loadCloudUpload(target)).lastUpload).toEqual(backup)
  await acknowledgeCloudUpload(target, second, { ...backup, id: 'saved-second', todos: 0 })
  expect((await loadCloudUpload(target)).pending).toBeNull()
})

it('设备标识跨队列保持一致，手动快照不会被后续自动编辑替换', async () => {
  const workspace = createWorkspace()
  await saveWorkspace(workspace)
  await queueManualBackup('manual-queue')
  const first = await loadCloudUpload('manual-queue')
  expect(first.manual).toHaveLength(1)
  expect(first.pending).toBeNull()
  expect(first.manual[0].mode).toBe('manual')
  const deviceId = first.manual[0].deviceId
  expect(deviceId).toMatch(/^[\da-f-]{36}$/)
  await saveWorkspace({ ...workspace, todos: [] }, 'manual-queue')
  const edited = await loadCloudUpload('manual-queue')
  expect(edited.manual).toEqual(first.manual)
  expect(edited.pending?.mode).toBe('automatic')
  expect(edited.pending?.deviceId).toBe(deviceId)
  await saveWorkspace(workspace, 'other-destination')
  expect((await loadCloudUpload('other-destination')).pending?.deviceId).toBe(deviceId)
})
