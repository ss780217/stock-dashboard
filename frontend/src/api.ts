import type {
  AlertConfig,
  AlertsResponse,
  GeminiAnalysisResult,
  GeminiConfigStatus,
  LiveScreenerResponse,
  LiveScreenerStrategy,
  ScreenerInvestor,
  ScreenerResponse,
  ScreenerStrategy,
  SearchResult,
  StockChips,
  StockHistory,
  StockQuote,
  TimeRange,
  WatchlistGroup,
} from './types'

const API_BASE = ''

export async function fetchWatchlist(): Promise<{
  groups: WatchlistGroup[]
  exists: boolean
  storage: string
}> {
  const res = await fetch(`${API_BASE}/api/watchlist`)
  if (!res.ok) throw new Error('無法載入自選股清單')
  return res.json()
}

export async function saveWatchlist(groups: WatchlistGroup[]): Promise<{
  groups: WatchlistGroup[]
  storage: string
}> {
  const res = await fetch(`${API_BASE}/api/watchlist`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groups }),
  })
  if (!res.ok) throw new Error('無法儲存自選股清單')
  return res.json()
}

export async function fetchMarketIndices(): Promise<{ indices: StockQuote[]; updatedAt: number }> {
  const res = await fetch(`${API_BASE}/api/market-indices`)
  if (!res.ok) throw new Error('無法載入大盤指數')
  return res.json()
}

export async function fetchQuotes(symbols: string[]): Promise<{ quotes: StockQuote[]; updatedAt: number }> {
  if (symbols.length === 0) return { quotes: [], updatedAt: Date.now() }
  const params = new URLSearchParams({ symbols: symbols.join(',') })
  const res = await fetch(`${API_BASE}/api/quotes?${params.toString()}`)
  if (!res.ok) throw new Error('無法載入台股報價')
  return res.json()
}

export async function fetchHistory(symbol: string, range: TimeRange): Promise<StockHistory> {
  const params = new URLSearchParams({ range })
  const res = await fetch(`${API_BASE}/api/history/${encodeURIComponent(symbol)}?${params.toString()}`)
  if (!res.ok) throw new Error(`無法載入 ${symbol} K 線資料`)
  return res.json()
}

export async function fetchChips(symbol: string): Promise<StockChips> {
  const res = await fetch(`${API_BASE}/api/chips/${encodeURIComponent(symbol)}`)
  if (!res.ok) throw new Error(`無法載入 ${symbol} 籌碼資料`)
  return res.json()
}

export async function searchStocks(query: string): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query })
  const res = await fetch(`${API_BASE}/api/search?${params.toString()}`)
  if (!res.ok) return []
  const data = await res.json()
  return data.results ?? []
}

export async function fetchScreener(options: {
  strategy: ScreenerStrategy
  investor: ScreenerInvestor
  minStreak: number
  minVolRatio: number
  minVolume: number
  excludeEtf: boolean
  onlyUp: boolean
  asOf?: string | null
  refresh?: boolean
}): Promise<ScreenerResponse> {
  const params = new URLSearchParams({
    strategy: options.strategy,
    investor: options.investor,
    min_streak: String(options.minStreak),
    min_vol_ratio: String(options.minVolRatio),
    min_volume: String(options.minVolume),
    exclude_etf: String(options.excludeEtf),
    only_up: String(options.onlyUp),
    refresh: String(Boolean(options.refresh)),
  })
  if (options.asOf) {
    params.set('as_of', options.asOf)
  }
  const res = await fetch(`${API_BASE}/api/screener?${params.toString()}`)
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new Error(err?.detail || '無法載入盤後選股資料')
  }
  return res.json()
}

export async function fetchLiveScreener(options: {
  strategy: LiveScreenerStrategy
  minVolume: number
  excludeEtf: boolean
  refresh?: boolean
}): Promise<LiveScreenerResponse> {
  const params = new URLSearchParams({
    strategy: options.strategy,
    min_volume: String(options.minVolume),
    exclude_etf: String(options.excludeEtf),
    refresh: String(Boolean(options.refresh)),
  })
  const res = await fetch(`${API_BASE}/api/live-screener?${params.toString()}`)
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new Error(err?.detail || '無法載入即時選股資料')
  }
  return res.json()
}

export async function fetchAlerts(): Promise<AlertsResponse> {
  const res = await fetch(`${API_BASE}/api/alerts`)
  if (!res.ok) throw new Error('無法載入主動監控狀態')
  return res.json()
}

export async function saveAlertConfig(config: AlertConfig): Promise<AlertsResponse> {
  const res = await fetch(`${API_BASE}/api/alerts/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  if (!res.ok) throw new Error('無法儲存監控規則')
  return res.json()
}

export async function triggerAlertScan(ignoreCooldown = true): Promise<AlertsResponse & { newCount: number }> {
  const res = await fetch(`${API_BASE}/api/alerts/scan?ignore_cooldown=${String(ignoreCooldown)}`, {
    method: 'POST',
  })
  if (!res.ok) throw new Error('立即掃描失敗')
  return res.json()
}

export async function triggerTestAlert(): Promise<AlertsResponse> {
  const res = await fetch(`${API_BASE}/api/alerts/test`, { method: 'POST' })
  if (!res.ok) throw new Error('無法發送測試通知')
  return res.json()
}

export async function clearAlerts(): Promise<AlertsResponse> {
  const res = await fetch(`${API_BASE}/api/alerts`, { method: 'DELETE' })
  if (!res.ok) throw new Error('無法清除警示紀錄')
  return res.json()
}

export async function fetchGeminiConfig(): Promise<GeminiConfigStatus> {
  const res = await fetch(`${API_BASE}/api/ai/config`)
  if (!res.ok) throw new Error('無法讀取 Gemini 設定')
  return res.json()
}

export async function saveGeminiConfig(payload: {
  apiKey?: string
  model?: string
  useSearch?: boolean
  clearKey?: boolean
}): Promise<GeminiConfigStatus> {
  const res = await fetch(`${API_BASE}/api/ai/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error('無法儲存 Gemini 設定')
  return res.json()
}

export async function requestGeminiAnalysis(payload: {
  symbol: string
  name: string
  code: string
  quote: StockQuote
  quantVerdict: Record<string, unknown>
  keyLevels?: StockHistory['keyLevels']
  quantMeta?: StockHistory['quantMeta']
  chips?: StockChips | null
  events?: StockHistory['events']
  force?: boolean
}): Promise<GeminiAnalysisResult> {
  const res = await fetch(`${API_BASE}/api/ai/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new Error(err?.detail || 'Gemini 深度分析失敗，請稍後再試')
  }
  return res.json()
}
