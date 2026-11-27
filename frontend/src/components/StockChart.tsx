import { useEffect, useRef, useState } from 'react'
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
} from 'lightweight-charts'
import { CandlestickChart, LineChart, Loader2 } from 'lucide-react'
import type { ChartType, ColorMode, StockHistory, StockQuote, SubIndicator, TimeRange } from '../types'
import { formatLots, formatPrice, getTrendColors } from '../utils/format'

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
  { key: '1mo', label: '1M' },
  { key: '3mo', label: '3M' },
  { key: '6mo', label: '6M' },
  { key: '1y', label: '1Y' },
  { key: '2y', label: '2Y' },
]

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
  const mainChartRef = useRef<IChartApi | null>(null)
  const subChartRef = useRef<IChartApi | null>(null)

  const [chartType, setChartType] = useState<ChartType>('candlestick')
  const [showMA5, setShowMA5] = useState(true)
  const [showMA20, setShowMA20] = useState(true)
  const [showMA60, setShowMA60] = useState(true)
  const [showBoll, setShowBoll] = useState(false)
  const [subIndicator, setSubIndicator] = useState<SubIndicator>('vol')

  const [hoverInfo, setHoverInfo] = useState<{
    time: string
    open: number
    high: number
    low: number
    close: number
  } | null>(null)

  const colors = getTrendColors(colorMode)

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

    const baseOpts = {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#848e9c',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(42, 46, 57, 0.45)' },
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
    }

    const mainChart = createChart(mainEl, {
      ...baseOpts,
      timeScale: { borderColor: 'rgba(42, 46, 57, 0.8)', visible: false },
      width: mainEl.clientWidth,
      height: mainEl.clientHeight,
    })

    const subChart = createChart(subEl, {
      ...baseOpts,
      timeScale: { borderColor: 'rgba(42, 46, 57, 0.8)', timeVisible: false },
      width: subEl.clientWidth,
      height: subEl.clientHeight,
    })

    mainChartRef.current = mainChart
    subChartRef.current = subChart

    // --- Main Price Series ---
    const candleMap = new Map(history.candles.map((c) => [c.time, c]))

    if (chartType === 'candlestick') {
      const s = mainChart.addCandlestickSeries({
        upColor: colors.upHex,
        downColor: colors.downHex,
        borderUpColor: colors.upHex,
        borderDownColor: colors.downHex,
        wickUpColor: colors.upHex,
        wickDownColor: colors.downHex,
      })
      s.setData(history.candles)
    } else {
      const first = history.candles[0]?.close ?? 0
      const last = history.candles[history.candles.length - 1]?.close ?? 0
      const lineColor = last >= first ? colors.upHex : colors.downHex
      const s = mainChart.addAreaSeries({
        lineColor,
        topColor: `${lineColor}44`,
        bottomColor: `${lineColor}00`,
        lineWidth: 2,
      })
      s.setData(history.candles.map((c) => ({ time: c.time, value: c.close })))
    }

    // Overlays: MA5 / MA20 / MA60 / BOLL
    if (showMA5 && history.ma5.length > 0) {
      mainChart
        .addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.ma5)
    }
    if (showMA20 && history.ma20.length > 0) {
      mainChart
        .addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.ma20)
    }
    if (showMA60 && history.ma60.length > 0) {
      mainChart
        .addLineSeries({ color: '#c084fc', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.ma60)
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
        .setData(history.bbUpper)
      mainChart
        .addLineSeries({
          color: 'rgba(148, 163, 184, 0.75)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: false,
        })
        .setData(history.bbLower)
    }

    // --- Sub-Chart Series ---
    if (subIndicator === 'vol') {
      const volSeries = subChart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        lastValueVisible: false,
        priceLineVisible: false,
      })
      volSeries.setData(
        history.volumes.map((v) => ({
          time: v.time,
          value: v.value,
          color: v.isUp ? colors.upVol : colors.downVol,
        }))
      )
    } else if (subIndicator === 'rsi' && history.rsi14.length > 0) {
      const rsiSeries = subChart.addLineSeries({
        color: '#a78bfa',
        lineWidth: 2,
        priceLineVisible: false,
      })
      rsiSeries.setData(history.rsi14)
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
      histSeries.setData(
        history.macdHist.map((h) => ({
          time: h.time,
          value: h.value,
          color: h.value >= 0 ? colors.upVol : colors.downVol,
        }))
      )
      subChart
        .addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.macdDif)
      subChart
        .addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(history.macdDea)
    }

    // Sync time scales between main & sub chart
    let syncing = false
    mainChart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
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
    })

    mainChart.timeScale().fitContent()
    subChart.timeScale().fitContent()

    mainChart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverInfo(null)
        return
      }
      setHoverInfo(candleMap.get(String(param.time)) ?? null)
    })

    const ro = new ResizeObserver(() => {
      if (mainEl.clientWidth > 0 && mainEl.clientHeight > 0) {
        mainChart.applyOptions({ width: mainEl.clientWidth, height: mainEl.clientHeight })
      }
      if (subEl.clientWidth > 0 && subEl.clientHeight > 0) {
        subChart.applyOptions({ width: subEl.clientWidth, height: subEl.clientHeight })
      }
    })
    ro.observe(mainEl)
    ro.observe(subEl)

    return () => {
      ro.disconnect()
      mainChart.remove()
      subChart.remove()
      mainChartRef.current = null
      subChartRef.current = null
    }
  }, [
    history,
    chartType,
    showMA5,
    showMA20,
    showMA60,
    showBoll,
    subIndicator,
    colors.upHex,
    colors.downHex,
    colors.upVol,
    colors.downVol,
  ])

  const hasOrderBook = (quote?.bids?.length ?? 0) > 0 || (quote?.asks?.length ?? 0) > 0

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
              onClick={() => onRangeChange(r.key)}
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

          <div className="flex items-center bg-[#0b0e11] p-0.5 rounded-md border border-[#232936] ml-1">
            <button
              type="button"
              title="K線圖"
              onClick={() => setChartType('candlestick')}
              className={`p-1 rounded cursor-pointer ${
                chartType === 'candlestick' ? 'bg-[#232936] text-white' : 'text-slate-400'
              }`}
            >
              <CandlestickChart className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="折線圖"
              onClick={() => setChartType('line')}
              className={`p-1 rounded cursor-pointer ${
                chartType === 'line' ? 'bg-[#232936] text-white' : 'text-slate-400'
              }`}
            >
              <LineChart className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* OHLC Readout */}
      <div className="h-4 flex items-center gap-3 text-[11px] text-slate-400 tabular-nums overflow-x-auto no-scrollbar">
        {hoverInfo ? (
          <>
            <span className="text-slate-200 font-medium">{hoverInfo.time}</span>
            <span>開 {formatPrice(hoverInfo.open)}</span>
            <span>高 {formatPrice(hoverInfo.high)}</span>
            <span>低 {formatPrice(hoverInfo.low)}</span>
            <span className="text-slate-100 font-semibold">收 {formatPrice(hoverInfo.close)}</span>
          </>
        ) : (
          <span className="text-slate-500">滑動或長按圖表檢視每日開高低收</span>
        )}
      </div>

      {/* Main Chart + Sub Chart */}
      <div className="relative rounded-md border border-[#1e2433] bg-[#0e121a] overflow-hidden">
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
