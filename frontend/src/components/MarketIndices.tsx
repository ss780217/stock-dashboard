import type { ColorMode, StockQuote } from '../types'
import { formatPrice, formatSigned, getTrendColors } from '../utils/format'

interface MarketIndicesProps {
  indices: StockQuote[]
  loading: boolean
  colorMode: ColorMode
  selectedSymbol: string
  onSelect: (quote: StockQuote) => void
}

export function MarketIndices({
  indices,
  loading,
  colorMode,
  selectedSymbol,
  onSelect,
}: MarketIndicesProps) {
  const colors = getTrendColors(colorMode)

  if (loading && indices.length === 0) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-[62px] rounded-lg bg-[#131722] border border-[#232936] animate-pulse"
          />
        ))}
      </div>
    )
  }

  return (
    <div className="flex lg:grid lg:grid-cols-4 gap-2 overflow-x-auto no-scrollbar">
      {indices.map((idx) => {
        const isUp = (idx.change ?? 0) > 0
        const isDown = (idx.change ?? 0) < 0
        const textColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-300'
        const isSelected = selectedSymbol === idx.symbol

        return (
          <button
            key={idx.symbol}
            type="button"
            onClick={() => onSelect(idx)}
            className={`min-w-[162px] lg:min-w-0 flex-1 text-left rounded-lg px-3 py-2 transition-colors border cursor-pointer ${
              isSelected
                ? 'bg-[#1c2230] border-sky-500/70'
                : 'bg-[#131722] border-[#232936] hover:border-[#363e52] hover:bg-[#171c28]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400 truncate">{idx.name}</span>
              <span className="text-[10px] text-slate-500 font-mono">
                {idx.tradeTime ? idx.tradeTime.slice(0, 5) : idx.source}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <span className={`text-base font-bold tabular-nums ${textColor}`}>
                {formatPrice(idx.price, idx.price && idx.price >= 1000 ? 2 : 2)}
              </span>
              <span className={`text-xs font-semibold tabular-nums ${textColor}`}>
                {formatSigned(idx.change, '')} ({formatSigned(idx.changePercent, '%')})
              </span>
            </div>
          </button>
        )
      })}
    </div>
  )
}
