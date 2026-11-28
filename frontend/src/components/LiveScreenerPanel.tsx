import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Banknote,
  Check,
  Flame,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  TrendingUp,
  Zap,
} from 'lucide-react'
import { fetchLiveScreener } from '../api'
import type { ColorMode, LiveScreenerResponse, LiveScreenerStrategy } from '../types'
import { formatLots, formatPrice, formatSigned, getTrendColors } from '../utils/format'
import { InfoTooltip, type TooltipGuide } from './InfoTooltip'

interface LiveScreenerPanelProps {
  colorMode: ColorMode
  existingSymbols: string[]
  onSelectSymbol: (symbol: string) => void
  onAddToWatchlist: (symbol: string) => void
}

type SortField = 'default' | 'price' | 'changePercent' | 'estTradeValue' | 'estVolumeRatio' | 'volume'

const LIVE_TABS: {
  key: LiveScreenerStrategy
  label: string
  desc: string
  icon: typeof TrendingUp
  guide: TooltipGuide
}[] = [
  {
    key: 'gainers',
    label: '即時漲幅 / 漲停',
    desc: '前 120 大主流股盤中即時漲幅排行，接近或觸及漲停自動標示',
    icon: TrendingUp,
    guide: {
      title: '即時漲幅 / 漲停',
      formula: '即時成交價相較昨日收盤價的漲跌幅（%），達漲停價或 ≥ 9.5% 標示「漲停」。',
      meaning: '反映盤中當下最強勢、資金追價意願最高的領漲主流股。',
      usage: '可優先觀察剛啟動（+3%～+6%）且搭配「預估量比 ≥ 1.5x」的標的，避免追高無量急拉股。',
    },
  },
  {
    key: 'turnover',
    label: '盤中成交值',
    desc: '依即時股價 × 累積成交張數估算盤中成交值（億元），鎖定當日資金重心',
    icon: Banknote,
    guide: {
      title: '盤中成交值（億元）',
      formula: '即時成交價 × 累積成交張數 × 1,000 股 ÷ 1 億。',
      meaning: '代表市場大資金（法人、大戶、主力）今天真正集中交易的焦點股，流動性最佳。',
      usage: '用來判斷今日盤面主流族群（如 AI、半導體、航運），並避開成交冷清的小型股。',
    },
  },
  {
    key: 'est_volume',
    label: '預估爆量',
    desc: '依開盤已過時間推算全天預估量 ÷ 前 5 日均量，盤中搶先偵測爆量股',
    icon: Flame,
    guide: {
      title: '盤中預估爆量',
      formula: '預估全天量 = 累積量 × (270 ÷ 已開盤分鐘)；預估量比 = 預估全天量 ÷ 前 5 日均量。',
      meaning: '1.5x～2.0x 為溫和放量；2.0x～3.0x 為明顯爆量；≥ 3.0x 代表資金異常湧入。',
      usage: '優先挑「預估量比 ≥ 2x 且收紅上漲」的帶量突破股；若爆量下跌須提防出貨。開盤前 15 分鐘較易失真，09:30 後更準確。',
    },
  },
  {
    key: 'near_high',
    label: '強勢逼近高點',
    desc: '盤中漲幅 ≥ 1% 且現價距離當日最高點 1.2% 以內之強勢格局股',
    icon: Zap,
    guide: {
      title: '強勢逼近高點',
      formula: '漲幅 ≥ 1% 且 (當日最高價 − 即時價) ÷ 當日最高價 ≤ 1.2%。',
      meaning: '代表股價盤中一路維持強勢、沒有明顯上影線獲利了結賣壓，多方控盤力道強。',
      usage: '適合在 10:30 後或尾盤尋找「拉高不回、有機會續強或隔日延續」的強勢股。',
    },
  },
]

export function LiveScreenerPanel({
  colorMode,
  existingSymbols,
  onSelectSymbol,
  onAddToWatchlist,
}: LiveScreenerPanelProps) {
  const colors = getTrendColors(colorMode)
  const existingSet = useMemo(() => new Set(existingSymbols.map((s) => s.toUpperCase())), [existingSymbols])

  const [strategy, setStrategy] = useState<LiveScreenerStrategy>('gainers')
  const [minVolume, setMinVolume] = useState<number>(500)
  const [excludeEtf, setExcludeEtf] = useState<boolean>(true)
  const [sortField, setSortField] = useState<SortField>('default')
  const [sortAsc, setSortAsc] = useState<boolean>(false)

  const [data, setData] = useState<LiveScreenerResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const loadData = useCallback(
    async (mode: 'initial' | 'manual' | 'silent' = 'initial') => {
      if (mode === 'initial') setLoading(true)
      if (mode === 'manual') setRefreshing(true)
      if (mode !== 'silent') setError(null)
      try {
        const res = await fetchLiveScreener({
          strategy,
          minVolume,
          excludeEtf,
          refresh: mode === 'manual',
        })
        setData(res)
        setError(null)
      } catch (e) {
        if (mode !== 'silent') {
          setError(e instanceof Error ? e.message : '即時選股載入失敗')
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [strategy, minVolume, excludeEtf]
  )

  useEffect(() => {
    setSortField('default')
    setSortAsc(false)
    loadData('initial')
  }, [loadData])

  // Auto-refresh every 30s ONLY during Taiwan market open hours (gentle on TWSE MIS)
  useEffect(() => {
    if (!data?.isMarketOpen) return
    const id = setInterval(() => {
      loadData('silent')
    }, 30_000)
    return () => clearInterval(id)
  }, [data?.isMarketOpen, loadData])

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      if (!sortAsc) {
        setSortAsc(true)
      } else {
        setSortField('default')
        setSortAsc(false)
      }
    } else {
      setSortField(field)
      setSortAsc(false)
    }
  }

  const sortedResults = useMemo(() => {
    const list = data?.results ?? []
    if (sortField === 'default') return list
    return [...list].sort((a, b) => {
      let av = 0
      let bv = 0
      if (sortField === 'price') {
        av = a.price
        bv = b.price
      } else if (sortField === 'changePercent') {
        av = a.changePercent ?? -Infinity
        bv = b.changePercent ?? -Infinity
      } else if (sortField === 'estTradeValue') {
        av = a.estTradeValue
        bv = b.estTradeValue
      } else if (sortField === 'estVolumeRatio') {
        av = a.estVolumeRatio
        bv = b.estVolumeRatio
      } else if (sortField === 'volume') {
        av = a.volume
        bv = b.volume
      }
      return sortAsc ? av - bv : bv - av
    })
  }, [data, sortField, sortAsc])

  const SortIcon = ({ col }: { col: SortField }) => {
    if (sortField !== col) return null
    return sortAsc ? <ArrowUp className="w-3 h-3 inline ml-0.5" /> : <ArrowDown className="w-3 h-3 inline ml-0.5" />
  }

  const activeMeta = LIVE_TABS.find((t) => t.key === strategy)!

  return (
    <div className="space-y-3">
      {/* Header + Live Strategy Tabs */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-7 h-7 rounded-md bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <Radio className="w-4 h-4 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white leading-tight">即時選股</h1>
              <p className="text-[11px] text-slate-400">
                前 120 大主流上市股 × TWSE MIS 即時價量掃描（防限流溫和批次）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] flex-wrap">
            {data && (
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border font-medium ${
                  data.isMarketOpen
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-[#0b0e11] text-slate-400 border-[#232936]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    data.isMarketOpen ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                  }`}
                />
                {data.marketStatus}
                {data.isMarketOpen ? ' · 每30秒自動更新' : ' · 最近收盤快照'}
              </span>
            )}
            <button
              type="button"
              onClick={() => loadData('manual')}
              disabled={refreshing || loading}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#0b0e11] border border-[#2a3142] text-slate-300 hover:border-sky-500/60 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
              重整
            </button>
          </div>
        </div>

        {/* 4 Live Strategy Tabs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {LIVE_TABS.map((tab) => {
            const Icon = tab.icon
            const active = strategy === tab.key
            const count = data?.counts?.[tab.key]
            return (
              <InfoTooltip key={tab.key} guide={tab.guide} as="div">
                <button
                  type="button"
                  onClick={() => setStrategy(tab.key)}
                  className={`w-full text-left rounded-lg px-3 py-2 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#0f131c] border-[#232936] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <Icon className={`w-3.5 h-3.5 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                      {tab.label}
                    </span>
                    {count !== undefined && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          active ? 'bg-emerald-500/25 text-emerald-200' : 'bg-[#1a2030] text-slate-400'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </div>
                </button>
              </InfoTooltip>
            )
          })}
        </div>

        {/* Quick Filters */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1e2433] text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
              {[
                { val: 300, label: '量≥300張' },
                { val: 500, label: '量≥500張' },
                { val: 1000, label: '量≥1千張' },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setMinVolume(opt.val)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                    minVolume === opt.val
                      ? 'bg-[#232936] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setExcludeEtf((v) => !v)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                excludeEtf
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-[#0b0e11] text-slate-400 border-[#232936]'
              }`}
            >
              {excludeEtf ? '✓ 已排除 ETF' : '包含 ETF'}
            </button>
          </div>

          <span className="text-[11px] text-slate-500">{activeMeta.desc}</span>
        </div>
      </div>

      {/* Results Table */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] overflow-hidden">
        {loading && !data ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
            <span>正在批次取得前 120 大主流股 TWSE 即時報價...</span>
          </div>
        ) : error ? (
          <div className="py-12 text-center text-xs text-red-400">{error}</div>
        ) : sortedResults.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            目前條件下無符合個股，可嘗試降低「最低成交量」或切換其他即時策略
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#0f131c] border-b border-[#232936] text-[11px] font-medium text-slate-400 select-none">
                  <th className="py-2 px-3">名稱 / 代號</th>
                  <th className="py-2 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('price')}
                      className="hover:text-slate-200 cursor-pointer"
                    >
                      即時價
                      <SortIcon col="price" />
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('changePercent')}
                      className="hover:text-slate-200 cursor-pointer"
                    >
                      漲跌幅
                      <SortIcon col="changePercent" />
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip
                      guide={{
                        title: '即時成交值（億元）',
                        text: '即時價 × 當日累積成交張數換算，單位為億元，反映今日資金集中度。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('estTradeValue')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        即時成交值
                        <SortIcon col="estTradeValue" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip
                      guide={{
                        title: '預估量比（倍）',
                        formula: '全天預估量 ÷ 前 5 個交易日均量。',
                        meaning: '≥ 2.0x 代表今天有機會爆出平常 2 倍以上的成交量。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('estVolumeRatio')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        預估量比
                        <SortIcon col="estVolumeRatio" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right hidden sm:table-cell">
                    <InfoTooltip
                      guide={{
                        title: '累積量 / 預估量（單位：張）',
                        text: '上方為開盤至今已成交張數，下方為依目前速度推算至 13:30 收盤之預估總張數（收盤後兩者相等）。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('volume')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        累積量 / 預估量(張)
                        <SortIcon col="volume" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c2230] text-xs tabular-nums">
                {sortedResults.map((item) => {
                  const isUp = (item.change ?? 0) > 0
                  const isDown = (item.change ?? 0) < 0
                  const priceColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'
                  const pillClass = item.isLimitUp
                    ? colors.upSolid
                    : isUp
                      ? colors.upBg
                      : isDown
                        ? colors.downBg
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                  const inWatchlist = existingSet.has(item.symbol.toUpperCase())

                  return (
                    <tr
                      key={item.symbol}
                      onClick={() => onSelectSymbol(item.symbol)}
                      className="hover:bg-[#1a2030] transition-colors cursor-pointer"
                    >
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-100">{item.name}</span>
                          <span className="text-[11px] font-mono text-slate-400">{item.code}</span>
                          {item.isLimitUp && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-500 text-white">
                              漲停
                            </span>
                          )}
                          {!item.isLimitUp && item.estVolumeRatio >= 2.0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              {item.estVolumeRatio.toFixed(1)}x爆量
                            </span>
                          )}
                        </div>
                      </td>

                      <td className={`py-2 px-2 text-right font-bold ${priceColor}`}>
                        <div>{formatPrice(item.price)}</div>
                        {item.tradeTime && (
                          <div className="text-[10px] font-mono text-slate-500">{item.tradeTime}</div>
                        )}
                      </td>

                      <td className="py-2 px-2 text-right">
                        <span
                          className={`inline-block min-w-[60px] text-center text-[11px] font-semibold px-1.5 py-0.5 rounded border ${pillClass}`}
                        >
                          {formatSigned(item.changePercent, '%')}
                        </span>
                      </td>

                      <td className="py-2 px-2 text-right font-semibold text-sky-300">
                        {item.estTradeValue.toLocaleString('en-US', {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })}
                        億
                      </td>

                      <td className="py-2 px-2 text-right">
                        <span
                          className={`font-semibold ${
                            item.estVolumeRatio >= 2.0 ? 'text-amber-300' : 'text-slate-200'
                          }`}
                        >
                          {item.estVolumeRatio.toFixed(2)}x
                        </span>
                      </td>

                      <td className="py-2 px-2 text-right hidden sm:table-cell">
                        <div className="text-slate-200">{formatLots(item.volume)}</div>
                        <div className="text-[10px] text-slate-500">
                          預估 {formatLots(item.estVolume)}
                        </div>
                      </td>

                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (!inWatchlist) onAddToWatchlist(item.symbol)
                          }}
                          disabled={inWatchlist}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                            inWatchlist
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 cursor-default'
                              : 'bg-[#0b0e11] text-slate-200 border-[#2a3142] hover:border-sky-500/60 hover:text-sky-300 cursor-pointer'
                          }`}
                        >
                          {inWatchlist ? (
                            <>
                              <Check className="w-3 h-3" />
                              已自選
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3" />
                              自選
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
