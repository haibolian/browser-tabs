import * as TabsPrimitive from '@radix-ui/react-tabs'
import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Tabs = TabsPrimitive.Root
export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = ref.current!
    function sync() {
      const tab = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      if (!tab) return
      list.style.setProperty('--tab-x', `${tab.offsetLeft}px`)
      list.style.setProperty('--tab-width', `${tab.offsetWidth}px`)
    }
    sync()
    const changes = new MutationObserver(() => {
      list.dataset.sliding = 'true'
      sync()
    })
    changes.observe(list, { subtree: true, attributeFilter: ['data-state'] })
    const sizes = new ResizeObserver(() => {
      delete list.dataset.sliding
      sync()
    })
    sizes.observe(list)
    return () => {
      changes.disconnect()
      sizes.disconnect()
    }
  }, [])
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        'tab-strip relative isolate inline-flex items-center gap-1 rounded-xl bg-primary/5 p-1 text-muted-foreground',
        className,
      )}
      {...props}
    />
  )
}
export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'rounded-lg px-4 py-2 text-xs transition-colors focus-visible:outline-primary data-[state=active]:text-primary',
        className,
      )}
      {...props}
    />
  )
}
export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      className={cn('mt-5 outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
      {...props}
    />
  )
}
