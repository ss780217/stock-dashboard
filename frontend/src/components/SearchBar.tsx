import { useEffect, useRef, useState } from 'react'
import { Plus, Search, Loader2, Check } from 'lucide-react'
import { searchStocks } from '../api'
import type { SearchResult } from '../types'

interface SearchBarProps {
  currentGroupName: string
  existingSymbols: string[]
  onAdd: (symbol: string) => void
}

export function SearchBar({ currentGroupName, existingSymbols, onAdd }: SearchBarProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setResults([])
      setOpen(false)
      return
    }

    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const list = await searchStocks(trimmed)
        setResults(list)
        setOpen(true)
      } finally {
        setLoading(false)
      }
    }, 220)

    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  const handleSelect = (symbol: string) => {
    onAdd(symbol)
    setQuery('')
    setResults([])
    setOpen(false)
  }

  return (
    <div ref={containerRef} className="relative w-full lg:w-64 xl:w-72">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder={`新增台股至「${currentGroupName}」：2330、聯發科...`}
          className="w-full pl-8 pr-8 py-1.5 text-xs sm:text-sm rounded-lg bg-[#131722] border border-[#2a3142] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500 transition-colors"
        />
        {loading && <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin absolute right-3" />}
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 rounded-lg bg-[#131722] border border-[#2f374a] shadow-2xl shadow-black/70 overflow-hidden z-50 max-h-80 overflow-y-auto">
          {results.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-slate-400">找不到符合「{query}」的台股</div>
          ) : (
            results.map((item) => {
              const exists = existingSymbols.includes(item.symbol)
              return (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => handleSelect(item.symbol)}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#1e2433] transition-colors border-b border-[#1e2433] last:border-b-0 cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="font-mono font-semibold text-xs text-slate-100">{item.code}</span>
                    <span className="text-xs text-slate-300 truncate">{item.name}</span>
                    <span className="text-[10px] px-1 py-0.5 rounded bg-[#1e2433] text-slate-400 shrink-0">
                      {item.exchange}
                    </span>
                  </div>
                  {exists ? (
                    <span className="flex items-center gap-1 text-[11px] text-slate-400 shrink-0">
                      <Check className="w-3 h-3 text-sky-400" />
                      檢視
                    </span>
                  ) : (
                    <span className="flex items-center gap-0.5 text-[11px] font-medium text-sky-400 shrink-0">
                      <Plus className="w-3 h-3" />
                      加入
                    </span>
                  )}
                </button>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
