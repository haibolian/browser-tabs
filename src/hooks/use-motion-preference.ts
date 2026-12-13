import { useLayoutEffect, useSyncExternalStore } from 'react'
import { reduceQuery } from '@/lib/motion'

function subscribe(change: () => void) {
  const query = window.matchMedia(reduceQuery)
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}
function systemReduced() {
  return window.matchMedia(reduceQuery).matches
}

export function useMotionPreference(reduced: boolean) {
  const system = useSyncExternalStore(subscribe, systemReduced)
  const quiet = reduced || system
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.reducedMotion = String(quiet)
    return () => {
      delete root.dataset.reducedMotion
    }
  }, [quiet])
  return quiet
}
