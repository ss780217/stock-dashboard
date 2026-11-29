import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, FolderPlus, GripVertical, Plus, Trash2, X } from 'lucide-react'
import type { ColorMode, StockQuote, WatchlistGroup } from '../types'
import { formatLots, formatPrice, formatSigned, getTrendColors } from '../utils/format'

type SortKey = 'default' | 'price' | 'changePercent' | 'volume'

interface WatchlistProps {
  groups: WatchlistGroup[]
  activeGroupId: string
  onSelectGroup: (id: string) => void
  onCreateGroup: (name: string) => void
  onDeleteGroup: (id: string) => void
  quotes: StockQuote[]
  loading: boolean
  selectedSymbol: string
  onSelectStock: (quote: StockQuote) => void
  onRemoveStock: (symbol: string) => void
  onReorderStock: (fromSymbol: string, toSymbol: string) => void
  colorMode: ColorMode
  searchSlot?: ReactNode
}

export function Watchlist({
  groups,
  activeGroupId,
  onSelectGroup,
  onCreateGroup,
  onDeleteGroup,
  quotes,
  loading,
  selectedSymbol,
  onSelectStock,
  onRemoveStock,
  onReorderStock,
  colorMode,
  searchSlot,
}: WatchlistProps) {
  const colors = getTrendColors(colorMode)
  const stripRef = useRef<HTMLDivElement>(null)
  const [sortKey, setSortKey] = useState<SortKey>('default')
  const [draggingSymbol, setDraggingSymbol] = useState<string | null>(null)
  const [dragOverSymbol, setDragOverSymbol] = useState<string | null>(null)

  // Allow mouse wheel to scroll the horizontal mini-card strip smoothly in narrow mode
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      if (el.scrollWidth > el.clientWidth) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  const [sortAsc, setSortAsc] = useState(false)
  const [addingGroup, setAddingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      if (!sortAsc) {
        setSortAsc(true)
      } else {
        setSortKey('default')
        setSortAsc(false)
      }
    } else {
      setSortKey(key)
      setSortAsc(false)
    }
  }

  const sortedQuotes = useMemo(() => {
    if (sortKey === 'default') return quotes
    return [...quotes].sort((a, b) => {
      const av = a[sortKey] ?? -Infinity
      const bv = b[sortKey] ?? -Infinity
      return sortAsc ? av - bv : bv - av
    })
  }, [quotes, sortKey, sortAsc])

  const submitNewGroup = () => {
    const trimmed = newGroupName.trim()
    if (!trimmed) return
    onCreateGroup(trimmed)
    setNewGroupName('')
    setAddingGroup(false)
  }

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return null
    return sortAsc ? <ArrowUp className="w-3 h-3 inline ml-0.5" /> : <ArrowDown className="w-3 h-3 inline ml-0.5" />
  }

  return (
    <div className="rounded-lg bg-[#131722] border border-[#232936] flex flex-col">
      {/* Custom Group Tabs + Inline Search */}
      <div className="px-2.5 pt-2 pb-1.5 border-b border-[#232936] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1">
        <button
          type="button"
          onClick={() => onSelectGroup('ALL')}
          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
            activeGroupId === 'ALL'
              ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
              : 'text-slate-400 hover:text-slate-200 border border-transparent'
          }`}
        >
          全部
        </button>

        {groups.map((g) => {
          const active = activeGroupId === g.id
          return (
            <div
              key={g.id}
              className={`flex items-center rounded border transition-colors shrink-0 ${
                active
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border-transparent hover:bg-[#1a2030]'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectGroup(g.id)}
                className="px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                {g.name}
                <span className="ml-1 text-[10px] opacity-65">{g.symbols.length}</span>
              </button>
              {groups.length > 1 && active && (
                <button
                  type="button"
                  title="刪除此群組"
                  onClick={() => onDeleteGroup(g.id)}
                  className="pr-1.5 py-1 text-slate-400 hover:text-red-400 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )
        })}

        {addingGroup ? (
          <div className="flex items-center gap-1 shrink-0">
            <input
              type="text"
              autoFocus
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitNewGroup()
                if (e.key === 'Escape') setAddingGroup(false)
              }}
              placeholder="群組名稱..."
              className="w-24 px-2 py-0.5 text-xs rounded bg-[#0b0e11] border border-sky-500/60 text-slate-100 focus:outline-none"
            />
            <button
              type="button"
              onClick={submitNewGroup}
              className="p-1 rounded bg-sky-500 text-slate-950 hover:bg-sky-400 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setAddingGroup(false)}
              className="p-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAddingGroup(true)}
            title="新增自訂群組"
            className="flex items-center gap-1 px-2 py-1 text-xs text-slate-400 hover:text-sky-300 rounded hover:bg-[#1a2030] whitespace-nowrap cursor-pointer shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">新群組</span>
          </button>
        )}
        </div>
        {searchSlot && (
          <div className="w-full sm:w-56 lg:w-52 xl:w-60 shrink-0">{searchSlot}</div>
        )}
      </div>

      {/* Narrow (<1024px): Horizontal Mini Card Strip */}
      <div
        ref={stripRef}
        className="lg:hidden flex items-center gap-1.5 px-2.5 py-2 overflow-x-auto no-scrollbar"
      >
        {loading && quotes.length === 0 ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="shrink-0 w-[124px] h-[50px] rounded-md bg-[#0f131c] border border-[#232936] p-2 animate-pulse space-y-1.5"
            >
              <div className="h-3 w-16 bg-slate-800 rounded" />
              <div className="h-3 w-20 bg-slate-800/70 rounded" />
            </div>
          ))
        ) : sortedQuotes.length === 0 ? (
          <div className="w-full py-3 text-center text-xs text-slate-500">
            此群組尚無股票，請用上方搜尋框新增
          </div>
        ) : (
          sortedQuotes.map((q) => {
            const isUp = (q.change ?? 0) > 0
            const isDown = (q.change ?? 0) < 0
            const priceColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'
            const isSelected = selectedSymbol === q.symbol
            const isDragging = draggingSymbol === q.symbol
            const isDragOver = dragOverSymbol === q.symbol && draggingSymbol !== q.symbol

            return (
              <div
                key={q.symbol}
                draggable
                onDragStart={(e) => {
                  setDraggingSymbol(q.symbol)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', q.symbol)
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dragOverSymbol !== q.symbol) setDragOverSymbol(q.symbol)
                }}
                onDragLeave={() => {
                  if (dragOverSymbol === q.symbol) setDragOverSymbol(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const from = draggingSymbol || e.dataTransfer.getData('text/plain')
                  if (from && from !== q.symbol) {
                    if (sortKey !== 'default') {
                      setSortKey('default')
                      setSortAsc(false)
                    }
                    onReorderStock(from, q.symbol)
                  }
                  setDraggingSymbol(null)
                  setDragOverSymbol(null)
                }}
                onDragEnd={() => {
                  setDraggingSymbol(null)
                  setDragOverSymbol(null)
                }}
                onClick={() => onSelectStock(q)}
                className={`group relative shrink-0 min-w-[126px] rounded-md px-2.5 py-1.5 border transition-all cursor-grab active:cursor-grabbing select-none ${
                  isDragging
                    ? 'opacity-40 scale-95 border-sky-400/60 bg-[#0f131c]'
                    : isDragOver
                      ? 'bg-sky-500/20 border-sky-400 ring-1 ring-sky-400/60'
                      : isSelected
                        ? 'bg-sky-500/15 border-sky-500/60'
                        : 'bg-[#0f131c] border-[#232936] hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-baseline gap-1 min-w-0">
                    <span className="text-xs font-semibold text-slate-100 truncate max-w-[74px]">
                      {q.name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">{q.code}</span>
                  </div>
                  <button
                    type="button"
                    title="移除"
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveStock(q.symbol)
                    }}
                    className="p-0.5 -mr-1 rounded text-slate-600 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex items-baseline justify-between gap-2 mt-1 tabular-nums">
                  <span className={`text-xs font-bold ${priceColor}`}>{formatPrice(q.price)}</span>
                  <span className={`text-[11px] font-semibold ${priceColor}`}>
                    {formatSigned(q.changePercent, '%')}
                  </span>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Wide (>=1024px): High-Density Table Header */}
      <div className="hidden lg:grid grid-cols-12 px-3 py-1.5 text-[11px] font-medium text-slate-400 bg-[#0f131c] border-b border-[#232936] select-none">
        <div className="col-span-4">名稱 / 代號</div>
        <button
          type="button"
          onClick={() => handleSort('price')}
          className="col-span-2 text-right hover:text-slate-200 cursor-pointer"
        >
          現價
          <SortIcon col="price" />
        </button>
        <button
          type="button"
          onClick={() => handleSort('changePercent')}
          className="col-span-3 text-right hover:text-slate-200 cursor-pointer"
        >
          漲跌幅
          <SortIcon col="changePercent" />
        </button>
        <button
          type="button"
          onClick={() => handleSort('volume')}
          className="col-span-3 text-right hover:text-slate-200 cursor-pointer pr-5 sm:pr-6"
        >
          量(張)
          <SortIcon col="volume" />
        </button>
      </div>

      {/* Wide (>=1024px): Dense Stock Rows */}
      <div className="hidden lg:block divide-y divide-[#1c2230] max-h-[640px] overflow-y-auto">
        {loading && quotes.length === 0 ? (
          Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="grid grid-cols-12 px-3 py-2.5 animate-pulse items-center">
              <div className="col-span-4 space-y-1.5">
                <div className="h-3.5 w-16 bg-slate-800 rounded" />
                <div className="h-2.5 w-12 bg-slate-800/70 rounded" />
              </div>
              <div className="col-span-2 h-3.5 w-12 bg-slate-800 rounded ml-auto" />
              <div className="col-span-3 h-5 w-14 bg-slate-800 rounded ml-auto" />
              <div className="col-span-3 h-3 w-12 bg-slate-800 rounded ml-auto" />
            </div>
          ))
        ) : sortedQuotes.length === 0 ? (
          <div className="px-4 py-12 text-center text-xs text-slate-500">
            此群組尚無股票，請用上方搜尋框新增台股代號或名稱
          </div>
        ) : (
          sortedQuotes.map((q) => {
            const isUp = (q.change ?? 0) > 0
            const isDown = (q.change ?? 0) < 0
            const priceColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'
            const pillClass = isUp
              ? colors.upBg
              : isDown
                ? colors.downBg
                : 'bg-slate-800 text-slate-400 border-slate-700'
            const isSelected = selectedSymbol === q.symbol
            const isDragging = draggingSymbol === q.symbol
            const isDragOver = dragOverSymbol === q.symbol && draggingSymbol !== q.symbol

            return (
              <div
                key={q.symbol}
                draggable
                onDragStart={(e) => {
                  setDraggingSymbol(q.symbol)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', q.symbol)
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dragOverSymbol !== q.symbol) setDragOverSymbol(q.symbol)
                }}
                onDragLeave={() => {
                  if (dragOverSymbol === q.symbol) setDragOverSymbol(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const from = draggingSymbol || e.dataTransfer.getData('text/plain')
                  if (from && from !== q.symbol) {
                    if (sortKey !== 'default') {
                      setSortKey('default')
                      setSortAsc(false)
                    }
                    onReorderStock(from, q.symbol)
                  }
                  setDraggingSymbol(null)
                  setDragOverSymbol(null)
                }}
                onDragEnd={() => {
                  setDraggingSymbol(null)
                  setDragOverSymbol(null)
                }}
                onClick={() => onSelectStock(q)}
                className={`group grid grid-cols-12 items-center px-3 py-2 transition-colors cursor-pointer ${
                  isDragging
                    ? 'opacity-40 bg-[#1a2030]'
                    : isDragOver
                      ? 'bg-sky-500/15 border-t-2 border-t-sky-400 border-l-2 border-l-sky-400'
                      : isSelected
                        ? 'bg-sky-500/12 border-l-2 border-l-sky-400'
                        : 'hover:bg-[#1a2030] border-l-2 border-l-transparent'
                }`}
              >
                {/* Name & Code + Drag Handle */}
                <div className="col-span-4 min-w-0 pr-1 flex items-center gap-1.5">
                  <GripVertical className="w-3.5 h-3.5 text-slate-600 group-hover:text-slate-400 shrink-0 cursor-grab active:cursor-grabbing" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-slate-100 truncate leading-tight">
                      {q.name}
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span className="text-[11px] font-mono text-slate-400">{q.code}</span>
                      {q.exchange === '上櫃' && (
                        <span className="text-[9px] px-1 rounded bg-slate-800 text-slate-400">櫃</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Price */}
                <div className="col-span-2 text-right tabular-nums">
                  <div className={`text-[13px] font-bold leading-tight ${priceColor}`}>
                    {formatPrice(q.price)}
                  </div>
                  <div className={`text-[10px] leading-tight mt-0.5 ${priceColor} opacity-85`}>
                    {formatSigned(q.change, '')}
                  </div>
                </div>

                {/* Change % Pill */}
                <div className="col-span-3 text-right tabular-nums">
                  <span
                    className={`inline-block min-w-[62px] text-center text-xs font-semibold px-1.5 py-0.5 rounded border ${pillClass}`}
                  >
                    {formatSigned(q.changePercent, '%')}
                  </span>
                </div>

                {/* Volume + Remove */}
                <div className="col-span-3 flex items-center justify-end gap-1 tabular-nums">
                  <div className="text-right">
                    <div className="text-xs text-slate-300">{formatLots(q.volume)}</div>
                    <div className="text-[10px] text-slate-500 hidden sm:block">
                      {q.dayHigh && q.dayLow ? `${formatPrice(q.dayHigh, 1)}/${formatPrice(q.dayLow, 1)}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    title="移除"
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveStock(q.symbol)
                    }}
                    className="p-1 rounded text-slate-600 hover:text-red-400 hover:bg-red-500/10 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
