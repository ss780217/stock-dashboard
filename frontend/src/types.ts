export type ColorMode = 'tw' | 'us' // 'tw' = 紅漲綠跌, 'us' = 綠漲紅跌
export type TimeRange = '1mo' | '3mo' | '6mo' | '1y' | '2y'
export type ChartType = 'candlestick' | 'line'
export type SubIndicator = 'vol' | 'rsi' | 'macd'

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
}

export interface CandlePoint {
  time: string
  open: number
  high: number
  low: number
  close: number
}

export interface VolumePoint {
  time: string
  value: number
  isUp: boolean
}

export interface LinePoint {
  time: string
  value: number
}

export interface StockHistory {
  symbol: string
  range: TimeRange
  candles: CandlePoint[]
  volumes: VolumePoint[]
  ma5: LinePoint[]
  ma20: LinePoint[]
  ma60: LinePoint[]
  bbUpper: LinePoint[]
  bbLower: LinePoint[]
  rsi14: LinePoint[]
  macdDif: LinePoint[]
  macdDea: LinePoint[]
  macdHist: LinePoint[]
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
