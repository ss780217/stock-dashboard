import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

export interface TooltipGuide {
  title: string
  verdict?: string
  formula?: string
  meaning?: string
  usage?: string
  text?: string
}

interface InfoTooltipProps {
  guide: TooltipGuide
  children: ReactNode
  as?: 'span' | 'div'
  delayMs?: number
  className?: string
}

export function InfoTooltip({
  guide,
  children,
  as = 'span',
  delayMs = 180,
  className = '',
}: InfoTooltipProps) {
  const triggerRef = useRef<HTMLElement>(null)
  const timerRef = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; placement: 'bottom' | 'top' }>({
    top: 0,
    left: 0,
    placement: 'bottom',
  })

  const updatePosition = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const cardWidth = 288
    const margin = 12
    const preferredLeft = rect.left + rect.width / 2 - cardWidth / 2
    const left = Math.max(margin, Math.min(window.innerWidth - cardWidth - margin, preferredLeft))
    const spaceBelow = window.innerHeight - rect.bottom
    if (spaceBelow < 180 && rect.top > 180) {
      setPos({ top: rect.top - 8, left, placement: 'top' })
    } else {
      setPos({ top: rect.bottom + 8, left, placement: 'bottom' })
    }
  }, [])

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const handleEnter = () => {
    clearTimer()
    timerRef.current = window.setTimeout(() => {
      updatePosition()
      setOpen(true)
    }, delayMs)
  }

  const handleLeave = () => {
    clearTimer()
    setOpen(false)
  }

  useEffect(() => {
    return () => clearTimer()
  }, [])

  useEffect(() => {
    if (!open) return
    const onScrollOrResize = () => updatePosition()
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
    }
  }, [open, updatePosition])

  const tooltipEl = open ? (
    <div
      role="tooltip"
      style={{
        position: 'fixed',
        top: pos.top,
        left: pos.left,
        width: 288,
        transform: pos.placement === 'top' ? 'translateY(-100%)' : undefined,
      }}
      className="z-50 pointer-events-none rounded-lg bg-[#0d111a]/98 border border-[#2f3950] shadow-2xl p-3 text-left text-[11px] leading-relaxed text-slate-200 font-normal whitespace-normal"
    >
      <div className="font-semibold text-sky-300 text-xs mb-1.5">{guide.title}</div>
      {guide.verdict && (
        <div className="mb-2 rounded-md bg-sky-500/12 border border-sky-400/35 px-2 py-1.5 text-slate-100">
          <span className="text-sky-300 font-semibold">✦ AI 判讀：</span>
          <span>{guide.verdict}</span>
        </div>
      )}
      {guide.text && <p className="text-slate-300">{guide.text}</p>}
      {guide.formula && (
        <div className="mb-1.5">
          <span className="text-slate-400 font-semibold">怎麼算：</span>
          <span className="text-slate-200">{guide.formula}</span>
        </div>
      )}
      {guide.meaning && (
        <div className="mb-1.5">
          <span className="text-amber-300 font-semibold">怎麼看：</span>
          <span className="text-slate-200">{guide.meaning}</span>
        </div>
      )}
      {guide.usage && (
        <div>
          <span className="text-emerald-300 font-semibold">怎麼篩：</span>
          <span className="text-slate-200">{guide.usage}</span>
        </div>
      )}
    </div>
  ) : null

  if (as === 'div') {
    return (
      <div
        ref={triggerRef as React.RefObject<HTMLDivElement>}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        className={className}
      >
        {children}
        {tooltipEl}
      </div>
    )
  }

  return (
    <span
      ref={triggerRef as React.RefObject<HTMLSpanElement>}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className={`inline-flex items-center ${className}`}
    >
      {children}
      {tooltipEl}
    </span>
  )
}
