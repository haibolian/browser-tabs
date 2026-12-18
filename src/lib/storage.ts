import { openDB } from 'idb'
import { createWorkspace, workspaceSchema, type Settings, type Workspace } from './workspace'
import { pruneLayouts } from './workspace-layouts'
import { snapshotLimit, type Checkpoint } from './workspace-history'
import { cleanupSiteIcons } from './site-icon-cache'
import { mergeWorkspace, type ConflictChoice, type WorkspaceVersion } from './workspace-merge'
import { importInfinityBackup, type ImportedBackup } from './infinity-backup'
import { backupSchema } from './backup'
import { publicDataCardSchema } from './data-card'
import { prepareImage } from './image-processing'
import { cloudBackupSchema, type CloudBackup } from './cloud-contract'
import type { CloudUploadJob, CloudUploadRecord } from './cloud-upload'

const database = openDB('blank-new-tab', 2, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore('workspace')
      db.createObjectStore('images')
    }
    if (oldVersion < 2) db.createObjectStore('cloudUploads')
  },
  blocking: () => {
    void database.then((db) => db.close())
  },
})

const uploadEvent = 'blank:cloud-upload-changed'
let uploadChannel: BroadcastChannel | undefined

export function subscribeCloudUploads(listener: () => void) {
  uploadChannel = new BroadcastChannel(uploadEvent)
  uploadChannel.addEventListener('message', listener)
  window.addEventListener(uploadEvent, listener)
  return () => {
    uploadChannel?.close()
    uploadChannel = undefined
    window.removeEventListener(uploadEvent, listener)
  }
}

function notifyCloudUploads() {
  window.dispatchEvent(new Event(uploadEvent))
  uploadChannel?.postMessage(null)
}

const workspaceEvent = 'blank:workspace-changed'

export function subscribeWorkspace(listener: (revision: number) => void) {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(workspaceEvent)
  channel.onmessage = (event) => listener(event.data)
  return () => channel.close()
}

function announceWorkspace(revision: number) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(workspaceEvent)
  channel.postMessage(revision)
  channel.close()
}

export async function loadWorkspace(knownRevision?: number): Promise<WorkspaceVersion | null> {
  const db = await database
  const tx = db.transaction('workspace', knownRevision === undefined ? 'readwrite' : 'readonly')
  let revision: number = (await tx.store.get('revision')) ?? 0
  if (revision === knownRevision) return null
  const value = await tx.store.get('current')
  const original = value === undefined ? createWorkspace() : workspaceSchema.parse(value)
  const workspace = pruneLayouts(original)
  // 并发首次打开的标签页共用同一份初始数据和项目 ID。
  if (knownRevision === undefined && (value === undefined || original !== workspace)) {
    await tx.store.put!(workspace, 'current')
    await tx.store.put!(++revision, 'revision')
  }
  await tx.done
  if (knownRevision === undefined) {
    scheduleImageCleanup()
    void cleanupSiteIcons(workspace.items).catch((error) => console.error('清理旧图标失败', error))
  }
  return { workspace, revision }
}

function uploadRecord(record?: CloudUploadRecord): CloudUploadRecord {
  return {
    pending: record?.pending ?? null,
    manual: record?.manual ?? [],
    lastUpload: record?.lastUpload ? cloudBackupSchema.parse(record.lastUpload) : null,
  }
}

export function saveWorkspace(
  workspace: Workspace,
  target: string | undefined,
  base: WorkspaceVersion,
  choice?: ConflictChoice,
  checkpoints: Checkpoint[] = [],
) {
  return persist({ workspace, base, choice, checkpoints }, target)
}

export type SnapshotSummary = Omit<Checkpoint, 'workspace'> & { imageId: string | null }
const snapshotIndex = 'snapshot-index'
export async function listSnapshots(): Promise<SnapshotSummary[]> {
  return (await (await database).get('workspace', snapshotIndex)) ?? []
}

export async function loadSnapshot(id: string): Promise<ImportedBackup> {
  const tx = (await database).transaction(['workspace', 'images'])
  const raw = await tx.objectStore('workspace').get(`snapshot:${id}`)
  if (!raw) throw new Error('该历史版本已过期')
  const workspace = pruneLayouts(workspaceSchema.parse(raw))
  const imageId = workspace.settings.imageId
  const image = imageId ? await tx.objectStore('images').get(imageId) : undefined
  if (imageId && !(image instanceof Blob)) throw new Error('历史版本缺少壁纸')
  return { workspace, image, source: 'blank', notices: [] }
}

export function queueManualBackup(target: string) {
  return persist(null, target)
}

async function persist(
  edit: {
    workspace: Workspace
    base: WorkspaceVersion
    choice?: ConflictChoice
    checkpoints: Checkpoint[]
  } | null,
  cloudTarget?: string,
): Promise<WorkspaceVersion> {
  const db = await database
  const transaction = db.transaction(['workspace', 'cloudUploads', 'images'], 'readwrite')
  const workspaceStore = transaction.objectStore('workspace')
  const revision: number = (await workspaceStore.get('revision')) ?? 0
  const current =
    edit && edit.base.revision === revision
      ? edit.base.workspace
      : workspaceSchema.parse(await workspaceStore.get('current'))
  // 比较版本、合并和替换快照必须在同一读写事务中，广播只负责及时更新显示。
  const workspace = !edit
    ? current
    : edit.base.revision === revision
      ? pruneLayouts(edit.workspace)
      : mergeWorkspace(edit.base.workspace, edit.workspace, current, edit.choice)
  const mode = edit ? 'automatic' : 'manual'
  const imageChanged = current.settings.imageId !== workspace.settings.imageId
  if (
    imageChanged &&
    workspace.settings.imageId &&
    !(await transaction.objectStore('images').getKey(workspace.settings.imageId))
  )
    throw new Error('找不到壁纸，请重新上传')
  // 快照、工作区与待上传记录一起提交，写入失败时不能只完成替换。
  if (edit?.checkpoints.length) {
    const index: SnapshotSummary[] = (await workspaceStore.get(snapshotIndex)) ?? []
    const records = edit.checkpoints.map(({ workspace: previous, ...meta }) => ({
      meta,
      previous:
        edit.base.revision === revision
          ? previous
          : mergeWorkspace(edit.base.workspace, previous, current, edit.choice),
    }))
    for (const { meta, previous } of records) {
      if (index.some(({ id }) => id === meta.id)) continue
      await workspaceStore.put(previous, `snapshot:${meta.id}`)
      index.unshift({ ...meta, imageId: previous.settings.imageId })
    }
    for (const expired of index.splice(snapshotLimit))
      await workspaceStore.delete(`snapshot:${expired.id}`)
    await workspaceStore.put(index, snapshotIndex)
  }
  if (cloudTarget) {
    const queue = transaction.objectStore('cloudUploads')
    const previous = uploadRecord(await queue.get(cloudTarget))
    let deviceId: string | undefined = await workspaceStore.get('cloud-device-id')
    if (!deviceId) {
      deviceId = crypto.randomUUID()
      await workspaceStore.put(deviceId, 'cloud-device-id')
    }
    const job: CloudUploadJob = {
      id: crypto.randomUUID(),
      workspace: {
        ...workspace,
        dataCards: workspace.dataCards.map((card) =>
          card.requestHeaders || card.requestBody !== undefined || card.useBrowserSession
            ? publicDataCardSchema.parse(card)
            : card,
        ),
      },
      changedAt: Date.now(),
      mode,
      deviceId,
    }
    await queue.put(
      {
        pending: mode === 'automatic' ? job : null,
        manual: mode === 'manual' ? [...previous.manual, job] : previous.manual,
        lastUpload: previous.lastUpload,
      } satisfies CloudUploadRecord,
      cloudTarget,
    )
  }
  if (edit) {
    if (imageChanged && current.settings.imageId) {
      await transaction
        .objectStore('images')
        .put(Date.now() + imageGraceMs, `${current.settings.imageId}:until`)
    }
    await workspaceStore.put(workspace, 'current')
    await workspaceStore.put(revision + 1, 'revision')
  }
  await transaction.done
  if (edit) announceWorkspace(revision + 1)
  if (cloudTarget) notifyCloudUploads()
  if (imageChanged || edit?.checkpoints.length) scheduleImageCleanup()
  return { workspace, revision: edit ? revision + 1 : revision }
}

export async function loadCloudUpload(target: string): Promise<CloudUploadRecord> {
  return uploadRecord(await (await database).get('cloudUploads', target))
}

export async function acknowledgeCloudUpload(
  target: string,
  job: CloudUploadJob,
  backup: CloudBackup,
) {
  const transaction = (await database).transaction('cloudUploads', 'readwrite')
  const record = uploadRecord(await transaction.store.get(target))
  await transaction.store.put(
    {
      pending: record.pending?.id === job.id ? null : record.pending,
      manual: record.manual.filter((queued) => queued.id !== job.id),
      lastUpload: backup,
    } satisfies CloudUploadRecord,
    target,
  )
  await transaction.done
  notifyCloudUploads()
  if (job.workspace.settings.imageId) scheduleImageCleanup()
}

// 新上传的图片先于工作区落盘，导入后也有撤销窗口。
const imageGraceMs = 60_000
const imageLockPrefix = 'blank:draft-image:'

// 冲突可能持续到宽限期结束之后，其他标签页清理时也要保留这份草稿的图片。
export function holdDraftImage(id: string) {
  if (!navigator.locks) return
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  void navigator.locks.request(imageLockPrefix + id, { mode: 'shared' }, () => pending)
  return release
}

let imageTimer: ReturnType<typeof setTimeout> | undefined
function scheduleImageCleanup(delay = 0) {
  clearTimeout(imageTimer)
  imageTimer = setTimeout(() => {
    void cleanupImages().catch((error) => console.error('清理旧壁纸失败', error))
  }, delay)
}

export async function cleanupImages() {
  const locks = await navigator.locks?.query()
  const draftImages = new Set(
    [...(locks?.held ?? []), ...(locks?.pending ?? [])].map((lock) => lock.name),
  )
  const tx = (await database).transaction(['images', 'workspace', 'cloudUploads'], 'readwrite')
  const images = tx.objectStore('images')
  const keys = await images.getAllKeys()
  if (!keys.length) return
  const current: Workspace | undefined = await tx.objectStore('workspace').get('current')
  if (!current) return
  const keep = new Set([current.settings.imageId])
  const snapshots: SnapshotSummary[] = (await tx.objectStore('workspace').get(snapshotIndex)) ?? []
  for (const snapshot of snapshots) keep.add(snapshot.imageId)
  const uploads: CloudUploadRecord[] = await tx.objectStore('cloudUploads').getAll()
  for (const record of uploads) {
    if (record.pending) keep.add(record.pending.workspace.settings.imageId)
    for (const job of record.manual ?? []) keep.add(job.workspace.settings.imageId)
  }
  let next = Infinity
  const ids = new Set(keys.map((key) => String(key).replace(/:(brightness|until)$/, '')))
  for (const id of ids) {
    if (keep.has(id)) continue
    if (draftImages.has(imageLockPrefix + id)) {
      next = Math.min(next, Date.now() + imageGraceMs)
      continue
    }
    const until = await images.get(`${id}:until`)
    if (until > Date.now()) {
      next = Math.min(next, until)
      continue
    }
    await images.delete(id)
    await images.delete(`${id}:brightness`)
    await images.delete(`${id}:until`)
  }
  await tx.done
  if (Number.isFinite(next)) scheduleImageCleanup(Math.max(0, next - Date.now()))
}

export async function saveImage(id: string, file: Blob, brightness?: number) {
  const transaction = (await database).transaction('images', 'readwrite')
  await transaction.store.put(file, id)
  await transaction.store.put(Date.now() + imageGraceMs, `${id}:until`)
  if (brightness !== undefined) await transaction.store.put(brightness, `${id}:brightness`)
  else await transaction.store.delete(`${id}:brightness`)
  await transaction.done
  scheduleImageCleanup()
}

export async function loadWallpaperImage(id: string) {
  const blob = await loadImage(id)
  const cached = await (await database).get('images', `${id}:brightness`)
  if (typeof cached === 'number') return { blob, brightness: cached }
  const { brightness } = await prepareImage(blob, Infinity, Infinity)
  const tx = (await database).transaction('images', 'readwrite')
  if (await tx.store.getKey(id)) await tx.store.put(brightness, `${id}:brightness`)
  await tx.done
  return { blob, brightness }
}

export async function loadImage(id: string): Promise<Blob> {
  const image = await (await database).get('images', id)
  if (!(image instanceof Blob)) throw new Error('找不到已保存的壁纸，请在壁纸设置中重新上传')
  return image
}

export async function createWorkspaceBackup(workspace: Workspace) {
  const image = workspace.settings.imageId ? await loadImage(workspace.settings.imageId) : null
  const imageData = image
    ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('读取壁纸失败'))
        reader.readAsDataURL(image)
      })
    : null
  return backupSchema.parse({
    format: 'blank-backup',
    version: 1,
    workspace: pruneLayouts(workspace),
    image: imageData,
  })
}

export async function exportWorkspace(workspace: Workspace) {
  return JSON.stringify(await createWorkspaceBackup(workspace), null, 2)
}

export async function importWorkspace(raw: string, settings?: Settings): Promise<ImportedBackup> {
  const parsed = JSON.parse(raw)
  if (parsed?.version === 'v2' && parsed?.data?.site) {
    return importInfinityBackup(parsed, settings)
  }
  if (parsed?.format !== 'blank-backup' || parsed?.version !== 1)
    throw new Error('请选择有效的留白或 Infinity v2 备份文件')
  const backup = backupSchema.parse(parsed)
  const workspace = pruneLayouts(backup.workspace)
  if (workspace.settings.imageId) {
    const image = await (await fetch(backup.image!)).blob()
    workspace.settings.imageId = crypto.randomUUID()
    return { workspace, source: 'blank', notices: [], image }
  }
  return { workspace, source: 'blank', notices: [] }
}
