import { useEffect, useRef, useState } from 'react'
import { loadWallpaperImage } from '@/lib/storage'
import { getWallpaperValue, wallpapers, type Settings } from '@/lib/workspace'
import type { ResolvedTheme } from '@/lib/theme'

type Picture = { id: string; url: string; brightness: number }
type Layer = { background: string; picture?: Picture }
type Layers = { current?: Layer; previous?: Layer }

export function useWallpaper(settings: Settings, theme: ResolvedTheme, quiet: boolean) {
  const { imageId, wallpaper, imageDim } = settings
  const [decoded, setDecoded] = useState<Picture>()
  const [error, setError] = useState<{ id: string; message: string }>()
  const [layers, setLayers] = useState<Layers>({})
  const urls = useRef(new Set<string>())
  useEffect(() => {
    if (!imageId) return
    let active = true
    let pending: string | undefined
    async function load(id: string) {
      try {
        const { blob, brightness } = await loadWallpaperImage(id)
        if (!active) return
        const image = new Image()
        pending = URL.createObjectURL(blob)
        image.src = pending
        await image.decode()
        if (!active) return
        urls.current.add(pending)
        setDecoded({ id, url: pending, brightness })
        pending = undefined
        setError(undefined)
      } catch (error) {
        if (active)
          setError({ id, message: error instanceof Error ? error.message : '无法加载壁纸' })
      } finally {
        if (pending) URL.revokeObjectURL(pending)
        pending = undefined
      }
    }
    void load(imageId)
    return () => {
      active = false
      if (pending) URL.revokeObjectURL(pending)
      pending = undefined
    }
  }, [imageId])

  const picture = decoded?.id === imageId ? decoded : undefined
  const preset = wallpapers.find((item) => item.id === wallpaper)
  const next: Layer | undefined = preset
    ? { background: getWallpaperValue(preset, theme) }
    : picture
      ? { background: `url("${picture.url}") center / cover no-repeat var(--background)`, picture }
      : undefined
  // 等新图解码完毕再换层。始终保留一个不透明底层，快速切换时最多保留两张图。
  if (next && layers.current?.background !== next.background) {
    setLayers({ current: next, previous: quiet ? undefined : layers.current })
  } else if (quiet && layers.previous) setLayers({ current: layers.current })
  if (decoded && decoded.id !== imageId) setDecoded(undefined)

  useEffect(() => {
    const keep = [picture?.url, layers.current?.picture?.url, layers.previous?.picture?.url]
    for (const url of urls.current) {
      if (!keep.includes(url)) {
        URL.revokeObjectURL(url)
        urls.current.delete(url)
      }
    }
  }, [layers, picture])
  useEffect(() => {
    const owned = urls.current
    return () => {
      for (const url of owned) URL.revokeObjectURL(url)
      owned.clear()
    }
  }, [])
  const active = layers.current?.picture
  return {
    imageUrl: picture?.url ?? null,
    imageError: error?.id === imageId ? error.message : null,
    tone:
      active &&
      (active.brightness * (1 - imageDim / 100) < 0.5 ? 'dark-wallpaper' : 'light-wallpaper'),
    layers,
    finish: () =>
      setLayers((current) => (current === layers ? { current: current.current } : current)),
  }
}
