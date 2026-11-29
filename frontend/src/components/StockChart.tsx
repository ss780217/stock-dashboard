import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts'
import { Calendar, Loader2 } from 'lucide-react'
import type { ChartEvent, ColorMode, StockHistory, StockQuote, SubIndicator, TimeRange } from '../types'
import { formatLots, formatPrice, formatSigned, getTrendColors } from '../utils/format'
import { InfoTooltip } from './InfoTooltip'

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

interface ChartSignalBadge {
  time: string
  kind: 'breakout' | 'breakdown' | 'oversold' | 'divergence'
  short: string
  detail: string
  position: 'aboveBar' | 'belowBar'
  color: string
  shape: 'arrowUp' | 'arrowDown'
}

interface SupportResistanceLevels {
  resistance20: number | null
  support20: number | null
  volKeyPrice: number | null
  volKeyLabel: string | null
  volKeyColor: string | null
  volKeyDate: string | null
}

function computeChartOverlays(history: StockHistory | null): {
  sr: SupportResistanceLevels
  signals: ChartSignalBadge[]
  signalMap: Map<string, ChartSignalBadge[]>
} {
  const emptySr: SupportResistanceLevels = {
    resistance20: null,
    support20: null,
    volKeyPrice: null,
    volKeyLabel: null,
    volKeyColor: null,
    volKeyDate: null,
  }
  const signalMap = new Map<string, ChartSignalBadge[]>()
  if (!history || history.isIntraday || history.candles.length < 20) {
    return { sr: emptySr, signals: [], signalMap }
  }

  const candles = history.candles
  const n = candles.length
  const volByTime = new Map(history.volumes.map((v) => [String(v.time), v.value]))
  const ma20ByTime = new Map(history.ma20.map((p) => [String(p.time), p.value]))
  const kByTime = new Map((history.kdK ?? []).map((p) => [String(p.time), p.value]))
  const dByTime = new Map((history.kdD ?? []).map((p) => [String(p.time), p.value]))

  // 1. Support / Resistance (20D high/low + 60D highest-volume key bar defense line)
  const tail20 = candles.slice(-20)
  const resistance20 = Math.max(...tail20.map((c) => c.high))
  const support20 = Math.min(...tail20.map((c) => c.low))

  const tail60 = candles.slice(-Math.min(60, n))
  const vols60 = tail60.map((c) => volByTime.get(String(c.time)) ?? 0)
  const avgVol60 = vols60.reduce((s, v) => s + v, 0) / Math.max(1, vols60.length)
  let maxIdx = -1
  let maxVol = 0
  for (let i = 0; i < tail60.length; i++) {
    if (vols60[i] > maxVol) {
      maxVol = vols60[i]
      maxIdx = i
    }
  }

  let volKeyPrice: number | null = null
  let volKeyLabel: string | null = null
  let volKeyColor: string | null = null
  let volKeyDate: string | null = null
  if (maxIdx >= 0 && avgVol60 > 0 && maxVol >= avgVol60 * 1.6) {
    const kc = tail60[maxIdx]
    const isBullBar = kc.close >= kc.open
    const candidatePrice = isBullBar ? kc.low : kc.high
    const distinctFromRes = Math.abs(candidatePrice - resistance20) / Math.max(1e-6, resistance20) > 0.012
    const distinctFromSup = Math.abs(candidatePrice - support20) / Math.max(1e-6, support20) > 0.012
    if (distinctFromRes && distinctFromSup) {
      volKeyPrice = candidatePrice
      volKeyLabel = isBullBar ? '爆量撐' : '爆量壓'
      volKeyColor = isBullBar ? 'rgba(245, 158, 11, 0.8)' : 'rgba(168, 85, 247, 0.8)'
      volKeyDate = String(kc.time)
    }
  }

  // 2. Compute OBV & OBV MA10 for v1.0-verified high-level volume-price divergence
  const obv: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const v = volByTime.get(String(candles[i].time)) ?? 0
    if (candles[i].close > candles[i - 1].close) obv[i] = obv[i - 1] + v
    else if (candles[i].close < candles[i - 1].close) obv[i] = obv[i - 1] - v
    else obv[i] = obv[i - 1]
  }

  // 3. Turning signals with 4-bar cooldown per kind to avoid visual clutter
  const signals: ChartSignalBadge[] = []
  const lastFired: Record<ChartSignalBadge['kind'], number> = {
    breakout: -99,
    breakdown: -99,
    oversold: -99,
    divergence: -99,
  }

  for (let i = 20; i < n; i++) {
    const c = candles[i]
    const prev = candles[i - 1]
    const t = String(c.time)
    const prevT = String(prev.time)
    const curVol = volByTime.get(t) ?? 0

    let sumVol5 = 0
    for (let j = i - 5; j < i; j++) {
      sumVol5 += volByTime.get(String(candles[j].time)) ?? 0
    }
    const avgVol5 = sumVol5 / 5
    const volRatio = avgVol5 > 0 ? curVol / avgVol5 : 0

    let prevHigh20 = -Infinity
    let prevLow20 = Infinity
    for (let j = i - 20; j < i; j++) {
      if (candles[j].high > prevHigh20) prevHigh20 = candles[j].high
      if (candles[j].low < prevLow20) prevLow20 = candles[j].low
    }

    const curMa20 = ma20ByTime.get(t)
    const prevMa20 = ma20ByTime.get(prevT)
    const pctChg = prev.close > 0 ? ((c.close - prev.close) / prev.close) * 100 : 0

    const pushSig = (sig: ChartSignalBadge) => {
      signals.push(sig)
      const list = signalMap.get(sig.time) ?? []
      list.push(sig)
      signalMap.set(sig.time, list)
      lastFired[sig.kind] = i
    }

    // 突: Volume breakout above 20D high
    if (
      i - lastFired.breakout >= 4 &&
      c.close > prevHigh20 &&
      c.close > c.open &&
      volRatio >= 1.5
    ) {
      pushSig({
        time: t,
        kind: 'breakout',
        short: '突',
        detail: `▲突破 帶量突破20日高 (${volRatio.toFixed(1)}x)`,
        position: 'belowBar',
        color: '#f6465d',
        shape: 'arrowUp',
      })
    }

    // 破: Volume breakdown below 20D low OR sharp break below MA20
    const brokeLow20 = c.close < prevLow20 && c.close < c.open && volRatio >= 1.3
    const brokeMa20 =
      curMa20 !== undefined &&
      prevMa20 !== undefined &&
      prev.close >= prevMa20 &&
      c.close < curMa20 &&
      pctChg <= -2.5 &&
      volRatio >= 1.3
    if (i - lastFired.breakdown >= 4 && (brokeLow20 || brokeMa20)) {
      pushSig({
        time: t,
        kind: 'breakdown',
        short: '破',
        detail: brokeLow20
          ? `▼跌破 帶量跌破20日低 (${volRatio.toFixed(1)}x)`
          : `▼跌破 帶量長黑跌破月線 (${pctChg.toFixed(1)}%)`,
        position: 'aboveBar',
        color: '#0ecb81',
        shape: 'arrowDown',
      })
    }

    // 超: KD oversold golden cross (prevK < 25 & cross up)
    const curK = kByTime.get(t)
    const curD = dByTime.get(t)
    const prevK = kByTime.get(prevT)
    const prevD = dByTime.get(prevT)
    if (
      i - lastFired.oversold >= 5 &&
      curK !== undefined &&
      curD !== undefined &&
      prevK !== undefined &&
      prevD !== undefined &&
      prevK < 25 &&
      prevK <= prevD &&
      curK > curD
    ) {
      pushSig({
        time: t,
        kind: 'oversold',
        short: '超',
        detail: `▲超賣 KD低檔黃金交叉 (K${curK.toFixed(0)})`,
        position: 'belowBar',
        color: '#f59e0b',
        shape: 'arrowUp',
      })
    }

    // 背: v1.0-verified high-level divergence (K > 80 & OBV < OBV_MA10)
    if (i >= 29 && i - lastFired.divergence >= 5 && curK !== undefined && curK > 80) {
      let obvSum10 = 0
      for (let j = i - 9; j <= i; j++) obvSum10 += obv[j]
      const obvMa10 = obvSum10 / 10
      if (obv[i] < obvMa10) {
        pushSig({
          time: t,
          kind: 'divergence',
          short: '背',
          detail: `▼背離 高檔量價背離 (K${curK.toFixed(0)}/OBV轉弱)`,
          position: 'aboveBar',
          color: '#c084fc',
          shape: 'arrowDown',
        })
      }
    }
  }

  return {
    sr: { resistance20, support20, volKeyPrice, volKeyLabel, volKeyColor, volKeyDate },
    signals,
    signalMap,
  }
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
  const srRailRef = useRef<HTMLDivElement>(null)
  const mainChartRef = useRef<IChartApi | null>(null)
  const subChartRef = useRef<IChartApi | null>(null)

  const isIntradayRange = range === '1d'

  const [rangeResetTick, setRangeResetTick] = useState(0)
  const [showVwap, setShowVwap] = useState(true)
  const [showMA5, setShowMA5] = useState(true)
  const [showMA20, setShowMA20] = useState(true)
  const [showMA60, setShowMA60] = useState(true)
  const [showBoll, setShowBoll] = useState(false)
  const [showSR, setShowSR] = useState(true)
  const [showSignals, setShowSignals] = useState(true)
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
    signals?: ChartSignalBadge[]
  } | null>(null)

  const overlays = useMemo(() => computeChartOverlays(history), [history])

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
    let candleSeries: ISeriesApi<'Candlestick'> | null = null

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
      candleSeries = s
      s.setData([
        ...history.candles.map((c) => ({ ...c, time: c.time as Time })),
        ...whitespaceTail,
      ])

      // Horizontal Support / Resistance Price Lines (axis label only on right; title rendered on left edge so latest candles stay unobstructed)
      if (showSR) {
        const { resistance20, support20, volKeyPrice, volKeyLabel, volKeyColor } = overlays.sr
        if (resistance20 !== null) {
          s.createPriceLine({
            price: resistance20,
            color: 'rgba(246, 70, 93, 0.72)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: '',
          })
        }
        if (support20 !== null) {
          s.createPriceLine({
            price: support20,
            color: 'rgba(14, 203, 129, 0.72)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: '',
          })
        }
        if (volKeyPrice !== null && volKeyLabel && volKeyColor) {
          s.createPriceLine({
            price: volKeyPrice,
            color: volKeyColor,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: '',
          })
        }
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
    } else if (subIndicator === 'kd' && history.kdK && history.kdK.length > 0) {
      const kSeries = subChart.addLineSeries({
        color: '#f59e0b',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
      })
      const dSeries = subChart.addLineSeries({
        color: '#38bdf8',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: true,
      })
      const kMap = new Map(history.kdK.map((p) => [String(p.time), p.value]))
      const dMap = new Map((history.kdD ?? []).map((p) => [String(p.time), p.value]))
      kSeries.setData([
        ...history.candles.map((c) => {
          const v = kMap.get(String(c.time))
          return v !== undefined ? { time: c.time as Time, value: v } : { time: c.time as Time }
        }),
        ...whitespaceTail,
      ])
      dSeries.setData([
        ...history.candles.map((c) => {
          const v = dMap.get(String(c.time))
          return v !== undefined ? { time: c.time as Time, value: v } : { time: c.time as Time }
        }),
        ...whitespaceTail,
      ])
      kSeries.createPriceLine({
        price: 80,
        color: 'rgba(246, 70, 93, 0.5)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '80',
      })
      kSeries.createPriceLine({
        price: 20,
        color: 'rgba(14, 203, 129, 0.5)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '20',
      })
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
      if (intraday) {
        container.innerHTML = ''
        return
      }
      const priceScaleW = mainChart.priceScale('right').width() || 56
      const maxX = Math.max(0, mainEl.clientWidth - priceScaleW)
      const mainH = mainEl.clientHeight || 280
      const ts = mainChart.timeScale()
      const frag = document.createDocumentFragment()

      // 1. Month-start vertical divider lines
      for (const t of monthStartTimes) {
        const x = ts.timeToCoordinate(t)
        if (x === null || x < 2 || x > maxX) continue
        const line = document.createElement('div')
        line.style.position = 'absolute'
        line.style.top = '0'
        line.style.bottom = '26px'
        line.style.left = `${Math.round(x)}px`
        line.style.width = '1px'
        line.style.backgroundColor = 'rgba(148, 163, 184, 0.16)'
        frag.appendChild(line)
      }

      // 2. TradingView-style bottom-rail circular calendar icons (營 / 息 / 法)
      if (history.events && history.events.length > 0) {
        let lastEvX = -999
        for (const ev of history.events) {
          if (!ev.time || !candleMap.has(ev.time)) continue
          const x = ts.timeToCoordinate(ev.time as Time)
          if (x === null || x < 12 || x > maxX - 12) continue
          if (Math.abs(x - lastEvX) < 22) continue
          lastEvX = x

          const badge = document.createElement('div')
          badge.textContent =
            ev.type === 'dividend' ? '息' : ev.type === 'conference' || ev.type === 'earnings' ? '法' : '營'
          badge.style.position = 'absolute'
          badge.style.left = `${Math.round(x)}px`
          badge.style.top = `${Math.max(8, mainH - 22)}px`
          badge.style.transform = 'translateX(-50%)'
          badge.style.width = '18px'
          badge.style.height = '18px'
          badge.style.borderRadius = '9999px'
          badge.style.display = 'flex'
          badge.style.alignItems = 'center'
          badge.style.justifyContent = 'center'
          badge.style.fontSize = '10px'
          badge.style.fontWeight = '700'
          badge.style.lineHeight = '1'
          badge.style.boxShadow = '0 1px 4px rgba(0,0,0,0.6)'
          if (ev.type === 'dividend') {
            badge.style.background = 'rgba(88, 28, 135, 0.85)'
            badge.style.border = '1px solid rgba(192, 132, 252, 0.85)'
            badge.style.color = '#f3e8ff'
          } else if (ev.type === 'conference' || ev.type === 'earnings') {
            badge.style.background = 'rgba(120, 53, 15, 0.85)'
            badge.style.border = '1px solid rgba(251, 191, 36, 0.85)'
            badge.style.color = '#fef3c7'
          } else {
            badge.style.background = 'rgba(12, 74, 110, 0.85)'
            badge.style.border = '1px solid rgba(56, 189, 248, 0.85)'
            badge.style.color = '#e0f2fe'
          }
          frag.appendChild(badge)
        }
      }

      // 3. Crisp HTML pill callouts for turning signals (▲突破 / ▼跌破 / ▲超賣 / ▼背離)
      if (showSignals && candleSeries && overlays.signals.length > 0) {
        const pillMeta: Record<
          ChartSignalBadge['kind'],
          { text: string; bg: string; fg: string; border: string }
        > = {
          breakout: {
            text: '▲突破',
            bg: 'rgba(246, 70, 93, 0.92)',
            fg: '#ffffff',
            border: 'rgba(255, 160, 175, 0.7)',
          },
          breakdown: {
            text: '▼跌破',
            bg: 'rgba(14, 203, 129, 0.92)',
            fg: '#041c12',
            border: 'rgba(110, 231, 183, 0.75)',
          },
          oversold: {
            text: '▲超賣',
            bg: 'rgba(245, 158, 11, 0.92)',
            fg: '#1a1002',
            border: 'rgba(253, 224, 71, 0.75)',
          },
          divergence: {
            text: '▼背離',
            bg: 'rgba(168, 85, 247, 0.92)',
            fg: '#ffffff',
            border: 'rgba(216, 180, 254, 0.75)',
          },
        }

        // Iterate newest -> oldest so the most recent signal wins if two collide on zoom-out
        const placedTopX: number[] = []
        const placedBotX: number[] = []
        for (let idx = overlays.signals.length - 1; idx >= 0; idx--) {
          const sig = overlays.signals[idx]
          const c = candleMap.get(sig.time)
          if (!c) continue
          const x = ts.timeToCoordinate(sig.time as Time)
          if (x === null || x < 22 || x > maxX - 22) continue

          const isAbove = sig.position === 'aboveBar'
          const lane = isAbove ? placedTopX : placedBotX
          if (lane.some((px) => Math.abs(px - x) < 42)) continue

          const anchorPrice = isAbove ? c.high : c.low
          const py = candleSeries.priceToCoordinate(anchorPrice)
          if (py === null) continue

          lane.push(x)
          const rawTop = isAbove ? py - 42 : py + 24
          const clampedTop = Math.max(6, Math.min(mainH - 44, rawTop))
          const meta = pillMeta[sig.kind]

          // Subtle vertical leader stem connecting the pill to the exact K-bar wick
          const stemTop = isAbove ? clampedTop + 18 : py + 3
          const stemBot = isAbove ? py - 3 : clampedTop
          if (stemBot - stemTop >= 4) {
            const stem = document.createElement('div')
            stem.style.position = 'absolute'
            stem.style.left = `${Math.round(x)}px`
            stem.style.top = `${Math.round(stemTop)}px`
            stem.style.width = '1px'
            stem.style.height = `${Math.round(stemBot - stemTop)}px`
            stem.style.background = meta.border
            stem.style.opacity = '0.65'
            frag.appendChild(stem)
          }

          const pill = document.createElement('div')
          pill.textContent = meta.text
          pill.style.position = 'absolute'
          pill.style.left = `${Math.round(x)}px`
          pill.style.top = `${Math.round(clampedTop)}px`
          pill.style.transform = 'translateX(-50%)'
          pill.style.padding = '1px 5px'
          pill.style.borderRadius = '4px'
          pill.style.fontSize = '10px'
          pill.style.fontWeight = '700'
          pill.style.lineHeight = '14px'
          pill.style.whiteSpace = 'nowrap'
          pill.style.background = meta.bg
          pill.style.color = meta.fg
          pill.style.border = `1px solid ${meta.border}`
          pill.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.55)'
          frag.appendChild(pill)
        }
      }

      container.innerHTML = ''
      container.appendChild(frag)

      // 4. Dedicated Left Y-Axis Rail for S/R Labels (outside candlestick plot area)
      const rail = srRailRef.current
      if (rail) {
        if (!showSR || !candleSeries) {
          rail.innerHTML = ''
        } else {
          const srItems: { price: number; label: string; bg: string; fg: string }[] = []
          if (overlays.sr.resistance20 !== null) {
            srItems.push({
              price: overlays.sr.resistance20,
              label: '20日壓',
              bg: '#f6465d',
              fg: '#ffffff',
            })
          }
          if (overlays.sr.support20 !== null) {
            srItems.push({
              price: overlays.sr.support20,
              label: '20日撐',
              bg: '#0ecb81',
              fg: '#041c12',
            })
          }
          if (overlays.sr.volKeyPrice !== null && overlays.sr.volKeyLabel) {
            const isSup = overlays.sr.volKeyLabel === '爆量撐'
            srItems.push({
              price: overlays.sr.volKeyPrice,
              label: overlays.sr.volKeyLabel,
              bg: isSup ? '#f59e0b' : '#a855f7',
              fg: isSup ? '#1a1002' : '#ffffff',
            })
          }

          const positioned = srItems
            .map((it) => ({ ...it, py: candleSeries.priceToCoordinate(it.price) }))
            .filter((it): it is typeof it & { py: number } => it.py !== null && it.py >= 6 && it.py <= mainH - 12)
            .sort((a, b) => a.py - b.py)

          const railFrag = document.createDocumentFragment()
          let prevTop = -999
          for (const it of positioned) {
            let top = Math.round(it.py - 8)
            if (top < prevTop + 17) top = prevTop + 17
            top = Math.max(2, Math.min(mainH - 18, top))
            prevTop = top

            const tag = document.createElement('div')
            tag.textContent = it.label
            tag.style.position = 'absolute'
            tag.style.left = '2px'
            tag.style.right = '2px'
            tag.style.top = `${top}px`
            tag.style.height = '16px'
            tag.style.borderRadius = '3px'
            tag.style.display = 'flex'
            tag.style.alignItems = 'center'
            tag.style.justifyContent = 'center'
            tag.style.fontSize = '10px'
            tag.style.fontWeight = '700'
            tag.style.lineHeight = '1'
            tag.style.background = it.bg
            tag.style.color = it.fg
            railFrag.appendChild(tag)
          }
          rail.innerHTML = ''
          rail.appendChild(railFrag)
        }
      }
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
        signals: showSignals ? overlays.signalMap.get(key) : undefined,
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
    showSR,
    showSignals,
    overlays,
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
              {(() => {
                const lastC = history?.candles?.[history.candles.length - 1]?.close
                const m5 = history?.ma5?.[history.ma5.length - 1]?.value
                const m20 = history?.ma20?.[history.ma20.length - 1]?.value
                const m60 = history?.ma60?.[history.ma60.length - 1]?.value
                const bbU = history?.bbUpper?.[history.bbUpper.length - 1]?.value
                const bbL = history?.bbLower?.[history.bbLower.length - 1]?.value

                const maVerdict = (label: string, val: number | undefined) => {
                  if (lastC === undefined || val === undefined || val <= 0) return `點擊可顯示／隱藏 ${label} 均線。`
                  const diff = ((lastC - val) / val) * 100
                  return diff >= 0
                    ? `現價在 ${label}（${formatPrice(val)}）上方 ${formatSigned(diff, '%', 1)}，${label} 目前為下方支撐。`
                    : `現價在 ${label}（${formatPrice(val)}）下方 ${formatSigned(diff, '%', 1)}，${label} 目前為上方短壓。`
                }

                const bollVerdict =
                  lastC === undefined || bbU === undefined || bbL === undefined || m20 === undefined || m20 <= 0
                    ? '點擊可顯示／隱藏布林通道（20日均線 ± 2倍標準差）。'
                    : (() => {
                        const bw = ((bbU - bbL) / m20) * 100
                        const posText =
                          lastC >= bbU * 0.99
                            ? '股價已觸及布林上軌，短線偏強但也偏過熱'
                            : lastC <= bbL * 1.01
                              ? '股價已觸及布林下軌，短線進入超賣邊緣'
                              : '股價位於通道內部運行'
                        const bwText = bw < 12 ? `；帶寬僅 ${bw.toFixed(1)}%（壓縮整理，留意即將出量變盤）` : `（帶寬 ${bw.toFixed(1)}%）`
                        return `上軌 ${formatPrice(bbU)} / 下軌 ${formatPrice(bbL)}，${posText}${bwText}。`
                      })()

                return (
                  <>
                    <InfoTooltip
                      guide={{
                        title: '5 日均線（MA5 週線）',
                        verdict: maVerdict('5日線', m5),
                        meaning: '代表近 1 週短線平均成本，強勢股通常沿 5 日線上攻。',
                      }}
                    >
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
                    </InfoTooltip>
                    <InfoTooltip
                      guide={{
                        title: '20 日均線（MA20 月線）',
                        verdict: maVerdict('月線', m20),
                        meaning: '代表近 1 個月中期成本，是判斷波段多空最重要的生命線。',
                      }}
                    >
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
                    </InfoTooltip>
                    <InfoTooltip
                      guide={{
                        title: '60 日均線（MA60 季線）',
                        verdict: maVerdict('季線', m60),
                        meaning: '代表近 1 季法人與波段資金成本，站穩季線屬中期多頭架構。',
                      }}
                    >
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
                    </InfoTooltip>
                    <InfoTooltip
                      guide={{
                        title: '布林通道（BOLL 20, 2）',
                        verdict: bollVerdict,
                        meaning: '以月線為中軌、上下 2 倍標準差為壓力／支撐帶；帶寬壓縮 (<12%) 常為大行情前兆。',
                      }}
                    >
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
                    </InfoTooltip>
                    <InfoTooltip
                      guide={{
                        title: '水平支撐／壓力線（20日區間 + 60日爆量主力線）',
                        verdict: (() => {
                          const { resistance20, support20, volKeyPrice, volKeyLabel } = overlays.sr
                          if (lastC === undefined || resistance20 === null || support20 === null) {
                            return '點擊可顯示／隱藏 20 日壓力、20 日支撐與爆量關鍵 K 防守價。'
                          }
                          const distRes = ((resistance20 - lastC) / lastC) * 100
                          const distSup = ((lastC - support20) / lastC) * 100
                          const keyPart =
                            volKeyPrice !== null && volKeyLabel
                              ? `；${volKeyLabel} ${formatPrice(volKeyPrice)}`
                              : ''
                          return `20日壓力 ${formatPrice(resistance20)}（距 +${distRes.toFixed(1)}%）、20日支撐 ${formatPrice(support20)}（距 -${distSup.toFixed(1)}%）${keyPart}。`
                        })(),
                        meaning: '紅虛線為近 20 日前高壓力、綠虛線為近 20 日前低支撐；點狀線為近 60 日最大量關鍵 K 的主力防守價（爆量撐／爆量壓）。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setShowSR((v) => !v)}
                        className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                          showSR
                            ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                            : 'border-[#232936] text-slate-500'
                        }`}
                      >
                        支撐壓力
                      </button>
                    </InfoTooltip>
                    <InfoTooltip
                      guide={{
                        title: 'K 線轉折訊號（▲突破 / ▼跌破 / ▲超賣 / ▼背離）',
                        verdict: (() => {
                          const latest = overlays.signals[overlays.signals.length - 1]
                          if (!latest) return '目前圖表區間內無顯著帶量突破／跌破或背離訊號。'
                          return `最近一次訊號：${latest.time} ${latest.detail}（共標記 ${overlays.signals.length} 次，移動游標至該 K 棒可看詳情）。`
                        })(),
                        meaning: [
                          '▲突破：帶量(≥1.5x)收紅突破20日高',
                          '▼跌破：帶量跌破20日低或長黑破月線',
                          '▲超賣：KD低檔(<25)黃金交叉',
                          '▼背離：KD>80且OBV轉弱（v1.0實證5日跌率59.2%）',
                        ].join('\n'),
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setShowSignals((v) => !v)}
                        className={`px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer ${
                          showSignals
                            ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                            : 'border-[#232936] text-slate-500'
                        }`}
                      >
                        轉折訊號
                      </button>
                    </InfoTooltip>
                  </>
                )
              })()}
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
              {hoverInfo.signals && hoverInfo.signals.length > 0 && (
                <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
                  {hoverInfo.signals.map((sig, i) => (
                    <span
                      key={`${sig.kind}-${i}`}
                      className={`px-1.5 py-0.5 rounded text-[10px] border ${
                        sig.kind === 'breakout'
                          ? 'bg-[#f6465d]/20 text-rose-200 border-[#f6465d]/45'
                          : sig.kind === 'breakdown'
                            ? 'bg-[#0ecb81]/20 text-emerald-200 border-[#0ecb81]/45'
                            : sig.kind === 'oversold'
                              ? 'bg-amber-500/20 text-amber-200 border-amber-500/45'
                              : 'bg-purple-500/20 text-purple-200 border-purple-500/45'
                      }`}
                    >
                      {sig.detail}
                    </span>
                  ))}
                </span>
              )}
              {hoverInfo.events && hoverInfo.events.length > 0 && (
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
            滑動檢視每日開高低收 · 底部 營=月營收 / 息=除息 / 法=法說 · Ctrl+滾輪縮放
          </span>
        )}
      </div>

      {/* AI One-Line Comprehensive Stock Diagnosis */}
      {!isIntraday && history && history.candles.length >= 20 && (() => {
        const lastC = history.candles[history.candles.length - 1].close
        const m5 = history.ma5[history.ma5.length - 1]?.value
        const m20 = history.ma20[history.ma20.length - 1]?.value
        const m60 = history.ma60[history.ma60.length - 1]?.value
        const kl = history.keyLevels
        const histLast = history.macdHist[history.macdHist.length - 1]?.value

        let stanceLabel = '區間整理'
        let stanceClass = 'bg-slate-700/60 text-slate-200 border-slate-600'
        const parts: string[] = []

        if (m5 !== undefined && m20 !== undefined && m60 !== undefined) {
          if (lastC > m5 && m5 > m20 && m20 > m60) {
            stanceLabel = '多頭排列'
            stanceClass = 'bg-[#f6465d]/15 text-[#f6465d] border-[#f6465d]/35'
            parts.push('均線呈多頭排列（站穩 5/20/60 日線）')
          } else if (lastC < m5 && m5 < m20 && m20 < m60) {
            stanceLabel = '空頭承壓'
            stanceClass = 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/35'
            parts.push('均線呈空頭排列（跌破 5/20/60 日線）')
          } else if (lastC >= m5 && lastC < m20) {
            stanceLabel = '弱勢反彈'
            stanceClass = 'bg-amber-500/15 text-amber-300 border-amber-500/35'
            parts.push(`短線站回 5 日線，但仍壓在月線(${formatPrice(m20)})下方`)
          } else if (lastC >= m20 && lastC < m60) {
            stanceLabel = '築底轉強'
            stanceClass = 'bg-sky-500/15 text-sky-300 border-sky-500/35'
            parts.push(`已站上月線(${formatPrice(m20)})，上方待挑戰季線(${formatPrice(m60)})`)
          } else if (lastC >= m60) {
            stanceLabel = '多方整理'
            stanceClass = 'bg-sky-500/15 text-sky-300 border-sky-500/35'
            parts.push(`守穩季線(${formatPrice(m60)})之上，短線於月線附近震盪`)
          } else {
            parts.push(`位於月線(${formatPrice(m20)})與季線(${formatPrice(m60)})下方整理`)
          }
        }

        if (kl?.volRatio !== null && kl?.volRatio !== undefined) {
          if (kl.volRatio >= 1.8) parts.push(`今日爆量(${kl.volRatio.toFixed(2)}x)`)
          else if (kl.volRatio < 0.8) parts.push(`今日量縮(${kl.volRatio.toFixed(2)}x)`)
        }

        if (kl?.kVal !== null && kl?.kVal !== undefined) {
          if (kl.kVal > 80) parts.push(`KD(${kl.kVal.toFixed(0)})偏熱勿追高`)
          else if (kl.kVal < 25) parts.push(`KD(${kl.kVal.toFixed(0)})落入超賣區留意止跌`)
        }

        if (histLast !== undefined && histLast > 0) {
          parts.push('MACD 紅柱多方')
        } else if (histLast !== undefined && histLast < 0) {
          parts.push('MACD 綠柱偏弱')
        }

        const sigs = history.quantMeta?.signals ?? []
        if (sigs.length > 0) {
          parts.push(`觸發「${sigs.map((s) => s.label).join('、')}」`)
        }

        return (
          <div className="rounded-md bg-sky-500/8 border border-sky-500/25 px-2.5 py-1.5 flex items-center gap-2 text-[11px] leading-snug">
            <span className="text-sky-300 font-semibold shrink-0">✦ AI 綜合判讀</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold shrink-0 ${stanceClass}`}>
              {stanceLabel}
            </span>
            <span className="text-slate-200">{parts.join('，')}。</span>
          </div>
        )
      })()}

      {/* Key Levels & Position Strip */}
      {!isIntraday && history?.keyLevels && (() => {
        const kl = history.keyLevels
        const biasVerdict =
          kl.bias20Pct === null
            ? '尚無足夠月線資料可供判讀。'
            : kl.bias20Pct >= 10
              ? `正乖離達 ${formatSigned(kl.bias20Pct, '%', 1)}，短線明顯過熱、遠離月線（${kl.ma20 !== null ? formatPrice(kl.ma20) : '--'}），切忌追高，留意獲利了結拉回。`
              : kl.bias20Pct >= 5
                ? `股價強勢站穩月線上方（${formatSigned(kl.bias20Pct, '%', 1)}），多頭動能佳；追價宜控制部位或等回測短均線。`
                : kl.bias20Pct <= -6
                  ? `負乖離達 ${formatSigned(kl.bias20Pct, '%', 1)}，短線已進入超跌區，可留意量縮止跌、融資急減或法人低接反彈訊號。`
                  : `股價貼近月線（${formatSigned(kl.bias20Pct, '%', 1)}）附近整理，成本均衡，靜待出量表態方向。`

        const posVerdict =
          kl.pos20Pct >= 85
            ? `位於近 1 個月高檔區（${kl.pos20Pct.toFixed(0)}%，逼近 ${formatPrice(kl.high20)} 壓力）；帶量突破有機會走波段，量縮則易遇壓拉回。`
            : kl.pos20Pct <= 25
              ? `位於近 1 個月低檔支撐區（${kl.pos20Pct.toFixed(0)}%，接近 ${formatPrice(kl.low20)} 低點），下檔風險相對收斂，可觀察是否止跌承接。`
              : `位於近 1 個月區間中段（${kl.pos20Pct.toFixed(0)}%），上方壓力 ${formatPrice(kl.high20)}、下方支撐 ${formatPrice(kl.low20)}，屬區間震盪格局。`

        const volVerdict =
          kl.volRatio === null
            ? '尚無足夠均量資料可供判讀。'
            : kl.volRatio >= 2.0
              ? `今日明顯爆量（${kl.volRatio.toFixed(2)}x），資金大幅換手、為關鍵表態日；低檔爆量偏承接，高檔連漲爆量須提防出貨。`
              : kl.volRatio >= 1.3
                ? `成交量溫和放大（${kl.volRatio.toFixed(2)}x），市場關注度提升，搭配收紅屬於健康攻擊量。`
                : kl.volRatio < 0.8
                  ? `今日量縮觀望（${kl.volRatio.toFixed(2)}x），買賣雙方皆偏保守，待重新出量方向才會明朗。`
                  : `成交量平穩（${kl.volRatio.toFixed(2)}x），與近一週均量相當，暫無異常資金異動。`

        const kdVerdict =
          kl.kVal === null || kl.dVal === null
            ? '尚無足夠 KD 資料可供判讀。'
            : kl.kVal > 80
              ? `進入高檔超買區（K${kl.kVal.toFixed(0)} / D${kl.dVal.toFixed(0)}），短線偏熱；若同時出現 OBV 跌破 10 日線（量價背離），5 日拉回機率達 59.2%。`
              : kl.kVal < 25
                ? `進入低檔超賣區（K${kl.kVal.toFixed(0)} / D${kl.dVal.toFixed(0)}），短線賣壓已重；若搭配「融資急減」或「法人買超」，5 日反彈勝率高達 66%～73%。`
                : kl.kVal > kl.dVal
                  ? `KD 維持多方開口（K${kl.kVal.toFixed(0)} > D${kl.dVal.toFixed(0)}），短線動能偏多且尚未過熱。`
                  : `KD 呈現弱勢開口（K${kl.kVal.toFixed(0)} ≤ D${kl.dVal.toFixed(0)}），短線動能偏弱，宜等 K 值重新上穿 D 值轉強。`

        return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-[#0b0e11] border border-[#1e2433] rounded-md px-2.5 py-1.5 tabular-nums">
          <InfoTooltip
            as="div"
            guide={{
              title: '月線乖離率（BIAS 20）',
              verdict: biasVerdict,
              formula: '（最新收盤價 − MA20）÷ MA20 × 100%。',
              meaning: `目前 MA20 約 ${kl.ma20 !== null ? formatPrice(kl.ma20) : '--'}。正乖離 ≥ +8% 偏熱；負乖離 ≤ -6% 偏超跌。`,
            }}
          >
            <div className="flex items-center justify-between gap-1 cursor-help">
              <span className="text-slate-500 underline decoration-dotted decoration-slate-600 underline-offset-2">
                月線乖離
              </span>
              <span
                className={`font-semibold ${
                  (kl.bias20Pct ?? 0) >= 8
                    ? colors.upText
                    : (kl.bias20Pct ?? 0) <= -6
                      ? colors.downText
                      : 'text-slate-200'
                }`}
              >
                {kl.bias20Pct !== null ? formatSigned(kl.bias20Pct, '%', 1) : '--'}
              </span>
            </div>
          </InfoTooltip>

          <InfoTooltip
            as="div"
            guide={{
              title: '近 20 日高低區間位階',
              verdict: posVerdict,
              formula: `（現價 − 20日低點 ${formatPrice(kl.low20)}）÷（20日高點 ${formatPrice(kl.high20)} − 低點）× 100%。`,
              meaning: '0% 貼近近 1 個月最低點（支撐區）；100% 創近 1 個月新高（壓力/突破區）。',
            }}
          >
            <div className="flex items-center justify-between gap-1.5 cursor-help">
              <span className="text-slate-500 shrink-0 underline decoration-dotted decoration-slate-600 underline-offset-2">
                20日位階
              </span>
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden shrink-0">
                  <div
                    className="h-full bg-sky-400"
                    style={{ width: `${Math.min(100, Math.max(0, kl.pos20Pct))}%` }}
                  />
                </div>
                <span className="font-semibold text-slate-200">{kl.pos20Pct.toFixed(0)}%</span>
              </div>
            </div>
          </InfoTooltip>

          <InfoTooltip
            as="div"
            guide={{
              title: '日成交量比（Volume Ratio）',
              verdict: volVerdict,
              formula: '最新交易日成交量 ÷ 前 5 個交易日平均成交量。',
              meaning: '≥ 1.8x 代表當日明顯爆量換手（亮琥珀色）；< 0.8x 代表量縮觀望。',
            }}
          >
            <div className="flex items-center justify-between gap-1 cursor-help">
              <span className="text-slate-500 underline decoration-dotted decoration-slate-600 underline-offset-2">
                日量比
              </span>
              <span
                className={`font-semibold ${
                  (kl.volRatio ?? 0) >= 1.8 ? 'text-amber-300' : 'text-slate-200'
                }`}
              >
                {kl.volRatio !== null ? `${kl.volRatio.toFixed(2)}x` : '--'}
              </span>
            </div>
          </InfoTooltip>

          <InfoTooltip
            as="div"
            guide={{
              title: '隨機指標 KD (9, 3, 3)',
              verdict: kdVerdict,
              formula: '以近 9 日高低點計算 RSV，再分別平滑得出快線 K 與慢線 D。',
              meaning: 'K < 25 為超賣區；K > 80 為超買區。可切換下方副圖「KD (9,3,3)」查看完整走勢。',
            }}
          >
            <div className="flex items-center justify-between gap-1 cursor-help">
              <span className="text-slate-500 underline decoration-dotted decoration-slate-600 underline-offset-2">
                KD(9,3)
              </span>
              <span className="font-semibold">
                <span
                  className={
                    (kl.kVal ?? 50) > 80
                      ? colors.upText
                      : (kl.kVal ?? 50) < 25
                        ? colors.downText
                        : 'text-amber-300'
                  }
                >
                  K{kl.kVal !== null ? kl.kVal.toFixed(0) : '--'}
                </span>
                <span className="text-slate-600 mx-0.5">/</span>
                <span className="text-sky-300">
                  D{kl.dVal !== null ? kl.dVal.toFixed(0) : '--'}
                </span>
              </span>
            </div>
          </InfoTooltip>
        </div>
        )
      })()}

      {/* Upcoming Calendar Events Strip */}
      {!isIntraday && history?.upcomingEvents && history.upcomingEvents.length > 0 && (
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
      <div className="relative rounded-md border border-[#1e2433] bg-[#0e121a] overflow-hidden flex">
        {/* Dedicated Left Y-Axis Rail for S/R Labels (outside candlestick plot area) */}
        {!isIntraday && showSR && (
          <div className="w-[46px] shrink-0 border-r border-[#1e2433] bg-[#0b0e14] flex flex-col select-none">
            <div ref={srRailRef} className="relative w-full h-[270px] sm:h-[320px]" />
            <div className="flex-1 border-t border-[#1e2433]" />
          </div>
        )}

        <div className="relative flex-1 min-w-0">
          <div ref={monthLinesRef} className="pointer-events-none absolute inset-0 z-[4]" />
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
            {(() => {
              // Build live AI verdicts for all 4 sub-indicators
              const lastVol = history?.volumes?.[history.volumes.length - 1]
              const vr = history?.keyLevels?.volRatio ?? null
              const volVerdict = !lastVol
                ? '尚無成交量資料可供判讀。'
                : isIntraday
                  ? `盤中最新 1 分鐘量 ${formatLots(lastVol.value)}，可搭配上方均價線觀察量價配合。`
                  : vr !== null && vr >= 1.8
                    ? lastVol.isUp
                      ? `今日爆量收紅（${formatLots(lastVol.value)}，量比 ${vr.toFixed(2)}x），資金明顯湧入表態，多方動能強勁。`
                      : `今日爆量收黑（${formatLots(lastVol.value)}，量比 ${vr.toFixed(2)}x），高檔須提防獲利了結或主力出貨換手。`
                    : vr !== null && vr < 0.8
                      ? `今日量縮整理（${formatLots(lastVol.value)}，量比 ${vr.toFixed(2)}x），市場觀望氣氛濃，待補量表態。`
                      : `成交量溫和平穩（${formatLots(lastVol.value)}${vr !== null ? `，量比 ${vr.toFixed(2)}x` : ''}），籌碼表現正常。`

              const kArr = history?.kdK ?? []
              const dArr = history?.kdD ?? []
              const kLast = kArr[kArr.length - 1]?.value
              const dLast = dArr[dArr.length - 1]?.value
              const kPrev = kArr[kArr.length - 2]?.value
              const dPrev = dArr[dArr.length - 2]?.value
              const kdVerdict =
                kLast === undefined || dLast === undefined
                  ? '尚無足夠 KD 資料可供判讀。'
                  : kPrev !== undefined && dPrev !== undefined && kPrev <= dPrev && kLast > dLast
                    ? `最新 K${kLast.toFixed(1)} 上穿 D${dLast.toFixed(1)}（剛黃金交叉），短線轉強訊號${kLast < 35 ? '，且位於低檔具反彈潛力' : ''}。`
                    : kPrev !== undefined && dPrev !== undefined && kPrev >= dPrev && kLast < dLast
                      ? `最新 K${kLast.toFixed(1)} 跌破 D${dLast.toFixed(1)}（剛死亡交叉），短線轉弱${kLast > 70 ? '，高檔死叉留意拉回風險' : ''}。`
                      : kLast > 80
                        ? `處於高檔超買區（K${kLast.toFixed(1)} / D${dLast.toFixed(1)}），短線偏熱；若量能背離易出現拉回。`
                        : kLast < 25
                          ? `處於低檔超賣區（K${kLast.toFixed(1)} / D${dLast.toFixed(1)}），短線賣壓已重，留意止跌反彈契機。`
                          : kLast > dLast
                            ? `維持多方開口（K${kLast.toFixed(1)} > D${dLast.toFixed(1)}），短線動能偏多且尚未過熱。`
                            : `處於空方開口（K${kLast.toFixed(1)} < D${dLast.toFixed(1)}），短線偏弱整理，宜等 K 值重新站上 D 值。`

              const rsiArr = history?.rsi14 ?? []
              const rsiLast = rsiArr[rsiArr.length - 1]?.value
              const rsiVerdict =
                rsiLast === undefined
                  ? '尚無足夠 RSI 資料可供判讀。'
                  : rsiLast >= 70
                    ? `RSI(14) 達 ${rsiLast.toFixed(1)}（>70 超買區），買盤力道偏過熱，短線追高風險增加。`
                    : rsiLast <= 30
                      ? `RSI(14) 降至 ${rsiLast.toFixed(1)}（<30 超賣區），短線賣壓宣洩過度，醞釀技術性反彈。`
                      : rsiLast >= 50
                        ? `RSI(14) 為 ${rsiLast.toFixed(1)}，站穩 50 多空分界線上方，中期買盤力道偏多。`
                        : `RSI(14) 為 ${rsiLast.toFixed(1)}，位於 50 多空分界線下方，短期買盤偏弱整理。`

              const difArr = history?.macdDif ?? []
              const deaArr = history?.macdDea ?? []
              const histArr = history?.macdHist ?? []
              const difLast = difArr[difArr.length - 1]?.value
              const deaLast = deaArr[deaArr.length - 1]?.value
              const histLast = histArr[histArr.length - 1]?.value
              const histPrev = histArr[histArr.length - 2]?.value
              const macdVerdict =
                difLast === undefined || deaLast === undefined || histLast === undefined
                  ? '尚無足夠 MACD 資料可供判讀。'
                  : histPrev !== undefined && histPrev <= 0 && histLast > 0
                    ? `柱狀體剛由綠翻紅（DIF ${difLast.toFixed(2)} 上穿 DEA ${deaLast.toFixed(2)}），出現波段黃金交叉轉多訊號。`
                    : histPrev !== undefined && histPrev >= 0 && histLast < 0
                      ? `柱狀體剛由紅翻綠（DIF ${difLast.toFixed(2)} 跌破 DEA ${deaLast.toFixed(2)}），出現波段死亡交叉轉弱警訊。`
                      : histLast > 0
                        ? histPrev !== undefined && histLast >= histPrev
                          ? `紅柱擴大中（DIF ${difLast.toFixed(2)} > DEA ${deaLast.toFixed(2)}），多頭波段動能持續增強。`
                          : `雖維持紅柱多方區，但紅柱收斂中（DIF ${difLast.toFixed(2)}），上攻力道略為放緩。`
                        : histPrev !== undefined && histLast > histPrev
                          ? `綠柱收斂中（DIF ${difLast.toFixed(2)} < DEA ${deaLast.toFixed(2)}），空方跌勢趨緩，觀察能否翻紅轉強。`
                          : `綠柱擴大中（DIF ${difLast.toFixed(2)} < DEA ${deaLast.toFixed(2)}），波段空方動能偏強，宜保守觀望。`

              const subItems = [
                {
                  key: 'vol',
                  label: '成交量 VOL',
                  guide: {
                    title: '成交量（張）',
                    verdict: volVerdict,
                    meaning: '紅柱代表收紅（收盤≥開盤）、綠柱代表收黑；觀察價漲量增、價跌量縮是否健康。',
                  },
                },
                {
                  key: 'kd',
                  label: 'KD (9,3,3)',
                  guide: {
                    title: '隨機指標 KD (9, 3, 3)',
                    verdict: kdVerdict,
                    meaning: '琥珀線為 K 值、天藍線為 D 值；80 以上超買、20 以下超賣，搭配融資急減/OBV 背離判讀轉折。',
                  },
                },
                {
                  key: 'rsi',
                  label: 'RSI (14)',
                  guide: {
                    title: '相對強弱指標 RSI (14)',
                    verdict: rsiVerdict,
                    meaning: '衡量近 14 日買賣力道強弱；70 以上偏過熱、30 以下偏超賣，50 為多空分界。',
                  },
                },
                {
                  key: 'macd',
                  label: 'MACD (12,26,9)',
                  guide: {
                    title: '指數平滑異同移動平均線 MACD',
                    verdict: macdVerdict,
                    meaning: '琥珀線 DIF 上穿天藍線 DEA 且柱狀體翻紅代表多頭動能增強，反之轉弱。',
                  },
                },
              ] as const

              return subItems.map((item) => (
                <InfoTooltip key={item.key} guide={item.guide}>
                  <button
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
                </InfoTooltip>
              ))
            })()}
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
      </div>

      {/* Compact 買賣五檔 (when TWSE MIS order book data is available) */}
      {hasOrderBook && (() => {
        const bids = quote?.bids ?? []
        const asks = quote?.asks ?? []
        const bidSum = bids.reduce((s, b) => s + b.volume, 0)
        const askSum = asks.reduce((s, a) => s + a.volume, 0)
        const totalDepth = Math.max(1, bidSum + askSum)
        const bidPct = Math.round((bidSum / totalDepth) * 100)
        const askPct = 100 - bidPct
        const maxBid = bids.reduce<(typeof bids)[0] | null>((m, b) => (!m || b.volume > m.volume ? b : m), null)
        const maxAsk = asks.reduce<(typeof asks)[0] | null>((m, a) => (!m || a.volume > m.volume ? a : m), null)

        const obVerdict =
          bidPct >= 60
            ? `五檔買盤掛單占 ${bidPct}%（${formatLots(bidSum)} vs 賣盤 ${formatLots(askSum)}），下檔承接意願強${maxBid ? `，最大支撐掛單在 ${formatPrice(maxBid.price)}（${formatLots(maxBid.volume)}）` : ''}。`
            : askPct >= 60
              ? `五檔賣壓掛單占 ${askPct}%（${formatLots(askSum)} vs 買盤 ${formatLots(bidSum)}），上方壓盤較重${maxAsk ? `，最大壓力掛單在 ${formatPrice(maxAsk.price)}（${formatLots(maxAsk.volume)}）` : ''}。`
              : `五檔買賣掛單力道均衡（買 ${bidPct}% / 賣 ${askPct}%）${maxBid && maxAsk ? `，支撐看 ${formatPrice(maxBid.price)}（${formatLots(maxBid.volume)}）、壓力看 ${formatPrice(maxAsk.price)}（${formatLots(maxAsk.volume)}）` : ''}。`

        return (
        <div className="rounded-md border border-[#232936] bg-[#0f131c] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <InfoTooltip
              guide={{
                title: '最佳五檔委買 / 委賣盤口分析',
                verdict: obVerdict,
                meaning: '統計內外盤前五檔掛單張數比，並自動抓出掛單量最大的短線支撐價與壓力價。',
                usage: '盤中須留意大戶也可能掛假單（抽單），搭配實際成交量與內外盤比判讀更準確。',
              }}
            >
              <span className="text-[11px] font-semibold text-slate-300 cursor-help underline decoration-dotted decoration-slate-600 underline-offset-2">
                最佳五檔委買 / 委賣
              </span>
            </InfoTooltip>
            <div className="flex items-center gap-2 text-[10px] tabular-nums">
              <span className={colors.upText}>買 {bidPct}% ({formatLots(bidSum)})</span>
              <span className="text-slate-600">/</span>
              <span className={colors.downText}>賣 {askPct}% ({formatLots(askSum)})</span>
            </div>
          </div>

          {/* Orderbook Bid/Ask Power Bar */}
          <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-800 flex">
            <div className="bg-[#f6465d] transition-all" style={{ width: `${bidPct}%` }} />
            <div className="bg-[#0ecb81] transition-all ml-auto" style={{ width: `${askPct}%` }} />
          </div>

          <div className="grid grid-cols-2 gap-3 text-[11px] tabular-nums">
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-500 pb-0.5 border-b border-[#1e2433]">
                <span>委買量</span>
                <span>委買價</span>
              </div>
              {bids.map((b, i) => {
                const isMax = maxBid && b.price === maxBid.price && b.volume === maxBid.volume
                return (
                  <div key={i} className="flex justify-between items-center">
                    <span className={isMax ? 'text-amber-300 font-semibold' : 'text-slate-300'}>
                      {formatLots(b.volume)}
                      {isMax && <span className="ml-1 text-[9px] text-amber-400/90">撐</span>}
                    </span>
                    <span className={`font-semibold ${colors.upText}`}>{formatPrice(b.price)}</span>
                  </div>
                )
              })}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-500 pb-0.5 border-b border-[#1e2433]">
                <span>委賣價</span>
                <span>委賣量</span>
              </div>
              {asks.map((a, i) => {
                const isMax = maxAsk && a.price === maxAsk.price && a.volume === maxAsk.volume
                return (
                  <div key={i} className="flex justify-between items-center">
                    <span className={`font-semibold ${colors.downText}`}>{formatPrice(a.price)}</span>
                    <span className={isMax ? 'text-amber-300 font-semibold' : 'text-slate-300'}>
                      {isMax && <span className="mr-1 text-[9px] text-amber-400/90">壓</span>}
                      {formatLots(a.volume)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}
