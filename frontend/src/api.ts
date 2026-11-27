import type { SearchResult, StockChips, StockHistory, StockQuote, TimeRange } from './types'

const API_BASE = ''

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
