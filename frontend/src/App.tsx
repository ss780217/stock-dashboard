import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, BarChart3, Layers, Loader2, Radar, Radio, RefreshCw, Sparkles } from 'lucide-react'
import {
  clearAlerts,
  fetchAlerts,
  fetchChips,
  fetchHistory,
  fetchMarketIndices,
  fetchQuotes,
  fetchWatchlist,
  saveAlertConfig,
  saveWatchlist,
  triggerAlertScan,
  triggerTestAlert,
} from './api'
import { AlertsPanel } from './components/AlertsPanel'
import { ChipsPanel } from './components/ChipsPanel'
import { GeminiSummaryPanel } from './components/GeminiSummaryPanel'
import { InfoTooltip } from './components/InfoTooltip'
import { LiveScreenerPanel } from './components/LiveScreenerPanel'
import { MarketIndices } from './components/MarketIndices'
import { ScreenerPanel } from './components/ScreenerPanel'
import { SearchBar } from './components/SearchBar'
import { StockChart } from './components/StockChart'
import { Watchlist } from './components/Watchlist'
import type {
  AlertConfig,
  AlertEvent,
  AlertsResponse,
  ColorMode,
  StockChips,
  StockHistory,
  StockQuote,
  TimeRange,
  WatchlistGroup,
} from './types'
import { formatLots, formatPrice, formatSigned, getTrendColors } from './utils/format'
import { evaluateQuantVerdict } from './utils/quantEngine'

const DEFAULT_GROUPS: WatchlistGroup[] = [
  {
    id: 'default',
    name: 'default',
    symbols: ['2330.TW', '2454.TW'],
  },
]

const STORAGE_GROUPS_KEY = 'stockpulse_tw_groups_v1'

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

function getDefaultRangeByMarketTime(): TimeRange {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Taipei',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date())
    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? ''
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
    const isWeekday = !['Sat', 'Sun'].includes(weekday)
    const mins = hour * 60 + minute
    if (isWeekday && mins >= 8 * 60 + 30 && mins <= 13 * 60 + 35) {
      return '1d'
    }
  } catch {
    // fallback to 3mo
  }
  return '3mo'
}

export default function App() {
  const [groups, setGroups] = useState<WatchlistGroup[]>(loadGroups)
  const [activeGroupId, setActiveGroupId] = useState<string>('ALL')
  const colorMode: ColorMode = 'tw'

  const [indices, setIndices] = useState<StockQuote[]>([])
  const [indicesLoading, setIndicesLoading] = useState(true)

  const [quotesMap, setQuotesMap] = useState<Record<string, StockQuote>>({})
  const [quotesLoading, setQuotesLoading] = useState(true)

  const [activePage, setActivePage] = useState<'dashboard' | 'live' | 'screener' | 'alerts'>('dashboard')
  const [selectedSymbol, setSelectedSymbol] = useState<string>('2330.TW')
  const [detailTab, setDetailTab] = useState<'chart' | 'chips'>('chart')

  // Proactive monitor feed state
  const [alertsData, setAlertsData] = useState<AlertsResponse | null>(null)
  const [unreadAlerts, setUnreadAlerts] = useState<number>(0)
  const seenAlertIdsRef = useRef<Set<string>>(new Set())
  const alertsInitializedRef = useRef<boolean>(false)

  const [range, setRange] = useState<TimeRange>(getDefaultRangeByMarketTime)
  const [history, setHistory] = useState<StockHistory | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)

  const [chips, setChips] = useState<StockChips | null>(null)
  const [chipsLoading, setChipsLoading] = useState(false)
  const [chipsError, setChipsError] = useState<string | null>(null)

  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const colors = getTrendColors(colorMode)
  const watchlistHydratedRef = useRef(false)

  // Hydrate shared watchlist from backend on initial mount (migrating localStorage if server has no file yet)
  useEffect(() => {
    let cancelled = false
    fetchWatchlist()
      .then((res) => {
        if (cancelled) return
        if (res.exists && Array.isArray(res.groups) && res.groups.length > 0) {
          setGroups(res.groups)
          localStorage.setItem(STORAGE_GROUPS_KEY, JSON.stringify(res.groups))
        } else {
          const localGroups = loadGroups()
          saveWatchlist(localGroups).catch(() => {})
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          watchlistHydratedRef.current = true
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Save preferences locally + sync watchlist to backend shared storage
  useEffect(() => {
    localStorage.setItem(STORAGE_GROUPS_KEY, JSON.stringify(groups))
    if (!watchlistHydratedRef.current) return
    saveWatchlist(groups).catch((err) => {
      console.error('Failed to save watchlist to server:', err)
    })
  }, [groups])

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

  const syncAlertFeed = useCallback(
    (incoming: AlertEvent[]) => {
      if (!alertsInitializedRef.current) {
        for (const ev of incoming) seenAlertIdsRef.current.add(ev.id)
        alertsInitializedRef.current = true
        return
      }
      const fresh = incoming.filter((ev) => !seenAlertIdsRef.current.has(ev.id))
      if (fresh.length === 0) return
      for (const ev of fresh) seenAlertIdsRef.current.add(ev.id)
      if (activePage !== 'alerts') {
        setUnreadAlerts((n) => n + fresh.length)
      }
    },
    [activePage]
  )

  // Poll backend alert feed lightly every 20s (in-memory read, zero extra TWSE calls)
  useEffect(() => {
    let cancelled = false
    const poll = () => {
      fetchAlerts()
        .then((res) => {
          if (cancelled) return
          setAlertsData(res)
          syncAlertFeed(res.alerts)
        })
        .catch(() => {})
    }
    poll()
    const id = setInterval(poll, 20_000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [syncAlertFeed])

  const handleUpdateAlertConfig = async (next: AlertConfig) => {
    const res = await saveAlertConfig(next)
    setAlertsData(res)
  }

  const handleScanAlertsNow = async () => {
    const res = await triggerAlertScan(true)
    setAlertsData(res)
    syncAlertFeed(res.alerts)
  }

  const handleTestAlert = async () => {
    const res = await triggerTestAlert()
    setAlertsData(res)
    syncAlertFeed(res.alerts)
  }

  const handleClearAlerts = async () => {
    const res = await clearAlerts()
    setAlertsData(res)
    setUnreadAlerts(0)
    seenAlertIdsRef.current.clear()
  }

  // Real-time auto refresh every 15 seconds (paused while on Live/Post-market Screener to avoid competing TWSE requests)
  useEffect(() => {
    if (activePage !== 'dashboard') return
    const id = setInterval(() => {
      loadMarketData(allSymbols)
    }, 15_000)
    return () => clearInterval(id)
  }, [activePage, allSymbols, loadMarketData])

  // Fetch history when selectedSymbol or range changes (and auto-refresh silently in 1D mode)
  useEffect(() => {
    if (!selectedSymbol) return
    let cancelled = false

    const loadHistory = (showLoading: boolean) => {
      if (showLoading) {
        setHistoryLoading(true)
        setHistoryError(null)
        setHistory((prev) => (prev && prev.symbol.toUpperCase() === selectedSymbol.toUpperCase() ? prev : null))
      }
      fetchHistory(selectedSymbol, range)
        .then((d) => {
          if (!cancelled) {
            setHistory(d)
            setHistoryError(null)
          }
        })
        .catch((e) => {
          if (!cancelled && showLoading) {
            setHistory(null)
            setHistoryError(e instanceof Error ? e.message : '載入失敗')
          }
        })
        .finally(() => {
          if (!cancelled && showLoading) setHistoryLoading(false)
        })
    }

    loadHistory(true)

    if (range !== '1d') {
      return () => {
        cancelled = true
      }
    }

    const id = setInterval(() => {
      loadHistory(false)
    }, 15_000)

    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [selectedSymbol, range])

  // Fetch chips whenever selectedSymbol changes (cached 2h on backend) so Ultimate AI Verdict has both tech & chips
  useEffect(() => {
    if (!selectedSymbol || selectedSymbol.startsWith('^')) {
      setChips(null)
      setChipsLoading(false)
      setChipsError(null)
      return
    }
    let cancelled = false
    setChips(null)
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
  }, [selectedSymbol])

  const handleSelectStock = (q: StockQuote) => {
    setSelectedSymbol(q.symbol)
  }

  const handleSelectFromScreener = (symbol: string) => {
    const upper = symbol.toUpperCase()
    setSelectedSymbol(upper)
    setActivePage('dashboard')
    if (!quotesMap[upper]) {
      fetchQuotes([upper])
        .then((res) => {
          if (res.quotes[0]) {
            setQuotesMap((prev) => ({ ...prev, [upper]: res.quotes[0] }))
          }
        })
        .catch(() => {})
    }
  }

  const handleAddSymbol = (symbol: string, switchToDashboard = true) => {
    const upper = symbol.toUpperCase()
    const targetId = activeGroupId === 'ALL' ? groups[0]?.id : activeGroupId
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== targetId) return g
        if (g.symbols.includes(upper)) return g
        return { ...g, symbols: [upper, ...g.symbols] }
      })
    )
    if (switchToDashboard) {
      setSelectedSymbol(upper)
      setActivePage('dashboard')
    }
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

  const handleReorderStock = (fromSymbol: string, toSymbol: string) => {
    if (!fromSymbol || !toSymbol || fromSymbol === toSymbol) return
    setGroups((prev) => {
      if (activeGroupId !== 'ALL') {
        return prev.map((g) => {
          if (g.id !== activeGroupId) return g
          const list = [...g.symbols]
          const fromIdx = list.indexOf(fromSymbol)
          const toIdx = list.indexOf(toSymbol)
          if (fromIdx === -1 || toIdx === -1) return g
          list.splice(fromIdx, 1)
          list.splice(toIdx, 0, fromSymbol)
          return { ...g, symbols: list }
        })
      }

      // In ALL view: find target group & reorder (or move across groups to match visual order)
      const targetGroupIdx = prev.findIndex((g) => g.symbols.includes(toSymbol))
      if (targetGroupIdx === -1) return prev
      const sourceGroupIdx = prev.findIndex((g) => g.symbols.includes(fromSymbol))
      if (sourceGroupIdx === -1) return prev

      if (sourceGroupIdx === targetGroupIdx) {
        return prev.map((g, idx) => {
          if (idx !== targetGroupIdx) return g
          const list = [...g.symbols]
          const fromIdx = list.indexOf(fromSymbol)
          const toIdx = list.indexOf(toSymbol)
          list.splice(fromIdx, 1)
          list.splice(toIdx, 0, fromSymbol)
          return { ...g, symbols: list }
        })
      }

      return prev.map((g, idx) => {
        if (idx === sourceGroupIdx) {
          return { ...g, symbols: g.symbols.filter((s) => s !== fromSymbol) }
        }
        if (idx === targetGroupIdx) {
          const list = g.symbols.filter((s) => s !== fromSymbol)
          const toIdx = list.indexOf(toSymbol)
          list.splice(toIdx === -1 ? list.length : toIdx, 0, fromSymbol)
          return { ...g, symbols: list }
        }
        return g
      })
    })
  }

  const isUp = (selectedQuote?.change ?? 0) > 0
  const isDown = (selectedQuote?.change ?? 0) < 0
  const quoteTrendClass = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'

  return (
    <div
      className="min-h-screen bg-[#0b0e11] text-[#eaecef]"
      style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {/* Top Navbar (safe-area-inset-top prevents iPhone Dynamic Island / status bar overlap in PWA mode) */}
      <header
        className="sticky top-0 z-40 bg-[#0b0e11]/95 backdrop-blur border-b border-[#1e2433]"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-md bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4 text-slate-950 stroke-[2.5]" />
              </div>
              <span className="font-bold text-sm sm:text-base tracking-tight text-white whitespace-nowrap shrink-0">
                StockPulse <span className="text-sky-400">TW</span>
              </span>
              <span className="hidden xl:inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 whitespace-nowrap shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                TWSE 即時連線
              </span>
            </div>

            {/* Mobile (<640px) right-aligned refresh button */}
            <button
              type="button"
              onClick={() => loadMarketData(allSymbols, true)}
              disabled={refreshing}
              aria-label="重新整理"
              className="sm:hidden flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#131722] border border-[#2a3142] text-slate-300 hover:border-sky-500/60 cursor-pointer shrink-0 tabular-nums"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
              <span>
                {lastUpdated
                  ? lastUpdated.toLocaleTimeString('zh-TW', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '更新'}
              </span>
            </button>

            {/* Desktop (>=640px) inline navigation */}
            <nav className="hidden sm:flex items-center gap-0.5 ml-1 bg-[#131722] p-0.5 rounded-lg border border-[#232936] shrink-0">
              <button
                type="button"
                onClick={() => setActivePage('dashboard')}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activePage === 'dashboard'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                看盤
              </button>
              <button
                type="button"
                onClick={() => setActivePage('live')}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activePage === 'live'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                即時選股
              </button>
              <button
                type="button"
                onClick={() => setActivePage('screener')}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activePage === 'screener'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                盤後選股
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePage('alerts')
                  setUnreadAlerts(0)
                }}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activePage === 'alerts'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Radar className="w-3.5 h-3.5" />
                主動監控
                {unreadAlerts > 0 && activePage !== 'alerts' && (
                  <span className="ml-0.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadAlerts > 9 ? '9+' : unreadAlerts}
                  </span>
                )}
              </button>
            </nav>
          </div>

          {/* Mobile (<640px) full-width 4-tab navigation (zero horizontal clipping) */}
          <nav className="grid grid-cols-4 gap-1 sm:hidden bg-[#131722] p-0.5 rounded-lg border border-[#232936]">
            <button
              type="button"
              onClick={() => setActivePage('dashboard')}
              className={`flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activePage === 'dashboard'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <BarChart3 className="w-3 h-3 shrink-0" />
              看盤
            </button>
            <button
              type="button"
              onClick={() => setActivePage('live')}
              className={`flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activePage === 'live'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Radio className="w-3 h-3 shrink-0" />
              即時選股
            </button>
            <button
              type="button"
              onClick={() => setActivePage('screener')}
              className={`flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activePage === 'screener'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              盤後選股
            </button>
            <button
              type="button"
              onClick={() => {
                setActivePage('alerts')
                setUnreadAlerts(0)
              }}
              className={`flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activePage === 'alerts'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Radar className="w-3 h-3 shrink-0" />
              主動監控
              {unreadAlerts > 0 && activePage !== 'alerts' && (
                <span className="min-w-[14px] h-3.5 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {unreadAlerts > 9 ? '9+' : unreadAlerts}
                </span>
              )}
            </button>
          </nav>

          {/* Desktop (>=640px) right-aligned refresh button */}
          <button
            type="button"
            onClick={() => loadMarketData(allSymbols, true)}
            disabled={refreshing}
            aria-label="重新整理"
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#131722] border border-[#2a3142] text-slate-300 hover:border-sky-500/60 cursor-pointer shrink-0 tabular-nums"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
            <span>
              {lastUpdated
                ? lastUpdated.toLocaleTimeString('zh-TW', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : '更新'}
            </span>
          </button>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-3 sm:px-5 pt-3 space-y-3">
        {activePage === 'alerts' ? (
          <AlertsPanel
            data={alertsData}
            quotesMap={quotesMap}
            watchlistSymbols={allSymbols}
            colorMode={colorMode}
            onUpdateConfig={handleUpdateAlertConfig}
            onScanNow={handleScanAlertsNow}
            onTestAlert={handleTestAlert}
            onClearAlerts={handleClearAlerts}
            onSelectSymbol={handleSelectFromScreener}
            onAddToWatchlist={(sym) => handleAddSymbol(sym, false)}
          />
        ) : activePage === 'live' ? (
          <LiveScreenerPanel
            colorMode={colorMode}
            existingSymbols={allSymbols}
            onSelectSymbol={handleSelectFromScreener}
            onAddToWatchlist={(sym) => handleAddSymbol(sym, false)}
          />
        ) : activePage === 'screener' ? (
          <ScreenerPanel
            colorMode={colorMode}
            existingSymbols={allSymbols}
            onSelectSymbol={handleSelectFromScreener}
            onAddToWatchlist={(sym) => handleAddSymbol(sym, false)}
          />
        ) : (
          <>
            {/* Indices Strip */}
            <section>
              <MarketIndices
                indices={indices}
                loading={indicesLoading}
                colorMode={colorMode}
                selectedSymbol={selectedSymbol}
                onSelect={handleSelectStock}
              />
            </section>

            {/* Main Workspace: Narrow (<1024px) stacks Top (Watchlist) + Bottom (Detail); Wide (>=1024px) places them Left + Right */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* Top (narrow) / Left (wide): High-Density Watchlist */}
          <div className="lg:col-span-5">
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
              onReorderStock={handleReorderStock}
              colorMode={colorMode}
              searchSlot={
                <SearchBar
                  currentGroupName={activeGroupName}
                  existingSymbols={allSymbols}
                  onAdd={handleAddSymbol}
                />
              }
            />
          </div>

          {/* Bottom (narrow) / Right (wide): Stock Detail (Chart + Technicals + Chips) */}
          <div className="lg:col-span-7">
            <div className="rounded-lg bg-[#131722] border border-[#232936] p-3.5 sm:p-4 space-y-3">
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
                      {(() => {
                        const freshHistory =
                          history && history.symbol.toUpperCase() === selectedSymbol.toUpperCase() ? history : null
                        return (
                          <>
                            {freshHistory?.quantMeta?.sector && (
                              <InfoTooltip
                                guide={{
                                  title: `所屬產業：${freshHistory.quantMeta.sector}`,
                                  verdict: freshHistory.quantMeta.isHotSector
                                    ? `「${freshHistory.quantMeta.sector}」正處於台股近 5 日前 3 強勢風口！資金明顯往此族群集中，個股若技術與籌碼同步轉強，續航力與勝率顯著高於大盤。`
                                    : freshHistory.quantMeta.isWeakSector
                                      ? `「${freshHistory.quantMeta.sector}」目前落居近 5 日後 3 弱勢族群，整體板塊資金外流，操作宜偏保守、提防族群拖累補跌。`
                                      : `「${freshHistory.quantMeta.sector}」目前表現居中，非當前最熱風口亦非最弱板塊，以個股自身技術與籌碼表現為主。`,
                                  meaning: '2年期回測（EXP-007）：站在前 3 強勢風口族群的個股 10 日均報 +2.04%，明顯優於破線弱勢族群（-0.99%）。',
                                }}
                              >
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded border font-medium cursor-help ${
                                    freshHistory.quantMeta.isHotSector
                                      ? 'bg-[#f6465d]/15 text-rose-200 border-[#f6465d]/35'
                                      : freshHistory.quantMeta.isWeakSector
                                        ? 'bg-[#0ecb81]/10 text-emerald-300 border-[#0ecb81]/25'
                                        : 'bg-[#1a2030] text-slate-300 border-[#262e40]'
                                  }`}
                                >
                                  {freshHistory.quantMeta.isHotSector
                                    ? `🔥 ${freshHistory.quantMeta.sector}`
                                    : freshHistory.quantMeta.sector}
                                </span>
                              </InfoTooltip>
                            )}
                            {freshHistory?.quantMeta?.signals?.map((sig) => (
                              <InfoTooltip
                                key={sig.key}
                                guide={{
                                  title: `${sig.side === 'bull' ? '🏆 多方 v1.0 認證訊號' : '⚠️ 反比避雷 v1.0 警訊'}：${sig.label}`,
                                  text: sig.detail,
                                  usage:
                                    sig.side === 'bull'
                                      ? '已通過 Backtest Standard v1.0 嚴格回測（跨多空、扣 0.585% 成本），可納入 5 日波段觀察。'
                                      : '高機率短線回檔警訊，有持股可留意減碼／獲利了結，切忌盲目追高。',
                                }}
                              >
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold cursor-help ${
                                    sig.side === 'bull'
                                      ? 'bg-amber-500/15 text-amber-200 border-amber-400/45'
                                      : 'bg-emerald-500/15 text-emerald-200 border-emerald-400/45'
                                  }`}
                                >
                                  {sig.side === 'bull' ? '🏆 ' : '⚠️ '}
                                  {sig.label}
                                </span>
                              </InfoTooltip>
                            ))}
                          </>
                        )
                      })()}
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

              {/* Ultimate Combined AI Verdict (EXP-008 Calibrated v1.0 Scoring Engine) */}
              {selectedQuote && !selectedQuote.symbol.startsWith('^') && range !== '1d' && (() => {
                const freshHistory =
                  history && history.symbol.toUpperCase() === selectedSymbol.toUpperCase() && !history.isIntraday
                    ? history
                    : null
                const freshChips =
                  chips && chips.symbol.toUpperCase() === selectedSymbol.toUpperCase() ? chips : null

                if (historyLoading || chipsLoading || !freshHistory) {
                  return (
                    <div className="rounded-lg bg-gradient-to-r from-amber-500/10 via-[#1b192b] to-violet-500/10 border border-amber-400/35 border-l-4 border-l-amber-400/70 px-3.5 py-3 flex items-center gap-2.5 text-xs text-amber-200/90">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-300 shrink-0" />
                      <span>
                        正在載入 <strong className="text-white">{selectedQuote.name} ({selectedQuote.code})</strong> 技術與籌碼資料並計算 AI 終極總合結論...
                      </span>
                    </div>
                  )
                }

                if (freshHistory.candles.length < 20) return null

                const v = evaluateQuantVerdict(freshHistory, freshChips, false, selectedQuote.symbol)
                const factorLines =
                  v.factors.length > 0
                    ? v.factors.map((f) => `${f.delta > 0 ? `+${f.delta}` : f.delta} ${f.label}`).join('；')
                    : '目前無顯著加減分實證因子觸發。'

                return (
                  <div className="rounded-lg bg-gradient-to-r from-amber-500/15 via-[#1b192b] to-violet-500/15 border border-amber-400/45 border-l-4 border-l-amber-400 px-3.5 py-2.5 space-y-1.5 shadow-md shadow-amber-500/5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-amber-300 tracking-wide">✦ AI 終極總合結論</span>
                        <InfoTooltip
                          guide={{
                            title: `EXP-008 實證校準評分：${v.score > 0 ? `+${v.score}` : v.score} 分（${v.badge}）`,
                            verdict: v.histRef,
                            formula: factorLines,
                            meaning: '依 Backtest Standard v1.0（18,692 筆 1 年期全市場實測）校準：≥+4 分 68.0% 勝率、+2~+3 分 52.6%、0~+1 分 47.3%、-2~-1 分 37.3%、≤-3 分 30.3%（跌率 66.4%）。',
                          }}
                        >
                          <span className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border font-bold cursor-help ${v.badgeStyle}`}>
                            <span>{v.badge}</span>
                            <span className="font-mono text-[10px] opacity-90">
                              ({v.score > 0 ? `+${v.score}` : v.score}分)
                            </span>
                          </span>
                        </InfoTooltip>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-200 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-[#0d1018]/85 border border-amber-400/25">
                          技術：{v.techTag}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#0d1018]/85 border border-amber-400/25">
                          籌碼：{v.chipsTag}
                        </span>
                        {freshHistory.quantMeta?.sector && (
                          <span className="px-1.5 py-0.5 rounded bg-[#0d1018]/85 border border-amber-400/25">
                            族群：{freshHistory.quantMeta.isHotSector ? `🔥${freshHistory.quantMeta.sector}` : freshHistory.quantMeta.sector}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-100 leading-relaxed">{v.summaryText}</p>
                    <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] text-amber-200/70 pt-0.5">
                      <span>{v.histRef}</span>
                      {v.factors.length > 0 && (
                        <span className="font-mono text-slate-400 truncate max-w-full">
                          因子：{v.factors.map((f) => `${f.delta > 0 ? '+' : ''}${f.delta} ${f.label}`).slice(0, 3).join(' · ')}
                        </span>
                      )}
                    </div>
                    <GeminiSummaryPanel
                      symbol={selectedSymbol}
                      quote={selectedQuote}
                      history={freshHistory}
                      chips={freshChips}
                      verdict={v}
                    />
                  </div>
                )
              })()}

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
                  history={history && history.symbol.toUpperCase() === selectedSymbol.toUpperCase() ? history : null}
                  loading={historyLoading || (Boolean(selectedSymbol) && (!history || history.symbol.toUpperCase() !== selectedSymbol.toUpperCase()))}
                  error={historyError}
                  range={range}
                  onRangeChange={setRange}
                  colorMode={colorMode}
                />
              ) : (
                <ChipsPanel
                  chips={chips && chips.symbol.toUpperCase() === selectedSymbol.toUpperCase() ? chips : null}
                  loading={chipsLoading}
                  error={chipsError}
                  colorMode={colorMode}
                />
              )}
            </div>
          </div>
        </section>
          </>
        )}
      </main>
    </div>
  )
}
