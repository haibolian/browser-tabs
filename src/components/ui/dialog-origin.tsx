import { useLayoutEffect, useRef } from 'react'
import { fromBounds } from '@/lib/motion'

// 把缩略图和网格单元映射回弹窗未变换的坐标系，避免入场时测到正在缩放的尺寸。
function alignPreviews(panel: HTMLElement, source: HTMLElement) {
  const targets = new Map(
    Array.from(panel.querySelectorAll<HTMLElement>('.desktop-grid > [data-grid-id]'), (node) => [
      node.dataset.gridId,
      node,
    ]),
  )
  const local = (node: HTMLElement, parent: DOMRect) => {
    const rect = node.getBoundingClientRect()
    return {
      left: ((rect.left - parent.left) * panel.offsetWidth) / parent.width,
      top: ((rect.top - parent.top) * panel.offsetHeight) / parent.height,
      width: (rect.width * panel.offsetWidth) / parent.width,
      height: (rect.height * panel.offsetHeight) / parent.height,
    }
  }
  const small = source.getBoundingClientRect(),
    large = panel.getBoundingClientRect()
  if (!small.width || !small.height || !large.width || !large.height) return
  const matched = new Set<HTMLElement>()
  for (const thumb of source.querySelectorAll<HTMLElement>('[data-preview-id]')) {
    const tile = targets.get(thumb.dataset.previewId)
    if (!tile) continue
    const from = fromBounds(local(thumb, small), local(tile, large))
    if (from) {
      tile.style.setProperty('--thumbnail-from', from)
      tile.dataset.thumbnail = 'true'
      matched.add(tile)
    }
  }
  for (const tile of targets.values()) {
    if (tile.dataset.thumbnail && !matched.has(tile)) {
      delete tile.dataset.thumbnail
      tile.style.removeProperty('--thumbnail-from')
    }
  }
}

// 此节点与 Radix Portal 的内容一同挂载，关闭动画完成后才释放来源。
export function DialogOrigin({ id }: { id: string }) {
  const marker = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const panel = marker.current?.parentElement
    if (!panel) return
    const source = Array.from(
      document.querySelectorAll<HTMLElement>('.desktop-grid[data-folder="false"] > [data-grid-id]'),
    ).find((node) => node.dataset.gridId === id)
    if (!source) return
    const folder = source.querySelector('.folder-icon') !== null
    function measure() {
      if (!source || !panel) return
      const rect = source.getBoundingClientRect()
      // 居中弹窗的 CSS translate 为 -50%，offsetLeft/Top 是未变换的中心点。
      const dest = {
        left: panel.offsetLeft - panel.offsetWidth / 2,
        top: panel.offsetTop - panel.offsetHeight / 2,
        width: panel.offsetWidth,
        height: panel.offsetHeight,
      }
      const from = fromBounds(rect, dest)
      if (!from || !source.isConnected) {
        delete panel.dataset.origin
        return
      }
      panel.style.setProperty('--panel-from', from)
      panel.dataset.origin = folder ? 'folder' : 'widget'
      if (folder) alignPreviews(panel, source)
    }
    // 翻页、整理或移动图标可能仅改变位置，不触发 ResizeObserver。收起时重新对齐。
    const onAnimation = (event: AnimationEvent) => {
      if (event.target !== panel) return
      if (event.animationName === 'panel-close' && event.type === 'animationstart') measure()
      if (event.animationName === 'panel-open' && event.type !== 'animationstart')
        delete panel.dataset.opening
    }
    panel.dataset.opening = 'true'
    panel.addEventListener('animationstart', onAnimation)
    panel.addEventListener('animationend', onAnimation)
    panel.addEventListener('animationcancel', onAnimation)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    observer.observe(source)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      panel.removeEventListener('animationstart', onAnimation)
      panel.removeEventListener('animationend', onAnimation)
      panel.removeEventListener('animationcancel', onAnimation)
      window.removeEventListener('resize', measure)
    }
  }, [id])
  return <span ref={marker} hidden />
}
