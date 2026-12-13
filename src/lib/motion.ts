// CSS 与 Web Animations 共享同一套时间和缓动，拖动坐标本身不做插值。
export const duration = {
  press: 70,
  dismiss: 80,
  quick: 120,
  hover: 160,
  normal: 180,
  grid: 220,
  expand: 250,
  wallpaper: 400,
  group: 450,
} as const
export const easeOut = 'cubic-bezier(.22, 1, .36, 1)'
export const settle = 'cubic-bezier(.22, .9, .32, 1.08)'
export const reduceQuery = '(prefers-reduced-motion: reduce)'

export function installMotionTokens(root: HTMLElement) {
  for (const [key, time] of Object.entries(duration))
    root.style.setProperty(`--time-${key}`, `${time}ms`)
  root.style.setProperty('--ease-out-soft', easeOut)
  root.style.setProperty('--ease-settle', settle)
}

export function prefersReducedMotion() {
  return (
    document.documentElement.dataset.reducedMotion === 'true' ||
    !!window.matchMedia?.(reduceQuery).matches
  )
}

export type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

export function fromBounds(from: Bounds, to: Bounds) {
  if (!from.width || !from.height || !to.width || !to.height) return null
  const x = from.left - to.left + (from.width - to.width) / 2
  const y = from.top - to.top + (from.height - to.height) / 2
  if (!x && !y && from.width === to.width && from.height === to.height) return null
  return `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`
}
