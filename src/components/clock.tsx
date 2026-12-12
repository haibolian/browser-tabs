import { useEffect, useState } from 'react'
import { motion } from 'motion/react'

export function Clock({ showSeconds }: { showSeconds: boolean }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(interval)
  }, [])

  const hours = now.getHours().toString().padStart(2, '0')
  const minutes = now.getMinutes().toString().padStart(2, '0')
  return (
    <motion.header
      initial={{ opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      className="clock-section flex shrink-0 flex-col items-center pb-9 pt-0 text-center"
    >
      <div
        className="clock-face relative flex items-center justify-center leading-[1.17] text-desktop-foreground"
        aria-label={`现在时间 ${hours}:${minutes}`}
      >
        <span>{hours}</span>
        <span className="clock-colon px-1">:</span>
        <span>{minutes}</span>
        {showSeconds && (
          <span className="clock-seconds ml-3 self-end pb-5 text-[27px] tracking-normal text-desktop-muted">
            {now.getSeconds().toString().padStart(2, '0')}
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-1 text-[14px] tracking-[.08em] text-desktop-muted">
        <span>{now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</span>
        <span className="size-[3px] rounded-full bg-primary/30" />
        <span>{now.toLocaleDateString('zh-CN', { weekday: 'long' })}</span>
      </div>
    </motion.header>
  )
}
