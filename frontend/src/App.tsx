import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ArrowLeft, ArrowUpDown, BarChart3, Layers, RefreshCw } from 'lucide-react'
import { fetchChips, fetchHistory, fetchMarketIndices, fetchQuotes } from './api'
import { ChipsPanel } from './components/ChipsPanel'
import { MarketIndices } from './components/MarketIndices'
import { SearchBar } from './components/SearchBar'
import { StockChart } from './components/StockChart'
import { Watchlist } from './components/Watchlist'
import type {
  ColorMode,
  StockChips,
  StockHistory,
  StockQuote,
  TimeRange,
  WatchlistGroup,
} from './types'
import { formatLots, formatPrice, formatSigned, getTrendColors } from './utils/format'

const DEFAULT_GROUPS: WatchlistGroup[] = [
  {
    id: 'semi',
    name: '權值半導體',
    symbols: ['2330.TW', '2454.TW', '2317.TW', '2308.TW', '3711.TW', '2303.TW'],
  },
  {
    id: 'etf',
    name: '高股息 / ETF',
    symbols: ['0050.TW', '0056.TW', '00878.TW', '00919.TW', '006208.TW'],
  },
  {
    id: 'fin',
    name: '金融 / 航運',
    symbols: ['2881.TW', '2882.TW', '2891.TW', '2603.TW'],
  },
]

const STORAGE_GROUPS_KEY = 'stockpulse_tw_groups_v1'
const STORAGE_COLOR_KEY = 'stockpulse_color_mode_v1'

function loadGroups(): WatchlistGroup[] {
  try {
    const raw = localStorage.getItem(STORAGE_GROUPS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) return parsed
    }
  } catch {
    // ignore
  }
  return DEFAULT_GROUPS
}

function loadColorMode(): ColorMode {
  try {
    const raw = localStorage.getItem(STORAGE_COLOR_KEY)
    if (raw === 'tw' || raw === 'us') return raw
  } catch {
    // ignore
  }
  return 'tw'
}

export default function App() {
  const [groups, setGroups] = useState<WatchlistGroup[]>(loadGroups)
  const [activeGroupId, setActiveGroupId] = useState<string>('ALL')
  const [colorMode, setColorMode] = useState<ColorMode>(loadColorMode)

  const [indices, setIndices] = useState<StockQuote[]>([])
  const [indicesLoading, setIndicesLoading] = useState(true)

  const [quotesMap, setQuotesMap] = useState<Record<string, StockQuote>>({})
  const [quotesLoading, setQuotesLoading] = useState(true)

  const [selectedSymbol, setSelectedSymbol] = useState<string>('2330.TW')
  const [mobileShowDetail, setMobileShowDetail] = useState(false)
  const [detailTab, setDetailTab] = useState<'chart' | 'chips'>('chart')

  const [range, setRange] = useState<TimeRange>('3mo')
  const [history, setHistory] = useState<StockHistory | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)

  const [chips, setChips] = useState<StockChips | null>(null)
  const [chipsLoading, setChipsLoading] = useState(false)
  const [chipsError, setChipsError] = useState<string | null>(null)

  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const colors = getTrendColors(colorMode)

  // Save preferences
  useEffect(() => {
    localStorage.setItem(STORAGE_GROUPS_KEY, JSON.stringify(groups))
  }, [groups])

  useEffect(() => {
    localStorage.setItem(STORAGE_COLOR_KEY, colorMode)
  }, [colorMode])

  // All unique symbols across all groups
  const allSymbols = useMemo(() => {
    const set = new Set<string>()
    for (const g of groups) {
      for (const s of g.symbols) set.add(s)
    }
    return Array.from(set)
  }, [groups])

  // Symbols visible in the currently selected group
  const activeSymbols = useMemo(() => {
    if (activeGroupId === 'ALL') return allSymbols
    return groups.find((g) => g.id === activeGroupId)?.symbols ?? []
  }, [activeGroupId, allSymbols, groups])

  const activeGroupName = useMemo(() => {
    if (activeGroupId === 'ALL') return groups[0]?.name || '自選'
    return groups.find((g) => g.id === activeGroupId)?.name || '自選'
  }, [activeGroupId, groups])

  const visibleQuotes = useMemo(() => {
    return activeSymbols.map((s) => quotesMap[s]).filter(Boolean)
  }, [activeSymbols, quotesMap])

  const selectedQuote = useMemo(() => {
    return (
      quotesMap[selectedSymbol] ||
      indices.find((i) => i.symbol === selectedSymbol) ||
      null
    )
  }, [quotesMap, indices, selectedSymbol])

  const loadMarketData = useCallback(async (symbols: string[], isManual = false) => {
    if (isManual) setRefreshing(true)
    try {
      const [idxRes, qRes] = await Promise.all([
        fetchMarketIndices(),
        fetchQuotes(symbols),
      ])
      setIndices(idxRes.indices)
      const nextMap: Record<string, StockQuote> = {}
      for (const q of qRes.quotes) {
        nextMap[q.symbol] = q
      }
      setQuotesMap(nextMap)
      setLastUpdated(new Date())
    } catch (err) {
      console.error('Failed to fetch Taiwan market data:', err)
    } finally {
      setIndicesLoading(false)
      setQuotesLoading(false)
      setRefreshing(false)
    }
  }, [])

  // Initial + watchlist change load
  useEffect(() => {
    loadMarketData(allSymbols)
  }, [allSymbols, loadMarketData])

  // Real-time auto refresh every 15 seconds
  useEffect(() => {
    const id = setInterval(() => {
      loadMarketData(allSymbols)
    }, 15_000)
    return () => clearInterval(id)
  }, [allSymbols, loadMarketData])

  // Fetch history when selectedSymbol or range changes
  useEffect(() => {
    if (!selectedSymbol) return
    let cancelled = false
    setHistoryLoading(true)
    setHistoryError(null)
    fetchHistory(selectedSymbol, range)
      .then((d) => {
        if (!cancelled) setHistory(d)
      })
      .catch((e) => {
        if (!cancelled) {
          setHistory(null)
          setHistoryError(e instanceof Error ? e.message : '載入失敗')
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedSymbol, range])

  // Fetch chips when chips tab is open or selectedSymbol changes
  useEffect(() => {
    if (!selectedSymbol || detailTab !== 'chips') return
    let cancelled = false
    setChipsLoading(true)
    setChipsError(null)
    fetchChips(selectedSymbol)
      .then((d) => {
        if (!cancelled) setChips(d)
      })
      .catch((e) => {
        if (!cancelled) {
          setChips(null)
          setChipsError(e instanceof Error ? e.message : '籌碼載入失敗')
        }
      })
      .finally(() => {
        if (!cancelled) setChipsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedSymbol, detailTab])

  const handleSelectStock = (q: StockQuote) => {
    setSelectedSymbol(q.symbol)
    setMobileShowDetail(true)
  }

  const handleAddSymbol = (symbol: string) => {
    const upper = symbol.toUpperCase()
    const targetId = activeGroupId === 'ALL' ? groups[0]?.id : activeGroupId
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== targetId) return g
        if (g.symbols.includes(upper)) return g
        return { ...g, symbols: [upper, ...g.symbols] }
      })
    )
    setSelectedSymbol(upper)
    setMobileShowDetail(true)
  }

  const handleRemoveSymbol = (symbol: string) => {
    setGroups((prev) =>
      prev.map((g) => {
        if (activeGroupId !== 'ALL' && g.id !== activeGroupId) return g
        return { ...g, symbols: g.symbols.filter((s) => s !== symbol) }
      })
    )
  }

  const handleCreateGroup = (name: string) => {
    const id = `grp_${Date.now()}`
    setGroups((prev) => [...prev, { id, name, symbols: [] }])
    setActiveGroupId(id)
  }

  const handleDeleteGroup = (id: string) => {
    setGroups((prev) => prev.filter((g) => g.id !== id))
    setActiveGroupId('ALL')
  }

  const isUp = (selectedQuote?.change ?? 0) > 0
  const isDown = (selectedQuote?.change ?? 0) < 0
  const quoteTrendClass = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'

  return (
    <div className="min-h-screen bg-[#0b0e11] text-[#eaecef] pb-8">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-[#0b0e11]/95 backdrop-blur border-b border-[#1e2433]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-md bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center">
                <Activity className="w-4 h-4 text-slate-950 stroke-[2.5]" />
              </div>
              <span className="font-bold text-sm sm:text-base tracking-tight text-white">
                StockPulse <span className="text-sky-400">TW</span>
              </span>
              <span className="hidden md:inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                TWSE 即時連線
              </span>
            </div>

            {/* Mobile compact actions */}
            <div className="flex sm:hidden items-center gap-1.5">
              <button
                type="button"
                onClick={() => setColorMode((m) => (m === 'tw' ? 'us' : 'tw'))}
                className="px-2 py-1 text-[11px] font-medium rounded bg-[#131722] border border-[#2a3142] text-slate-300"
              >
                {colorMode === 'tw' ? '紅漲綠跌' : '綠漲紅跌'}
              </button>
              <button
                type="button"
                onClick={() => loadMarketData(allSymbols, true)}
                disabled={refreshing}
                aria-label="重新整理"
                className="p-1.5 rounded bg-[#131722] border border-[#2a3142] text-slate-300"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <SearchBar
              currentGroupName={activeGroupName}
              existingSymbols={allSymbols}
              onAdd={handleAddSymbol}
            />

            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setColorMode((m) => (m === 'tw' ? 'us' : 'tw'))}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#131722] border border-[#2a3142] text-slate-300 hover:border-slate-500 cursor-pointer shrink-0"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                {colorMode === 'tw' ? '紅漲綠跌' : '綠漲紅跌'}
              </button>

              <button
                type="button"
                onClick={() => loadMarketData(allSymbols, true)}
                disabled={refreshing}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#131722] border border-[#2a3142] text-slate-300 hover:border-sky-500/60 cursor-pointer shrink-0 tabular-nums"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
                {lastUpdated
                  ? lastUpdated.toLocaleTimeString('zh-TW', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : '更新'}
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-3 sm:px-5 pt-3 space-y-3">
        {/* Indices Strip (hidden on mobile when viewing full-screen detail) */}
        <section className={mobileShowDetail ? 'hidden lg:block' : 'block'}>
          <MarketIndices
            indices={indices}
            loading={indicesLoading}
            colorMode={colorMode}
            selectedSymbol={selectedSymbol}
            onSelect={handleSelectStock}
          />
        </section>

        {/* Main Workspace: Mobile switches between List & Full-Screen Detail; Desktop shows both */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* Left: High-Density Watchlist */}
          <div className={`lg:col-span-5 ${mobileShowDetail ? 'hidden lg:block' : 'block'}`}>
            <Watchlist
              groups={groups}
              activeGroupId={activeGroupId}
              onSelectGroup={setActiveGroupId}
              onCreateGroup={handleCreateGroup}
              onDeleteGroup={handleDeleteGroup}
              quotes={visibleQuotes}
              loading={quotesLoading}
              selectedSymbol={selectedSymbol}
              onSelectStock={handleSelectStock}
              onRemoveStock={handleRemoveSymbol}
              colorMode={colorMode}
            />
          </div>

          {/* Right: Stock Detail (Chart + Technicals + Chips) */}
          <div className={`lg:col-span-7 ${mobileShowDetail ? 'block' : 'hidden lg:block'}`}>
            <div className="rounded-lg bg-[#131722] border border-[#232936] p-3.5 sm:p-4 space-y-3">
              {/* Mobile Back Button */}
              <button
                type="button"
                onClick={() => setMobileShowDetail(false)}
                className="lg:hidden flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 pb-1"
              >
                <ArrowLeft className="w-4 h-4" />
                返回自選股列表
              </button>

              {/* Selected Stock Header */}
              {selectedQuote && (
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 pb-3 border-b border-[#232936]">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                        {selectedQuote.fullName || selectedQuote.name}
                      </h1>
                      <span className="text-xs font-mono text-slate-400">{selectedQuote.code}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1c2230] text-slate-300">
                        {selectedQuote.exchange}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                        {selectedQuote.source}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-2.5 mt-1.5 flex-wrap">
                      <span className={`text-2xl sm:text-3xl font-bold tabular-nums ${quoteTrendClass}`}>
                        {formatPrice(selectedQuote.price)}
                      </span>
                      <span className={`text-sm font-semibold tabular-nums ${quoteTrendClass}`}>
                        {formatSigned(selectedQuote.change)} ({formatSigned(selectedQuote.changePercent, '%')})
                      </span>
                      {selectedQuote.tradeTime && (
                        <span className="text-[11px] text-slate-500 font-mono">
                          {selectedQuote.lastDate} {selectedQuote.tradeTime}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Dense OHLCV Stats */}
                  <div className="grid grid-cols-4 gap-2.5 text-[11px] bg-[#0b0e11] rounded-md px-3 py-2 border border-[#232936] tabular-nums">
                    <div>
                      <div className="text-slate-500">開盤</div>
                      <div className="font-semibold text-slate-200 mt-0.5">{formatPrice(selectedQuote.open)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">最高</div>
                      <div className={`font-semibold mt-0.5 ${colors.upText}`}>{formatPrice(selectedQuote.dayHigh)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">最低</div>
                      <div className={`font-semibold mt-0.5 ${colors.downText}`}>{formatPrice(selectedQuote.dayLow)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">量(張)</div>
                      <div className="font-semibold text-slate-200 mt-0.5">{formatLots(selectedQuote.volume)}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Detail View Tabs: Technical Chart vs Chips Analysis */}
              <div className="flex items-center gap-1 border-b border-[#232936] pb-2">
                <button
                  type="button"
                  onClick={() => setDetailTab('chart')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    detailTab === 'chart'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  走勢與技術分析
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('chips')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    detailTab === 'chips'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  籌碼分析（法人 / 資券 / 大戶）
                </button>
              </div>

              {/* Active Tab Body */}
              {detailTab === 'chart' ? (
                <StockChart
                  quote={selectedQuote}
                  history={history}
                  loading={historyLoading}
                  error={historyError}
                  range={range}
                  onRangeChange={setRange}
                  colorMode={colorMode}
                />
              ) : (
                <ChipsPanel
                  chips={chips}
                  loading={chipsLoading}
                  error={chipsError}
                  colorMode={colorMode}
                />
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
