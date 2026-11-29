import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

export interface TooltipGuide {
  title: string
  verdict?: string
  scoreBreakdown?: { label: string; delta: number }[]
  scoreTotal?: number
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
      {guide.scoreBreakdown && guide.scoreBreakdown.length > 0 && (
        <div className="mb-2 rounded-md bg-[#131926] border border-[#263046] px-2.5 py-2 space-y-1">
          <div className="text-[10px] font-semibold text-slate-400 mb-1">增減分細項（EXP-008 實證權重）</div>
          {guide.scoreBreakdown.map((row, idx) => (
            <div key={idx} className="flex items-start justify-between gap-2 text-[11px] leading-snug">
              <span className="text-slate-200">{row.label}</span>
              <span
                className={`font-mono font-bold shrink-0 tabular-nums ${
                  row.delta > 0 ? 'text-[#f6465d]' : row.delta < 0 ? 'text-[#0ecb81]' : 'text-slate-400'
                }`}
              >
                {row.delta > 0 ? `+${row.delta}` : row.delta}
              </span>
            </div>
          ))}
          {guide.scoreTotal !== undefined && (
            <div className="pt-1 mt-1 border-t border-[#263046] flex items-center justify-between text-[11px] font-bold">
              <span className="text-amber-300">總分合計</span>
              <span
                className={`font-mono tabular-nums ${
                  guide.scoreTotal >= 4
                    ? 'text-[#f6465d]'
                    : guide.scoreTotal <= -3
                      ? 'text-[#0ecb81]'
                      : 'text-amber-200'
                }`}
              >
                {guide.scoreTotal > 0 ? `+${guide.scoreTotal}` : guide.scoreTotal} 分
              </span>
            </div>
          )}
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
          {guide.meaning.includes('\n') ? (
            <ul className="mt-1 space-y-0.5 pl-3.5 list-disc marker:text-amber-400/70 text-slate-200">
              {guide.meaning
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
                .map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
            </ul>
          ) : (
            <span className="text-slate-200">{guide.meaning}</span>
          )}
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
