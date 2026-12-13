import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { Check, FolderClosed, Globe2, Loader2, Plus, Type } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useSiteDetails } from '@/hooks/use-site-details'
import { initialIconText, readIconImage } from '@/lib/icon-appearance'
import { sameWorkspaceValue } from '@/lib/workspace-merge'
import type { SiteMetadata } from '@/lib/site-metadata'
import {
  colors,
  createId,
  findShortcut,
  normalizeUrl,
  upsertShortcut,
  type Shortcut,
  type UpdateWorkspace,
  type Workspace,
} from '@/lib/workspace'
import { cn } from '@/lib/utils'
import { IconColorPicker } from './icon-color-picker'
import { SiteIcon, type SiteIconData } from './site-icon'
import { PresetIconPicker } from './preset-icon-picker'

type IconChoice = 'current' | Shortcut['iconSource']

function domainName(input: string) {
  try {
    return new URL(normalizeUrl(input)).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

function IconOption({
  label,
  selected,
  onSelect,
  children,
}: {
  label: string
  selected: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className="icon-choice"
      aria-label={label}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className={cn('icon-choice-preview', selected && 'selected')}>
        {children}
        {selected && (
          <span className="icon-choice-check">
            <Check size={11} strokeWidth={3} />
          </span>
        )}
      </span>
      <span className="mt-1.5 block text-xs text-muted-foreground">{label}</span>
    </button>
  )
}

export function ShortcutEditor({
  item,
  initialUrl = '',
  initialParentId,
  workspace,
  update,
  onClose,
}: {
  item: Shortcut | null
  initialUrl?: string
  initialParentId: string | null
  workspace: Workspace
  update: UpdateWorkspace
  onClose: () => void
}) {
  const [open, setOpen] = useState(true)
  const [title, setTitle] = useState(item?.title ?? domainName(initialUrl))
  const [url, setUrl] = useState(item?.url ?? initialUrl)
  const [icon, setIcon] = useState<Shortcut['icon']>(item?.icon ?? 'globe')
  const [color, setColor] = useState(item?.color ?? colors[0])
  const [background, setBackground] = useState(item?.iconBackground ?? '#1681ff')
  const [text, setText] = useState(item?.iconText || initialIconText(title) || 'A')
  const [textColor, setTextColor] = useState(item?.iconTextColor ?? '#ffffff')
  const [favicon, setFavicon] = useState(item?.favicon ?? null)
  const [uploadedIcon, setUploadedIcon] = useState(item?.uploadedIcon ?? null)
  const [choice, setChoice] = useState<IconChoice>(
    item && ['site', 'upload'].includes(item.iconSource) ? 'current' : (item?.iconSource ?? 'text'),
  )
  const [parentId, setParentId] = useState(initialParentId)
  const locationId = useId()
  const [error, setError] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const [imageRevision, setImageRevision] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const manualTitle = useRef(!!item)
  const manualIcon = useRef(!!item && item.iconSource !== 'site')
  const manualText = useRef(!!item?.iconText)
  const manualBackground = useRef(false)
  function imageStatus(url: string, loaded: boolean) {
    setFailedImage((failed) => (!loaded ? url : failed === url ? null : failed))
    if (!loaded && !item && !manualIcon.current && url === favicon) {
      setChoice('text')
      if (!manualBackground.current) setBackground('#1681ff')
    }
  }
  const onMetadata = useCallback(
    (metadata: SiteMetadata) => {
      if (!manualTitle.current && metadata.title) setTitle(metadata.title)
      if (!manualText.current && !manualTitle.current && metadata.title)
        setText(initialIconText(metadata.title))
      setFavicon(metadata.favicon)
      setImageRevision((revision) => revision + 1)
      setFailedImage(null)
      if (!manualIcon.current) {
        setChoice(
          metadata.favicon
            ? item?.iconSource === 'site' && metadata.favicon === item.favicon
              ? 'current'
              : 'site'
            : 'text',
        )
        if (!manualBackground.current && (!metadata.favicon || !item))
          setBackground(metadata.favicon ? '#ffffff' : '#1681ff')
      }
    },
    [item],
  )
  const siteDetails = useSiteDetails(url, !item || item.url !== url, onMetadata)
  const originalImage =
    item?.iconSource === 'site'
      ? item.favicon
      : item?.iconSource === 'upload'
        ? item.uploadedIcon
        : null
  const source = choice === 'current' ? item!.iconSource : choice
  const selectedFavicon = choice === 'current' ? item!.favicon : favicon
  const selectedUpload = choice === 'current' ? item!.uploadedIcon : uploadedIcon
  const image = source === 'site' ? selectedFavicon : source === 'upload' ? selectedUpload : null
  const preview: SiteIconData = {
    icon,
    color,
    iconSource: source,
    favicon: selectedFavicon,
    uploadedIcon: selectedUpload,
    iconText: text,
    iconTextColor: textColor,
    iconBackground: background,
  }

  function select(next: IconChoice) {
    manualIcon.current = true
    setChoice(next)
    if (next === 'text' && next !== choice && ['transparent', '#ffffff'].includes(background))
      setBackground('#1681ff')
    setError('')
  }
  async function upload(file: File) {
    setUploading(true)
    setUploadError('')
    try {
      setUploadedIcon(await readIconImage(file))
      select('upload')
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : '无法读取这张图片')
    } finally {
      setUploading(false)
    }
  }
  function save() {
    try {
      const normalizedUrl = normalizeUrl(url)
      if (!title.trim()) throw new Error('请输入网站名称')
      if (source === 'text' && !text.trim()) throw new Error('请输入图标文字')
      if (source === 'site' && !selectedFavicon)
        throw new Error('未获取网站图标，请重新获取或更换图标')
      if (source === 'upload' && !selectedUpload) throw new Error('请先上传一张图标图片')
      if (image && failedImage === image)
        throw new Error('选中的图片加载失败，请重新获取或选择其他图标')
      const shortcut: Shortcut = {
        id: item?.id ?? createId(),
        kind: 'shortcut',
        title: title.trim(),
        url: normalizedUrl,
        icon,
        color,
        iconSource: source,
        favicon: selectedFavicon,
        uploadedIcon: selectedUpload,
        iconText: text.trim(),
        iconTextColor: textColor,
        iconBackground: background,
      }
      update((state) => {
        if (!item || new URL(item.url).href !== normalizedUrl) {
          for (const entry of state.items) {
            const existing = (entry.kind === 'folder' ? entry.items : [entry]).find(
              (site) => site.id !== item?.id && new URL(site.url).href === normalizedUrl,
            )
            if (existing)
              throw new Error(
                `网址已存在：${entry.kind === 'folder' ? entry.title + ' / ' : ''}${existing.title}`,
              )
          }
        }
        if (item) {
          if (state.settings.layoutLocked && parentId !== initialParentId)
            throw new Error('请先解锁布局')
          const current = findShortcut(state.items, item.id)
          const parent = state.items.find(
            (entry) => entry.kind === 'folder' && entry.items.some((child) => child.id === item.id),
          )
          if (!sameWorkspaceValue(current, item) || (parent?.id ?? null) !== initialParentId)
            throw new Error('此网站已在其他标签页修改，请重新打开编辑器')
        }
        return { ...state, items: upsertShortcut(state.items, shortcut, parentId) }
      })
      toast(item ? '图标修改已保存' : '网站已添加')
      setOpen(false)
    } catch (error) {
      setError(error instanceof Error ? error.message : '无法保存这个图标')
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="icon-editor max-w-[740px] max-sm:p-4"
        aria-describedby={undefined}
        inert={!open}
        onCloseAutoFocus={() => {
          if (!open) onClose()
        }}
      >
        <DialogHeader className="mb-4 shrink-0">
          <DialogTitle>{item ? '编辑图标' : '添加网站'}</DialogTitle>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <div className="-mx-2 min-h-0 space-y-3 overflow-y-auto overscroll-contain px-2 pb-2">
            <div className="icon-editor-section space-y-3">
              <label className="form-label">
                网站地址
                <span className="flex gap-2">
                  <Input
                    aria-label="网站地址"
                    autoFocus
                    value={url}
                    inputMode="url"
                    className="min-w-0 flex-1"
                    onChange={(event) => {
                      setUrl(event.target.value)
                      setFavicon(null)
                      setError('')
                      const fallback = domainName(event.target.value)
                      if (!manualTitle.current) {
                        setTitle(fallback)
                        if (!manualText.current) setText(initialIconText(fallback) || 'A')
                      }
                      if (!item && !manualIcon.current) {
                        setChoice('text')
                        if (!manualBackground.current) setBackground('#1681ff')
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!url.trim() || siteDetails.status === 'loading'}
                    onClick={() => void siteDetails.read(true, true)}
                  >
                    {siteDetails.status === 'loading' && (
                      <Loader2 size={14} className="animate-spin" />
                    )}
                    {siteDetails.status === 'permission' ? '允许读取' : '获取图标'}
                  </Button>
                </span>
              </label>
              <label className="form-label">
                网站名称
                <Input
                  value={title}
                  onChange={(event) => {
                    manualTitle.current = !!event.target.value
                    setTitle(event.target.value)
                    if (!manualText.current) setText(initialIconText(event.target.value))
                  }}
                />
              </label>
              {siteDetails.message && (
                <p
                  role={siteDetails.status === 'error' ? 'alert' : 'status'}
                  className={cn(
                    'flex items-start gap-2 text-[11px] leading-5 text-muted-foreground',
                    siteDetails.status === 'error' && 'text-destructive',
                  )}
                >
                  <Globe2 size={13} className="mt-0.5 shrink-0" />
                  {siteDetails.message}
                </p>
              )}
            </div>
            <div className="icon-editor-section space-y-3">
              <div className="flex flex-wrap items-start gap-3" role="group" aria-label="图标来源">
                {originalImage && item && (
                  <IconOption
                    label="当前图标"
                    selected={choice === 'current'}
                    onSelect={() => select('current')}
                  >
                    <SiteIcon
                      imageKey={favicon === originalImage ? imageRevision : 0}
                      site={{ ...item, iconBackground: background }}
                      onImageStatus={imageStatus}
                    />
                  </IconOption>
                )}
                {favicon && favicon !== originalImage && (
                  <IconOption
                    label="网站图标"
                    selected={choice === 'site'}
                    onSelect={() => select('site')}
                  >
                    <SiteIcon
                      imageKey={imageRevision}
                      site={{ ...preview, iconSource: 'site', favicon }}
                      onImageStatus={imageStatus}
                    />
                  </IconOption>
                )}
                <IconOption
                  label="文字图标"
                  selected={choice === 'text'}
                  onSelect={() => select('text')}
                >
                  <SiteIcon
                    site={{
                      ...preview,
                      iconSource: 'text',
                      iconBackground:
                        choice !== 'text' && ['transparent', '#ffffff'].includes(background)
                          ? '#1681ff'
                          : background,
                    }}
                  />
                </IconOption>
                <IconOption
                  label={uploading ? '读取图片中' : '上传图片'}
                  selected={choice === 'upload'}
                  onSelect={() => (uploadedIcon ? select('upload') : fileRef.current?.click())}
                >
                  {uploading ? (
                    <Loader2 className="animate-spin text-muted-foreground" />
                  ) : uploadedIcon ? (
                    <SiteIcon site={{ ...preview, iconSource: 'upload', uploadedIcon }} />
                  ) : (
                    <Plus size={24} strokeWidth={1.5} className="text-muted-foreground" />
                  )}
                </IconOption>
                <IconOption
                  label="系统预设"
                  selected={choice === 'preset'}
                  onSelect={() => select('preset')}
                >
                  <SiteIcon site={{ icon, color, iconSource: 'preset' }} />
                </IconOption>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,.svg,.ico"
                className="hidden"
                aria-label="上传图标图片"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void upload(file)
                  event.target.value = ''
                }}
              />
              {uploadedIcon && choice === 'upload' && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline underline-offset-4"
                  onClick={() => fileRef.current?.click()}
                >
                  更换图片
                </button>
              )}
              {uploadError && (
                <p role="alert" className="text-xs text-destructive">
                  {uploadError}
                </p>
              )}
              <label
                className={cn(
                  'flex items-center gap-4 text-xs text-muted-foreground',
                  choice !== 'text' && 'opacity-45',
                )}
              >
                <span className="shrink-0">图标文字</span>
                <span className="relative block w-[220px] max-w-full">
                  <Type
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  />
                  <Input
                    value={text}
                    disabled={choice !== 'text'}
                    className="pl-9"
                    onChange={(event) => {
                      manualText.current = true
                      setText(event.target.value)
                    }}
                  />
                </span>
              </label>
              {choice === 'preset' && (
                <PresetIconPicker value={icon} color={color} onChange={setIcon} />
              )}
              {choice === 'text' && (
                <fieldset>
                  <legend className="mb-3 text-xs text-muted-foreground">文本颜色</legend>
                  <IconColorPicker
                    value={textColor}
                    label="文本颜色"
                    onChange={(value) => setTextColor(value!)}
                  />
                </fieldset>
              )}
              <fieldset>
                <legend className="mb-3 text-xs text-muted-foreground">
                  {choice === 'preset' ? '系统图标颜色' : '图标背景色'}
                </legend>
                <IconColorPicker
                  value={choice === 'preset' ? color : background}
                  transparent={choice !== 'preset'}
                  label={choice === 'preset' ? '系统图标颜色' : '图标背景色'}
                  onChange={(value) => {
                    if (choice === 'preset') setColor(value!)
                    else {
                      manualBackground.current = true
                      setBackground(value!)
                    }
                  }}
                />
              </fieldset>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <label htmlFor={locationId} className="shrink-0">
                放置位置
              </label>
              <Select
                name="parentId"
                disabled={!!item && workspace.settings.layoutLocked}
                value={parentId === null ? 'desktop' : `folder:${parentId}`}
                onValueChange={(value) => setParentId(value === 'desktop' ? null : value.slice(7))}
              >
                <SelectTrigger id={locationId} className="w-[220px] max-w-full">
                  <FolderClosed size={14} className="shrink-0 text-muted-foreground" aria-hidden />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value="desktop">桌面</SelectItem>
                  {workspace.items
                    .filter((entry) => entry.kind === 'folder')
                    .map((entry) => (
                      <SelectItem key={entry.id} value={`folder:${entry.id}`}>
                        {entry.title}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <div className="flex shrink-0 justify-end gap-2 pt-3">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={uploading}>
              {item ? '保存修改' : '添加网站'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
