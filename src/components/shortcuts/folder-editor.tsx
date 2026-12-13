import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { createId, type Folder, type UpdateWorkspace } from '@/lib/workspace'

export function FolderEditor({
  item,
  update,
  onClose,
}: {
  item: Folder | null
  update: UpdateWorkspace
  onClose: () => void
}) {
  const [open, setOpen] = useState(true)
  const [title, setTitle] = useState(item?.title ?? '')
  const [error, setError] = useState('')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="overflow-y-auto"
        aria-describedby={undefined}
        inert={!open}
        onCloseAutoFocus={() => {
          if (!open) onClose()
        }}
      >
        <DialogHeader>
          <DialogTitle>{item ? '编辑分组' : '新建分组'}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault()
            if (!title.trim()) {
              setError('请输入分组名称')
              return
            }
            const folder: Folder = {
              id: item?.id ?? createId(),
              kind: 'folder',
              title: title.trim(),
              color: item?.color ?? '#82976d',
              items: item?.items ?? [],
            }
            try {
              update((state) => {
                if (!item) return { ...state, items: [...state.items, folder] }
                const current = state.items.find((entry) => entry.id === item.id)
                if (current?.kind !== 'folder' || current.title !== item.title)
                  throw new Error('此分组已在其他标签页修改，请重新打开编辑器')
                return {
                  ...state,
                  items: state.items.map((entry) =>
                    entry.id === item.id ? { ...entry, title: folder.title } : entry,
                  ),
                }
              })
            } catch (error) {
              setError(error instanceof Error ? error.message : '无法保存分组')
              return
            }
            toast(item ? '分组修改已保存' : '分组已创建')
            setOpen(false)
          }}
        >
          <label className="form-label">
            分组名称
            <Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button type="submit">{item ? '保存修改' : '创建分组'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
