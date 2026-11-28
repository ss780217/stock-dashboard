import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Banknote,
  Check,
  Flame,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react'
import { fetchScreener } from '../api'
import type {
  ColorMode,
  ScreenerInvestor,
  ScreenerItem,
  ScreenerResponse,
  ScreenerStrategy,
} from '../types'
import { formatLots, formatPrice, formatSigned, formatSignedInt, getTrendColors } from '../utils/format'
import { InfoTooltip, type TooltipGuide } from './InfoTooltip'

interface ScreenerPanelProps {
  colorMode: ColorMode
  existingSymbols: string[]
  onSelectSymbol: (symbol: string) => void
  onAddToWatchlist: (symbol: string) => void
}

type SortField = 'default' | 'price' | 'changePercent' | 'tradeValue' | 'volume' | 'volumeRatio' | 'streak' | 'inst5d'

const STRATEGY_TABS: {
  key: ScreenerStrategy
  label: string
  desc: string
  icon: typeof TrendingUp
  guide: TooltipGuide
}[] = [
  {
    key: 'turnover',
    label: '成交值排行',
    desc: '依當日成交金額（億元）由高到低排序，掌握市場主流資金流向',
    icon: Banknote,
    guide: {
      title: '成交值排行（億元）',
      formula: '證交所官方每日個股總成交金額（換算為億元）由高到低排序。',
      meaning: '成交值越高代表大資金與法人越聚焦，是最直接的市場主戰場指標。',
      usage: '每天盤後掃一眼前 20 名，搭配「漲跌幅」與「近5日法人」確認資金正在加碼還是撤出。',
    },
  },
  {
    key: 'institutional',
    label: '法人連買',
    desc: '近 6 個交易日內連續買超，依連買天數與累計買超張數排序',
    icon: TrendingUp,
    guide: {
      title: '法人連續買超',
      formula: '從最新交易日往前計算外資 / 投信 / 三大法人連續買超 (>0) 天數，並累計近 5 日買超張數。',
      meaning: '法人通常分批建倉，連買 3～6 天代表波段籌碼持續進駐。',
      usage: '可切到「投信」找中小型作帳／認養股，或切「外資」看大型權值股，並優先挑成交值大、股價剛起漲的標的。',
    },
  },
  {
    key: 'volume',
    label: '突發爆量',
    desc: '當日成交量相較前 5 日均量明顯放大（量比放大），依量比排序',
    icon: Flame,
    guide: {
      title: '突發爆量（盤後）',
      formula: '量比 = 最新交易日成交張數 ÷ 前 5 個交易日平均成交張數。',
      meaning: '量比 ≥ 2.0x 代表今天成交量是過去一週平均的 2 倍以上，籌碼出現重大換手。',
      usage: '搭配漲跌幅判斷：帶量上漲常是突破起漲訊號；若爆量收黑則可能是高檔出貨或利多出盡。',
    },
  },
  {
    key: 'co_buy',
    label: '土洋合買',
    desc: '外資與投信當日同步買超，依土洋合計買超張數排序',
    icon: Users,
    guide: {
      title: '土洋合買（外資＋投信同買）',
      formula: '篩選當日「外資買超 > 0」且「投信買超 > 0」的個股，依兩者合計買超張數排序。',
      meaning: '外資與本土投信看多方向一致，籌碼共識度高、較不容易出現你買我丟的對作。',
      usage: '特別適合挑選具波段延續性的強勢股，可再點進個股看 K 線位置是否剛突破均線。',
    },
  },
  {
    key: 'resonance',
    label: '爆量＋法人齊買',
    desc: '量能顯著放大且三大法人同步買超之量價籌碼共振股',
    icon: Zap,
    guide: {
      title: '爆量＋法人齊買（量價籌碼共振）',
      formula: '同時符合「量比放大（預設 ≥ 1.8x）」且「當日三大法人合計買超 > 0」。',
      meaning: '過濾掉純散戶當沖爆量，鎖定「有量且是法人真金白銀買進」的焦點強勢股。',
      usage: '適合做為每日盤後最精簡的重點觀察名單，點進 K 線與籌碼頁確認趨勢與大戶持股即可。',
    },
  },
]

export function ScreenerPanel({
  colorMode,
  existingSymbols,
  onSelectSymbol,
  onAddToWatchlist,
}: ScreenerPanelProps) {
  const colors = getTrendColors(colorMode)
  const existingSet = useMemo(() => new Set(existingSymbols.map((s) => s.toUpperCase())), [existingSymbols])

  const [strategy, setStrategy] = useState<ScreenerStrategy>('institutional')
  const [investor, setInvestor] = useState<ScreenerInvestor>('total')
  const [minStreak, setMinStreak] = useState<number>(3)
  const [minVolRatio, setMinVolRatio] = useState<number>(2.0)
  const [minVolume, setMinVolume] = useState<number>(1000)
  const [excludeEtf, setExcludeEtf] = useState<boolean>(true)

  const [sortField, setSortField] = useState<SortField>('default')
  const [sortAsc, setSortAsc] = useState<boolean>(false)

  const [data, setData] = useState<ScreenerResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)
      try {
        const res = await fetchScreener({
          strategy,
          investor,
          minStreak,
          minVolRatio,
          minVolume,
          excludeEtf,
          refresh: forceRefresh,
        })
        setData(res)
      } catch (e) {
        setError(e instanceof Error ? e.message : '智慧選股載入失敗')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [strategy, investor, minStreak, minVolRatio, minVolume, excludeEtf]
  )

  useEffect(() => {
    setSortField('default')
    setSortAsc(false)
    loadData(false)
  }, [loadData])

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

  const getStreak = useCallback(
    (item: ScreenerItem) => {
      if (investor === 'foreign') return item.foreignStreak
      if (investor === 'trust') return item.trustStreak
      return item.totalStreak
    },
    [investor]
  )

  const getInst5d = useCallback(
    (item: ScreenerItem) => {
      if (investor === 'foreign') return item.foreign5d
      if (investor === 'trust') return item.trust5d
      return item.total5d
    },
    [investor]
  )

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
      } else if (sortField === 'tradeValue') {
        av = a.tradeValue
        bv = b.tradeValue
      } else if (sortField === 'volume') {
        av = a.volume
        bv = b.volume
      } else if (sortField === 'volumeRatio') {
        av = a.volumeRatio
        bv = b.volumeRatio
      } else if (sortField === 'streak') {
        av = getStreak(a)
        bv = getStreak(b)
      } else if (sortField === 'inst5d') {
        av = getInst5d(a)
        bv = getInst5d(b)
      }
      return sortAsc ? av - bv : bv - av
    })
  }, [data, sortField, sortAsc, getStreak, getInst5d])

  const SortIcon = ({ col }: { col: SortField }) => {
    if (sortField !== col) return null
    return sortAsc ? <ArrowUp className="w-3 h-3 inline ml-0.5" /> : <ArrowDown className="w-3 h-3 inline ml-0.5" />
  }

  const activeMeta = STRATEGY_TABS.find((t) => t.key === strategy)!
  const investorLabel = investor === 'foreign' ? '外資' : investor === 'trust' ? '投信' : '三大法人'

  return (
    <div className="space-y-3">
      {/* Header + Strategy Selector Card */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white leading-tight">盤後選股</h1>
              <p className="text-[11px] text-slate-400">
                上市全市場盤後掃描（TWSE 官方三大法人＋日成交值／量）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            {data && (
              <span className="px-2 py-1 rounded bg-[#0b0e11] border border-[#232936] font-mono">
                基準日 {data.asOfDate} · 掃描 {data.totalScanned.toLocaleString('en-US')} 檔
              </span>
            )}
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing || loading}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#0b0e11] border border-[#2a3142] text-slate-300 hover:border-sky-500/60 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
              重掃
            </button>
          </div>
        </div>

        {/* 5 Strategy Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {STRATEGY_TABS.map((tab) => {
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
                      ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
                      : 'bg-[#0f131c] border-[#232936] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <Icon className={`w-3.5 h-3.5 ${active ? 'text-sky-400' : 'text-slate-400'}`} />
                      {tab.label}
                    </span>
                    {count !== undefined && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          active ? 'bg-sky-500/25 text-sky-200' : 'bg-[#1a2030] text-slate-400'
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

        {/* Sub-filters Bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1e2433] text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {strategy === 'institutional' && (
              <>
                <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
                  {(
                    [
                      { key: 'total', label: '三大法人' },
                      { key: 'foreign', label: '外資' },
                      { key: 'trust', label: '投信' },
                    ] as const
                  ).map((inv) => (
                    <button
                      key={inv.key}
                      type="button"
                      onClick={() => setInvestor(inv.key)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        investor === inv.key
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {inv.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
                  {[2, 3, 5].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setMinStreak(days)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        minStreak === days
                          ? 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      連買≥{days}日
                    </button>
                  ))}
                </div>
              </>
            )}

            {(strategy === 'volume' || strategy === 'resonance') && (
              <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
                {[1.5, 2.0, 3.0].map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setMinVolRatio(ratio)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                      minVolRatio === ratio
                        ? 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    量比≥{ratio.toFixed(1)}x
                  </button>
                ))}
              </div>
            )}

            {/* Min Volume */}
            <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
              {[
                { val: 500, label: '量≥500張' },
                { val: 1000, label: '量≥1千張' },
                { val: 3000, label: '量≥3千張' },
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

            {/* Exclude ETF Toggle */}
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

      {/* Results Table Card */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] overflow-hidden">
        {loading && !data ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span>正在掃描上市全市場近 6 個交易日法人與價量資料...</span>
          </div>
        ) : error ? (
          <div className="py-12 text-center text-xs text-red-400">{error}</div>
        ) : sortedResults.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            目前條件下無符合個股，可嘗試降低「最低成交量」或「連買天數／量比」門檻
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
                      收盤價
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
                        title: '當日成交值（億元）',
                        text: '個股當日總成交金額（單位：億元），數值越高代表市場資金越集中。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('tradeValue')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        成交值(億)
                        <SortIcon col="tradeValue" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip
                      guide={{
                        title: '量比 / 成交量（張）',
                        formula: '量比 = 當日成交張數 ÷ 前 5 個交易日均量。',
                        meaning: '2.0x 代表今天成交量是過去 5 天平均的 2 倍；下方為當日總成交張數。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('volumeRatio')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        量比 / 量(張)
                        <SortIcon col="volumeRatio" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right hidden sm:table-cell">
                    <button
                      type="button"
                      onClick={() => handleSort('streak')}
                      className="hover:text-slate-200 cursor-pointer"
                    >
                      {strategy === 'co_buy' ? '今日外資/投信' : `${investorLabel}連買`}
                      <SortIcon col="streak" />
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('inst5d')}
                      className="hover:text-slate-200 cursor-pointer"
                    >
                      {strategy === 'co_buy' ? '今日土洋合計' : `近5日${investorLabel}(張)`}
                      <SortIcon col="inst5d" />
                    </button>
                  </th>
                  <th className="py-2 px-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c2230] text-xs tabular-nums">
                {sortedResults.map((item) => {
                  const isUp = item.change > 0
                  const isDown = item.change < 0
                  const priceColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'
                  const pillClass = isUp
                    ? colors.upBg
                    : isDown
                      ? colors.downBg
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  const inWatchlist = existingSet.has(item.symbol.toUpperCase())
                  const streak = getStreak(item)
                  const inst5d = getInst5d(item)
                  const coBuyToday = item.foreignToday + item.trustToday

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
                          {item.volumeRatio >= 2.0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              {item.volumeRatio.toFixed(1)}x爆量
                            </span>
                          )}
                          {item.foreignToday > 0 && item.trustToday > 0 && (
                            <span className="hidden md:inline-block text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                              土洋合買
                            </span>
                          )}
                        </div>
                      </td>

                      <td className={`py-2 px-2 text-right font-bold ${priceColor}`}>
                        {formatPrice(item.price)}
                      </td>

                      <td className="py-2 px-2 text-right">
                        <span
                          className={`inline-block min-w-[60px] text-center text-[11px] font-semibold px-1.5 py-0.5 rounded border ${pillClass}`}
                        >
                          {formatSigned(item.changePercent, '%')}
                        </span>
                      </td>

                      <td className="py-2 px-2 text-right font-semibold text-sky-300">
                        {item.tradeValue.toLocaleString('en-US', {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })}
                        億
                      </td>

                      <td className="py-2 px-2 text-right">
                        <div className="font-semibold text-amber-300">{item.volumeRatio.toFixed(2)}x</div>
                        <div className="text-[10px] text-slate-400">{formatLots(item.volume)}</div>
                      </td>

                      <td className="py-2 px-2 text-right hidden sm:table-cell">
                        {strategy === 'co_buy' ? (
                          <div className="text-[11px] space-y-0.5">
                            <div className={colors.upText}>外 {formatSignedInt(item.foreignToday)}</div>
                            <div className={colors.upText}>投 {formatSignedInt(item.trustToday)}</div>
                          </div>
                        ) : streak > 0 ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold">
                            連買 {streak} 日
                          </span>
                        ) : (
                          <span className="text-slate-500">--</span>
                        )}
                      </td>

                      <td className="py-2 px-2 text-right font-semibold">
                        {strategy === 'co_buy' ? (
                          <span className={coBuyToday > 0 ? colors.upText : colors.downText}>
                            {formatSignedInt(coBuyToday)}
                          </span>
                        ) : (
                          <span className={inst5d > 0 ? colors.upText : inst5d < 0 ? colors.downText : 'text-slate-400'}>
                            {formatSignedInt(inst5d)}
                          </span>
                        )}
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
