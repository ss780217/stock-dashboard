export type ColorMode = 'tw' | 'us' // 'tw' = 紅漲綠跌, 'us' = 綠漲紅跌
export type TimeRange = '1d' | '1mo' | '3mo' | '6mo' | '1y' | '2y'
export type ChartType = 'candlestick' | 'line'
export type SubIndicator = 'vol' | 'kd' | 'rsi' | 'macd'
export type ChartTime = string | number

export interface OrderBookLevel {
  price: number
  volume: number
}

export interface StockQuote {
  symbol: string
  code: string
  name: string
  fullName?: string
  exchange: string
  price: number | null
  previousClose: number | null
  open: number | null
  dayHigh: number | null
  dayLow: number | null
  upLimit: number | null
  downLimit: number | null
  change: number | null
  changePercent: number | null
  volume: number | null // 張 (lots)
  bids?: OrderBookLevel[]
  asks?: OrderBookLevel[]
  lastDate: string | null
  tradeTime: string | null
  source: string
  isMetricOnly?: boolean
  metricType?: 'turnover' | 'fx' | 'breadth'
  displayUnit?: string
  subLabel?: string | null
  estPrice?: number | null
  estChange?: number | null
  estChangePercent?: number | null
  upCount?: number
  downCount?: number
  flatCount?: number
}

export interface CandlePoint {
  time: ChartTime
  open: number
  high: number
  low: number
  close: number
}

export interface VolumePoint {
  time: ChartTime
  value: number
  isUp: boolean
}

export interface LinePoint {
  time: ChartTime
  value: number
}

export interface ChartEvent {
  time?: string
  date: string
  type: 'revenue' | 'dividend' | 'conference' | 'earnings'
  short: string
  title: string
  detail: string
}

export interface StockKeyLevels {
  ma20: number | null
  bias20Pct: number | null
  high20: number
  low20: number
  pos20Pct: number
  volRatio: number | null
  kVal: number | null
  dVal: number | null
}

export interface StockQuantSignal {
  key: string
  label: string
  side: 'bull' | 'bear'
  detail: string
}

export interface StockQuantMeta {
  sector: string
  isHotSector: boolean
  isWeakSector: boolean
  marketAboveMa20?: boolean | null
  marketBreadthPct?: number | null
  isMarginFlush?: boolean
  isHighMarginUtil?: boolean
  isUp3?: boolean
  isSurge5d?: boolean
  signals: StockQuantSignal[]
}

export interface StockHistory {
  symbol: string
  range: TimeRange
  initialBars?: number | null
  isIntraday?: boolean
  sessionDate?: string | null
  sessionStart?: number | null
  sessionEnd?: number | null
  previousClose?: number | null
  candles: CandlePoint[]
  volumes: VolumePoint[]
  vwap?: LinePoint[]
  ma5: LinePoint[]
  ma20: LinePoint[]
  ma60: LinePoint[]
  bbUpper: LinePoint[]
  bbLower: LinePoint[]
  rsi14: LinePoint[]
  kdK?: LinePoint[]
  kdD?: LinePoint[]
  macdDif: LinePoint[]
  macdDea: LinePoint[]
  macdHist: LinePoint[]
  events?: ChartEvent[]
  upcomingEvents?: ChartEvent[]
  keyLevels?: StockKeyLevels | null
  quantMeta?: StockQuantMeta | null
}

export interface InstitutionalRow {
  date: string
  foreign: number
  trust: number
  dealer: number
  total: number
}

export interface MarginRow {
  date: string
  marginBalance: number
  marginChange: number
  shortBalance: number
  shortChange: number
  shortRatio: number
}

export interface WhaleTier {
  label: string
  holders: number
  pct: number
}

export interface WhaleDistribution {
  date: string | null
  totalShareholders: number
  over400Pct: number
  over1000Pct: number
  under10Pct: number
  tiers: WhaleTier[]
}

export interface StockChips {
  symbol: string
  code?: string
  supported: boolean
  message?: string
  institutional: InstitutionalRow[]
  margin: MarginRow[]
  whale: WhaleDistribution | null
}

export interface SearchResult {
  symbol: string
  code: string
  name: string
  exchange: string
}

export interface WatchlistGroup {
  id: string
  name: string
  symbols: string[]
}

export type ScreenerStrategy =
  | 'ai_bull'
  | 'ai_bear'
  | 'rev_12m_high'
  | 'margin_triple_buy'
  | 'margin_inst_buy'
  | 'margin_flush_oversold'
  | 'high_margin_surge'
  | 'triple_oversold'
  | 'oversold_inst'
  | 'squeeze_breakout'
  | 'div_overbought'
  | 'up3_upper_shadow'
  | 'bear_mkt_up3'
  | 'turnover'
  | 'institutional'
  | 'trust_first'
  | 'volume'
  | 'co_buy'
  | 'resonance'
  | 'rs_leader'
  | 'value_div'
export type ScreenerInvestor = 'total' | 'foreign' | 'trust'

export interface SectorMomentum {
  sector: string
  count: number
  avgReturn5d: number
  breadthPct: number | null
}

export interface ScreenerItem {
  symbol: string
  code: string
  name: string
  sector?: string
  aboveMa20?: boolean | null
  isHotSector?: boolean
  isWeakSector?: boolean
  aiScore?: number
  aiBadge?: string
  aiFactors?: string[]
  exchange: string
  isEtf: boolean
  price: number
  change: number
  changePercent: number | null
  volume: number
  tradeValue: number
  avgVolume5d: number
  volumeRatio: number
  foreignToday: number
  trustToday: number
  dealerToday: number
  totalToday: number
  foreign5d: number
  trust5d: number
  dealer5d: number
  total5d: number
  total2d: number
  foreignStreak: number
  trustStreak: number
  totalStreak: number
  downStreak: number
  upStreak: number
  marginChg?: number
  marginChgPct?: number
  marginUtilPct?: number
  marginDownStreak?: number
  instBuyPct: number
  trustBuyPct: number
  trustTodayValueWan: number
  isTrustFirstBuy: boolean
  return5d: number | null
  rs5d: number | null
  pe: number | null
  dividendYield: number | null
  pb: number | null
  whaleOver400Pct: number | null
  rsi14: number | null
  kVal: number | null
  bbWidth: number | null
  obvWeak: boolean
  upperShadowPct: number | null
  isTripleOversold: boolean
  isOversoldInst: boolean
  isSqueezeBreakout: boolean
  isDivOverbought: boolean
  isUp3UpperShadow: boolean
  isBearMktUp3: boolean
  isMarginTripleBuy?: boolean
  isMarginInstBuy?: boolean
  isMarginFlushOversold?: boolean
  isHighMarginSurge?: boolean
  revYm?: string | null
  revYoyPct?: number | null
  revMomPct?: number | null
  isRev12mHigh?: boolean
  isRevHighYoy20?: boolean
  whale4wDelta?: number | null
  isRevWhaleBreakout?: boolean
  nextDayDate?: string | null
  nextDayReturnPct?: number | null
  after5dReturnPct?: number | null
  after5dDays?: number | null
}

export interface ScreenerForwardSummary {
  nextDayDate: string | null
  nextDayCount: number
  nextDayWinRate: number | null
  nextDayDropRate?: number | null
  nextDayAvgPct: number | null
  after5dCount: number
  after5dWinRate: number | null
  after5dDropRate?: number | null
  after5dAvgPct: number | null
  after5dLabel: string
}

export interface ScreenerResponse {
  asOfDate: string
  requestedDate?: string | null
  isHistorical?: boolean
  tradingDays: string[]
  totalScanned: number
  marketReturn5d: number | null
  marketAboveMa20: boolean | null
  marketBreadthPct?: number | null
  soxReturn5d?: number | null
  soxAboveMa20?: boolean | null
  topSectors?: SectorMomentum[]
  weakSectors?: SectorMomentum[]
  strategy: ScreenerStrategy
  counts: Record<ScreenerStrategy, number>
  forwardSummary?: ScreenerForwardSummary | null
  results: ScreenerItem[]
}

export type LiveScreenerStrategy = 'gainers' | 'turnover' | 'est_volume' | 'near_high'

export interface LiveScreenerItem {
  symbol: string
  code: string
  name: string
  exchange: string
  isEtf: boolean
  price: number
  previousClose: number | null
  open: number | null
  dayHigh: number | null
  dayLow: number | null
  change: number | null
  changePercent: number | null
  volume: number
  estVolume: number
  avgVolume5d: number
  estVolumeRatio: number
  estTradeValue: number
  isLimitUp: boolean
  nearHighPct: number | null
  lastDate: string | null
  tradeTime: string | null
}

export interface LiveScreenerResponse {
  isMarketOpen: boolean
  marketStatus: string
  poolSize: number
  updatedAt: number
  strategy: LiveScreenerStrategy
  counts: Record<LiveScreenerStrategy, number>
  results: LiveScreenerItem[]
}

export interface PriceTarget {
  id: string
  symbol: string
  name: string
  direction: 'above' | 'below'
  targetPrice: number
  enabled: boolean
}

export interface AlertRules {
  watchlistChangePct: number
  watchlistSwingPct: number
  watchlistLimitAlert: boolean
  mainstreamVolRatio: number
  mainstreamMinGainPct: number
  mainstreamLimitUp: boolean
  largeBuyAlert: boolean
  largeSellAlert: boolean
  largeOrderMinWan: number
}

export interface AlertConfig {
  enabled: boolean
  intervalSeconds: number
  cooldownMinutes: number
  rules: AlertRules
  priceTargets: PriceTarget[]
}

export type AlertSeverity = 'high' | 'medium' | 'info'

export interface AlertEvent {
  id: string
  timestamp: number
  timeText: string
  symbol: string
  code: string
  name: string
  category:
    | 'price_target'
    | 'limit'
    | 'swing'
    | 'volume_surge'
    | 'change_pct'
    | 'large_buy'
    | 'large_sell'
    | 'test'
  badge: string
  title: string
  detail: string
  price: number | null
  changePercent: number | null
  severity: AlertSeverity
}

export interface AlertsResponse {
  config: AlertConfig
  alerts: AlertEvent[]
  status: {
    isMarketOpen: boolean
    marketStatus: string
    lastScanAt: number | null
    scanCount: number
  }
}

export interface GeminiModelOption {
  id: string
  label: string
}

export interface GeminiConfigStatus {
  configured: boolean
  maskedKey: string
  source: 'file' | 'env' | 'none'
  model: string
  useSearch: boolean
  availableModels: GeminiModelOption[]
}

export interface GeminiSource {
  title: string
  uri: string
}

export interface GeminiAnalysisResult {
  symbol: string
  model: string
  text: string
  sources: GeminiSource[]
  grounded: boolean
  cached: boolean
  generatedAt: string
}
