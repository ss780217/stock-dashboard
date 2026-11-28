import { useEffect, useRef, useState } from 'react'
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts'
import { Calendar, Loader2 } from 'lucide-react'
import type { ChartEvent, ColorMode, StockHistory, StockQuote, SubIndicator, TimeRange } from '../types'
import { formatLots, formatPrice, formatSigned, getTrendColors } from '../utils/format'

interface StockChartProps {
  quote: StockQuote | null
  history: StockHistory | null
  loading: boolean
  error: string | null
  range: TimeRange
  onRangeChange: (r: TimeRange) => void
  colorMode: ColorMode
}

const RANGES: { key: TimeRange; label: string }[] = [
  { key: '1d', label: '1D' },
  { key: '1mo', label: '1M' },
  { key: '3mo', label: '3M' },
  { key: '6mo', label: '6M' },
  { key: '1y', label: '1Y' },
  { key: '2y', label: '2Y' },
]

const twClockFormatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatTwClock(time: Time | string | number): string {
  if (typeof time === 'number') {
    return twClockFormatter.format(new Date(time * 1000))
  }
  return String(time)
}

function formatDailyTick(time: Time, tickMarkType: TickMarkType): string {
  let y = 0
  let m = 0
  if (typeof time === 'string') {
    const parts = time.split('-')
    y = Number(parts[0] || 0)
    m = Number(parts[1] || 0)
  } else if (typeof time === 'object' && time !== null && 'year' in time) {
    y = time.year
    m = time.month
  } else {
    return ''
  }
  const mm = String(m).padStart(2, '0')
  if (tickMarkType === TickMarkType.Year) return `${y}年`
  if (tickMarkType === TickMarkType.Month) return `${y}/${mm}`
  return ''
}

function formatDailyCrosshair(time: Time): string {
  if (typeof time === 'string') return time.replace(/-/g, '/')
  if (typeof time === 'object' && time !== null && 'year' in time) {
    return `${time.year}/${String(time.month).padStart(2, '0')}/${String(time.day).padStart(2, '0')}`
  }
  return String(time)
}

export function StockChart({
  quote,
  history,
  loading,
  error,
  range,
  onRangeChange,
  colorMode,
}: StockChartProps) {
  const mainContainerRef = useRef<HTMLDivElement>(null)
  const subContainerRef = useRef<HTMLDivElement>(null)
  const monthLinesRef = useRef<HTMLDivElement>(null)
  const mainChartRef = useRef<IChartApi | null>(null)
  const subChartRef = useRef<IChartApi | null>(null)

  const isIntradayRange = range === '1d'

  const [rangeResetTick, setRangeResetTick] = useState(0)
  const [showVwap, setShowVwap] = useState(true)
  const [showMA5, setShowMA5] = useState(true)
  const [showMA20, setShowMA20] = useState(true)
  const [showMA60, setShowMA60] = useState(true)
  const [showBoll, setShowBoll] = useState(false)
  const [showEvents, setShowEvents] = useState(true)
  const [subIndicator, setSubIndicator] = useState<SubIndicator>('vol')

  const [hoverInfo, setHoverInfo] = useState<{
    label: string
    open: number
    high: number
    low: number
    close: number
    volume?: number
    vwap?: number
    events?: ChartEvent[]
  } | null>(null)

  const colors = getTrendColors(colorMode)
  const isIntraday = Boolean(history?.isIntraday && history.range === '1d')
  const refPrevClose = history?.previousClose ?? quote?.previousClose ?? null

  useEffect(() => {
    const mainEl = mainContainerRef.current
    const subEl = subContainerRef.current
    if (!mainEl || !subEl || !history || history.candles.length === 0) return

    if (mainChartRef.current) {
      mainChartRef.current.remove()
      mainChartRef.current = null
    }
    if (subChartRef.current) {
      subChartRef.current.remove()
      subChartRef.current = null
    }

    const intraday = Boolean(history.isIntraday && history.range === '1d')

    const baseOpts = {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#848e9c',
        fontSize: 11,
      },
      grid: {
        vertLines: {
          visible: intraday,
          color: 'rgba(42, 46, 57, 0.45)',
        },
        horzLines: { color: 'rgba(42, 46, 57, 0.45)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(148, 163, 184, 0.4)', labelBackgroundColor: '#1e2433' },
        horzLine: { color: 'rgba(148, 163, 184, 0.4)', labelBackgroundColor: '#1e2433' },
      },
      rightPriceScale: {
        borderColor: 'rgba(42, 46, 57, 0.8)',
      },
      handleScale: {
        mouseWheel: false,
        pinch: true,
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
      },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      localization: {
        timeFormatter: (t: Time) => (intraday ? formatTwClock(t) : formatDailyCrosshair(t)),
      },
    }

    const mainChart = createChart(mainEl, {
      ...baseOpts,
      timeScale: {
        borderColor: 'rgba(42, 46, 57, 0.8)',
        visible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      width: mainEl.clientWidth,
      height: mainEl.clientHeight,
    })

    const subChart = createChart(subEl, {
      ...baseOpts,
      timeScale: {
        borderColor: 'rgba(42, 46, 57, 0.8)',
        timeVisible: intraday,
        secondsVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        tickMarkFormatter: (t: Time, tickMarkType: TickMarkType) =>
          intraday ? formatTwClock(t) : formatDailyTick(t, tickMarkType),
      },
      width: subEl.clientWidth,
      height: subEl.clientHeight,
    })

    mainChartRef.current = mainChart
    subChartRef.current = subChart

    // Pad remaining minutes up to 13:30 with whitespace so 1D always frames the full 09:00-13:30 session
    const whitespaceTail: { time: Time }[] = []
    if (intraday && history.sessionEnd) {
      const lastTs = Number(history.candles[history.candles.length - 1]?.time ?? 0)
      if (lastTs > 0 && lastTs < history.sessionEnd) {
        for (let ts = lastTs + 60; ts <= history.sessionEnd; ts += 60) {
          whitespaceTail.push({ time: ts as Time })
        }
      }
    }

    // --- Main Price Series ---
    const candleMap = new Map(history.candles.map((c) => [String(c.time), c]))
    const volMap = new Map(history.volumes.map((v) => [String(v.time), v.value]))
    const vwapMap = new Map((history.vwap ?? []).map((p) => [String(p.time), p.value]))
    const eventMap = new Map<string, ChartEvent[]>()
    for (const ev of history.events ?? []) {
      if (!ev.time) continue
      const arr = eventMap.get(ev.time) ?? []
      arr.push(ev)
      eventMap.set(ev.time, arr)
    }

    const baselinePrice = history.previousClose ?? quote?.previousClose ?? history.candles[0]?.open ?? null

    if (intraday && baselinePrice !== null) {
      const s = mainChart.addBaselineSeries({
        baseValue: { type: 'price', price: baselinePrice },
        topLineColor: colors.upHex,
        topFillColor1: `${colors.upHex}40`,
        topFillColor2: `${colors.upHex}05`,
        bottomLineColor: colors.downHex,
        bottomFillColor1: `${colors.downHex}05`,
        bottomFillColor2: `${colors.downHex}40`,
        lineWidth: 2,
      })
      s.setData([
        ...history.candles.map((c) => ({ time: c.time as Time, value: c.close })),
        ...whitespaceTail,
      ])
      s.createPriceLine({
        price: baselinePrice,
        color: 'rgba(148, 163, 184, 0.6)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '昨收',
      })
    } else {
      const s = mainChart.addCandlestickSeries({
        upColor: colors.upHex,
        downColor: colors.downHex,
        borderUpColor: colors.upHex,
        borderDownColor: colors.downHex,
        wickUpColor: colors.upHex,
        wickDownColor: colors.downHex,
      })
      s.setData([
        ...history.candles.map((c) => ({ ...c, time: c.time as Time })),
        ...whitespaceTail,
      ])
      if (showEvents && history.events && history.events.length > 0) {
        const markers: SeriesMarker<Time>[] = history.events
          .filter((ev) => ev.time && candleMap.has(ev.time))
          .map((ev) => {
            if (ev.type === 'dividend') {
              return {
                time: ev.time as Time,
                position: 'aboveBar',
                color: '#c084fc',
                shape: 'arrowDown',
                text: ev.short,
              }
            }
            if (ev.type === 'conference' || ev.type === 'earnings') {
              return {
                time: ev.time as Time,
                position: 'aboveBar',
                color: '#f59e0b',
                shape: 'square',
                text: ev.short,
              }
            }
            return {
              time: ev.time as Time,
              position: 'belowBar',
              color: '#38bdf8',
              shape: 'circle',
              text: ev.short,
            }
          })
        markers.sort((a, b) => String(a.time).localeCompare(String(b.time)))
        s.setMarkers(markers)
      }
    }

    // Overlays: VWAP for 1D; MA5 / MA20 / MA60 / BOLL for daily ranges
    if (intraday) {
      if (showVwap && history.vwap && history.vwap.length > 0) {
        mainChart
          .addLineSeries({
            color: '#f59e0b',
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          })
          .setData(history.vwap.map((p) => ({ time: p.time as Time, value: p.value })))
      }
    } else {
      if (showMA5 && history.ma5.length > 0) {
        mainChart
          .addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
          .setData(history.ma5.map((p) => ({ time: p.time as Time, value: p.value })))
      }
      if (showMA20 && history.ma20.length > 0) {
        mainChart
          .addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
          .setData(history.ma20.map((p) => ({ time: p.time as Time, value: p.value })))
      }
      if (showMA60 && history.ma60.length > 0) {
        mainChart
          .addLineSeries({ color: '#c084fc', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
          .setData(history.ma60.map((p) => ({ time: p.time as Time, value: p.value })))
      }
      if (showBoll && history.bbUpper.length > 0 && history.bbLower.length > 0) {
        mainChart
          .addLineSeries({
            color: 'rgba(148, 163, 184, 0.75)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
          })
          .setData(history.bbUpper.map((p) => ({ time: p.time as Time, value: p.value })))
        mainChart
          .addLineSeries({
            color: 'rgba(148, 163, 184, 0.75)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
          })
          .setData(history.bbLower.map((p) => ({ time: p.time as Time, value: p.value })))
      }
    }

    // --- Sub-Chart Series (aligned 1:1 with main candles timestamps via whitespace) ---
    if (subIndicator === 'vol') {
      const volSeries = subChart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        lastValueVisible: false,
        priceLineVisible: false,
      })
      const volEntryMap = new Map(history.volumes.map((v) => [String(v.time), v]))
      volSeries.setData([
        ...history.candles.map((c) => {
          const v = volEntryMap.get(String(c.time))
          return v
            ? {
                time: c.time as Time,
                value: v.value,
                color: v.isUp ? colors.upVol : colors.downVol,
              }
            : { time: c.time as Time }
        }),
        ...whitespaceTail,
      ])
    } else if (subIndicator === 'rsi' && history.rsi14.length > 0) {
      const rsiSeries = subChart.addLineSeries({
        color: '#a78bfa',
        lineWidth: 2,
        priceLineVisible: false,
      })
      const rsiMap = new Map(history.rsi14.map((p) => [String(p.time), p.value]))
      rsiSeries.setData([
        ...history.candles.map((c) => {
          const v = rsiMap.get(String(c.time))
          return v !== undefined ? { time: c.time as Time, value: v } : { time: c.time as Time }
        }),
        ...whitespaceTail,
      ])
      rsiSeries.createPriceLine({
        price: 70,
        color: 'rgba(246, 70, 93, 0.5)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '70',
      })
      rsiSeries.createPriceLine({
        price: 30,
        color: 'rgba(14, 203, 129, 0.5)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '30',
      })
    } else if (subIndicator === 'macd' && history.macdHist.length > 0) {
      const histSeries = subChart.addHistogramSeries({
        lastValueVisible: false,
        priceLineVisible: false,
      })
      const histMap = new Map(history.macdHist.map((h) => [String(h.time), h.value]))
      histSeries.setData([
        ...history.candles.map((c) => {
          const v = histMap.get(String(c.time))
          return v !== undefined
            ? { time: c.time as Time, value: v, color: v >= 0 ? colors.upVol : colors.downVol }
            : { time: c.time as Time }
        }),
        ...whitespaceTail,
      ])
      subChart
        .addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.macdDif.map((p) => ({ time: p.time as Time, value: p.value })))
      subChart
        .addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.macdDea.map((p) => ({ time: p.time as Time, value: p.value })))
    }

    // Draw month-start-only vertical divider lines for daily ranges
    const monthStartTimes: Time[] = []
    if (!intraday) {
      let prevYm = ''
      for (const c of history.candles) {
        const s = String(c.time)
        const ym = s.slice(0, 7)
        if (ym !== prevYm) {
          if (prevYm !== '') {
            monthStartTimes.push(c.time as Time)
          }
          prevYm = ym
        }
      }
    }

    const updateMonthLines = () => {
      const container = monthLinesRef.current
      if (!container) return
      if (intraday || monthStartTimes.length === 0) {
        container.innerHTML = ''
        return
      }
      const priceScaleW = mainChart.priceScale('right').width() || 56
      const maxX = Math.max(0, mainEl.clientWidth - priceScaleW)
      const ts = mainChart.timeScale()
      const frag = document.createDocumentFragment()
      for (const t of monthStartTimes) {
        const x = ts.timeToCoordinate(t)
        if (x === null || x < 2 || x > maxX) continue
        const line = document.createElement('div')
        line.style.position = 'absolute'
        line.style.top = '0'
        line.style.bottom = '26px'
        line.style.left = `${Math.round(x)}px`
        line.style.width = '1px'
        line.style.backgroundColor = 'rgba(148, 163, 184, 0.18)'
        frag.appendChild(line)
      }
      container.innerHTML = ''
      container.appendChild(frag)
    }

    // Sync time scales between main & sub chart
    let syncing = false
    mainChart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      updateMonthLines()
      if (syncing || !r) return
      syncing = true
      subChart.timeScale().setVisibleLogicalRange(r)
      syncing = false
    })
    subChart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (syncing || !r) return
      syncing = true
      mainChart.timeScale().setVisibleLogicalRange(r)
      syncing = false
      updateMonthLines()
    })

    const applyInitialViewport = () => {
      const total = history.candles.length
      if (!intraday && history.initialBars && history.initialBars < total) {
        const from = Math.max(0, total - history.initialBars)
        const to = total - 1
        mainChart.timeScale().setVisibleLogicalRange({ from, to })
        subChart.timeScale().setVisibleLogicalRange({ from, to })
      } else {
        mainChart.timeScale().fitContent()
        subChart.timeScale().fitContent()
      }
      requestAnimationFrame(updateMonthLines)
    }

    applyInitialViewport()

    mainChart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverInfo(null)
        return
      }
      const key = String(param.time)
      const c = candleMap.get(key)
      if (!c) {
        setHoverInfo(null)
        return
      }
      setHoverInfo({
        label: intraday ? formatTwClock(param.time) : String(param.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: volMap.get(key),
        vwap: vwapMap.get(key),
        events: eventMap.get(key),
      })
    })

    let prevWidth = mainEl.clientWidth
    const ro = new ResizeObserver(() => {
      const nextWidth = mainEl.clientWidth
      if (nextWidth > 0 && mainEl.clientHeight > 0) {
        mainChart.applyOptions({ width: nextWidth, height: mainEl.clientHeight })
      }
      if (subEl.clientWidth > 0 && subEl.clientHeight > 0) {
        subChart.applyOptions({ width: subEl.clientWidth, height: subEl.clientHeight })
      }
      if (prevWidth === 0 && nextWidth > 0) {
        applyInitialViewport()
      } else {
        requestAnimationFrame(updateMonthLines)
      }
      prevWidth = nextWidth
    })
    ro.observe(mainEl)
    ro.observe(subEl)

    // Zoom chart only on Ctrl + Wheel (or Cmd + Wheel); plain mouse wheel scrolls the page normally
    const totalSlots = history.candles.length + whitespaceTail.length
    const handleCtrlWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()

      const ts = mainChart.timeScale()
      const currentRange = ts.getVisibleLogicalRange()
      if (!currentRange) return

      const span = currentRange.to - currentRange.from
      if (span <= 0) return

      const zoomFactor = e.deltaY > 0 ? 1.15 : 1 / 1.15
      const minBars = 5
      const maxBars = Math.max(totalSlots, minBars)
      const nextSpan = Math.min(maxBars, Math.max(minBars, span * zoomFactor))

      const rect = mainEl.getBoundingClientRect()
      const priceScaleWidth = mainChart.priceScale('right').width() || 56
      const plotWidth = Math.max(1, rect.width - priceScaleWidth)
      const relX = Math.min(1, Math.max(0, (e.clientX - rect.left) / plotWidth))
      const anchor = currentRange.from + span * relX

      let nextFrom = anchor - nextSpan * relX
      let nextTo = anchor + nextSpan * (1 - relX)

      const maxIdx = Math.max(0, totalSlots - 1)
      if (nextTo > maxIdx) {
        nextFrom -= nextTo - maxIdx
        nextTo = maxIdx
      }
      if (nextFrom < 0) {
        nextTo = Math.min(maxIdx, nextTo - nextFrom)
        nextFrom = 0
      }

      ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo })
    }

    mainEl.addEventListener('wheel', handleCtrlWheel, { passive: false })
    subEl.addEventListener('wheel', handleCtrlWheel, { passive: false })

    return () => {
      mainEl.removeEventListener('wheel', handleCtrlWheel)
      subEl.removeEventListener('wheel', handleCtrlWheel)
      ro.disconnect()
      mainChart.remove()
      subChart.remove()
      mainChartRef.current = null
      subChartRef.current = null
    }
  }, [
    history,
    quote?.previousClose,
    rangeResetTick,
    showVwap,
    showMA5,
    showMA20,
    showMA60,
    showBoll,
    showEvents,
    subIndicator,
    colors.upHex,
    colors.downHex,
    colors.upVol,
    colors.downVol,
  ])

  const hasOrderBook = (quote?.bids?.length ?? 0) > 0 || (quote?.asks?.length ?? 0) > 0

  const hoverDiff =
    hoverInfo && refPrevClose !== null && refPrevClose !== 0
      ? {
          change: hoverInfo.close - refPrevClose,
          pct: ((hoverInfo.close - refPrevClose) / refPrevClose) * 100,
        }
      : null

  return (
    <div className="space-y-3">
      {/* Controls Bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        {/* Timeframe */}
        <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded-md border border-[#232936]">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => {
                if (range === r.key) {
                  setRangeResetTick((n) => n + 1)
                } else {
                  onRangeChange(r.key)
                }
              }}
              className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                range === r.key
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {/* Overlays + Chart Type */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {isIntradayRange ? (
            <button
              type="button"
              onClick={() => setShowVwap((v) => !v)}
              className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                showVwap
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-[#232936] text-slate-500'
              }`}
            >
              均價 VWAP
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowMA5((v) => !v)}
                className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                  showMA5
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-[#232936] text-slate-500'
                }`}
              >
                MA5
              </button>
              <button
                type="button"
                onClick={() => setShowMA20((v) => !v)}
                className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                  showMA20
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-[#232936] text-slate-500'
                }`}
              >
                MA20
              </button>
              <button
                type="button"
                onClick={() => setShowMA60((v) => !v)}
                className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                  showMA60
                    ? 'border-purple-500/50 bg-purple-500/15 text-purple-300'
                    : 'border-[#232936] text-slate-500'
                }`}
              >
                MA60
              </button>
              <button
                type="button"
                onClick={() => setShowBoll((v) => !v)}
                className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                  showBoll
                    ? 'border-slate-400/60 bg-slate-500/20 text-slate-200'
                    : 'border-[#232936] text-slate-500'
                }`}
              >
                BOLL
              </button>
              <button
                type="button"
                onClick={() => setShowEvents((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                  showEvents
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-[#232936] text-slate-500'
                }`}
                title="於 K 線圖標示月營收公告(營)、除息(息)、法說會(法)"
              >
                <Calendar className="w-3 h-3" />
                行事曆
              </button>
            </>
          )}
        </div>
      </div>

      {/* OHLC / Intraday Readout */}
      <div className="min-h-4 flex items-center gap-3 text-[11px] text-slate-400 tabular-nums overflow-x-auto no-scrollbar">
        {hoverInfo ? (
          isIntraday ? (
            <>
              <span className="text-slate-200 font-medium">
                {history?.sessionDate ? `${history.sessionDate} ` : ''}
                {hoverInfo.label}
              </span>
              <span className="text-slate-100 font-semibold">價 {formatPrice(hoverInfo.close)}</span>
              {hoverDiff && (
                <span
                  className={`font-medium ${
                    hoverDiff.change > 0
                      ? colors.upText
                      : hoverDiff.change < 0
                        ? colors.downText
                        : 'text-slate-300'
                  }`}
                >
                  {formatSigned(hoverDiff.change)} ({formatSigned(hoverDiff.pct, '%')})
                </span>
              )}
              {hoverInfo.vwap !== undefined && (
                <span className="text-amber-300">均 {formatPrice(hoverInfo.vwap)}</span>
              )}
              {hoverInfo.volume !== undefined && (
                <span>量 {formatLots(hoverInfo.volume)}</span>
              )}
            </>
          ) : (
            <>
              <span className="text-slate-200 font-medium shrink-0">{hoverInfo.label}</span>
              <span className="shrink-0">開 {formatPrice(hoverInfo.open)}</span>
              <span className="shrink-0">高 {formatPrice(hoverInfo.high)}</span>
              <span className="shrink-0">低 {formatPrice(hoverInfo.low)}</span>
              <span className="text-slate-100 font-semibold shrink-0">收 {formatPrice(hoverInfo.close)}</span>
              {showEvents && hoverInfo.events && hoverInfo.events.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-sky-300 font-medium whitespace-nowrap">
                  {hoverInfo.events.map((ev, i) => (
                    <span
                      key={`${ev.type}-${i}`}
                      className={`px-1.5 py-0.5 rounded text-[10px] border ${
                        ev.type === 'dividend'
                          ? 'bg-purple-500/15 text-purple-200 border-purple-500/35'
                          : ev.type === 'conference' || ev.type === 'earnings'
                            ? 'bg-amber-500/15 text-amber-200 border-amber-500/35'
                            : 'bg-sky-500/15 text-sky-200 border-sky-500/35'
                      }`}
                    >
                      {ev.detail}
                    </span>
                  ))}
                </span>
              )}
            </>
          )
        ) : isIntraday ? (
          <span className="text-slate-500">
            {history?.sessionDate ? `${history.sessionDate} ` : ''}
            當日分時走勢 (09:00–13:30)
            {refPrevClose !== null ? ` · 昨收 ${formatPrice(refPrevClose)}` : ''}
            {' · Ctrl+滾輪縮放'}
          </span>
        ) : (
          <span className="text-slate-500">
            滑動檢視每日開高低收{showEvents ? ' · 營=月營收 / 息=除息 / 法=法說' : ''} · Ctrl+滾輪縮放
          </span>
        )}
      </div>

      {/* Upcoming Calendar Events Strip */}
      {!isIntraday && showEvents && history?.upcomingEvents && history.upcomingEvents.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap text-[11px] bg-[#0b0e11] border border-[#1e2433] rounded px-2.5 py-1">
          <span className="text-slate-400 font-medium inline-flex items-center gap-1">
            <Calendar className="w-3 h-3 text-amber-400" />
            預告行事曆
          </span>
          {history.upcomingEvents.map((ev, i) => (
            <span
              key={`${ev.type}-${ev.date}-${i}`}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border font-mono ${
                ev.type === 'dividend'
                  ? 'bg-purple-500/15 text-purple-200 border-purple-500/35'
                  : 'bg-amber-500/15 text-amber-200 border-amber-500/35'
              }`}
            >
              <span>{ev.date}</span>
              <span className="font-sans font-medium">{ev.title}</span>
            </span>
          ))}
        </div>
      )}

      {/* Main Chart + Sub Chart */}
      <div className="relative rounded-md border border-[#1e2433] bg-[#0e121a] overflow-hidden">
        <div ref={monthLinesRef} className="pointer-events-none absolute inset-0 z-[1]" />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0e121a]/80 z-10">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
              載入技術走勢中...
            </div>
          </div>
        )}
        {error && !loading && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-red-400 z-10">
            {error}
          </div>
        )}

        <div ref={mainContainerRef} className="w-full h-[270px] sm:h-[320px]" />

        {/* Sub-indicator Switcher Header */}
        <div className="px-2.5 py-1 border-t border-[#1e2433] bg-[#111622] flex items-center justify-between">
          <div className="flex items-center gap-1">
            {(
              [
                { key: 'vol', label: '成交量 VOL' },
                { key: 'rsi', label: 'RSI (14)' },
                { key: 'macd', label: 'MACD (12,26,9)' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setSubIndicator(item.key)}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  subIndicator === item.key
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          {subIndicator === 'macd' && (
            <div className="flex items-center gap-2 text-[10px] text-slate-400">
              <span className="text-amber-400">DIF</span>
              <span className="text-sky-400">DEA</span>
            </div>
          )}
        </div>

        <div ref={subContainerRef} className="w-full h-[110px] sm:h-[125px]" />
      </div>

      {/* Compact 買賣五檔 (when TWSE MIS order book data is available) */}
      {hasOrderBook && (
        <div className="rounded-md border border-[#232936] bg-[#0f131c] p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold text-slate-300">最佳五檔委買 / 委賣</span>
            <span className="text-[10px] text-slate-500">單位：張</span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[11px] tabular-nums">
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-500 pb-0.5 border-b border-[#1e2433]">
                <span>委買量</span>
                <span>委買價</span>
              </div>
              {(quote?.bids ?? []).map((b, i) => (
                <div key={i} className="flex justify-between">
                  <span className="text-slate-300">{formatLots(b.volume)}</span>
                  <span className={`font-semibold ${colors.upText}`}>{formatPrice(b.price)}</span>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-500 pb-0.5 border-b border-[#1e2433]">
                <span>委賣價</span>
                <span>委賣量</span>
              </div>
              {(quote?.asks ?? []).map((a, i) => (
                <div key={i} className="flex justify-between">
                  <span className={`font-semibold ${colors.downText}`}>{formatPrice(a.price)}</span>
                  <span className="text-slate-300">{formatLots(a.volume)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
