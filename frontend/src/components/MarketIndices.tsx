import type { ColorMode, StockQuote } from '../types'
import { formatPrice, formatSigned, getTrendColors } from '../utils/format'
import { InfoTooltip, type TooltipGuide } from './InfoTooltip'

interface MarketIndicesProps {
  indices: StockQuote[]
  loading: boolean
  colorMode: ColorMode
  selectedSymbol: string
  onSelect: (quote: StockQuote) => void
}

function getIndexGuide(idx: StockQuote): TooltipGuide {
  const pct = idx.changePercent ?? 0
  if (idx.symbol === '^TWII') {
    const verdict =
      pct >= 1.2
        ? `大盤強漲 ${formatSigned(pct, '%')}，權值股領攻、多方氣勢強；可搭配右側「即時漲跌家數」確認是否全市場齊漲。`
        : pct <= -1.2
          ? `大盤明顯拉回 ${formatSigned(pct, '%')}，系統性賣壓偏重，操作宜保守、嚴控追價。`
          : `大盤小幅震盪（${formatSigned(pct, '%')}），指數平穩，個股與族群輪動表現為主。`
    return {
      title: '台灣加權股價指數（TAIEX）',
      verdict,
      meaning: '代表上市全市場市值加權走勢，權值股（特別是台積電）影響力極大。',
      usage: '點擊可切換下方圖表查看大盤走勢。',
    }
  }
  if (idx.symbol === '^TWOII') {
    const verdict =
      pct >= 1.0
        ? `櫃買強漲 ${formatSigned(pct, '%')}，內資與中小型題材股買氣熱絡，適合偏多操作強勢族群。`
        : pct <= -1.0
          ? `櫃買走弱 ${formatSigned(pct, '%')}，中小型股賣壓較重、內資偏向退場觀望，慎防追高套牢。`
          : `櫃買區間震盪（${formatSigned(pct, '%')}），中小型股呈個別表現。`
    return {
      title: '櫃買指數（OTC）',
      verdict,
      meaning: '反映上櫃中小型股與內資主力的風險偏好，常領先大盤轉強或轉弱。',
      usage: '點擊可切換下方圖表查看櫃買走勢。',
    }
  }
  if (idx.metricType === 'turnover') {
    const ep = idx.estChangePercent ?? idx.changePercent ?? 0
    const verdict =
      ep >= 15
        ? `預估量較 5MA 明顯放大（${formatSigned(ep, '%', 1)}），市場資金積極進場；若指數收紅屬健康攻擊量，若收黑則留意高檔爆量換手。`
        : ep <= -15
          ? `預估量較 5MA 明顯萎縮（${formatSigned(ep, '%', 1)}），市場量縮觀望，盤中上攻續航力容易受限。`
          : `預估量與 5MA 均量接近（${formatSigned(ep, '%', 1)}），量能溫和正常，無異常失控或窒息。`
    return {
      title: '上市大盤成交值（現在 / 全天預估）',
      verdict,
      formula: '預估成交值 = 目前累積成交值 ÷ 盤中 U 型量能進度權重，並對比近 5 日均量（5MA）。',
      meaning: '「較 5MA +」代表量能放大、「較 5MA -」代表量縮觀望。',
    }
  }
  if (idx.metricType === 'fx') {
    const chg = idx.change ?? 0
    const verdict =
      chg < -0.02
        ? `台幣明顯升值（${formatSigned(pct, '%', 2)}），外資熱錢偏向匯入，對台股與電子權值股有利。`
        : chg > 0.02
          ? `台幣走貶（${formatSigned(pct, '%', 2)}），資金偏向外流觀望，權值股較易承壓。`
          : `匯率波動平緩（${formatSigned(pct, '%', 2)}），外資匯出入暫無明顯方向性衝擊。`
    return {
      title: 'USD/TWD 美元兌新台幣匯率',
      verdict,
      meaning: '數字「下跌」代表台幣升值（偏多）；數字「上升」代表台幣貶值（偏空）。',
    }
  }
  if (idx.metricType === 'breadth') {
    const up = idx.upCount ?? 0
    const down = idx.downCount ?? 0
    const upPct = idx.price ?? 50
    const verdict =
      upPct >= 65
        ? `主流股 ${upPct.toFixed(0)}% 上漲（▲${up} / ▼${down}），市場呈現健康普漲格局，多方氛圍濃厚。`
        : upPct <= 35
          ? `主流股僅 ${upPct.toFixed(0)}% 上漲（▲${up} / ▼${down}），多數個股走弱；若大盤仍撐紅須嚴防「拉積盤」假象，切忌追高。`
          : `主流股漲跌互見（▲${up} / ▼${down}，漲比 ${upPct.toFixed(0)}%），盤勢偏分歧輪動，重選股不重指數。`
    return {
      title: '即時漲跌家數（主流市場廣度）',
      verdict,
      formula: '統計上市前 120 大成交值主流股的即時上漲（▲）、平盤、下跌（▼）家數。',
      meaning: '一眼辨識全市場真實氣氛，防範單靠權值股撐盤的假多頭。',
    }
  }
  return {
    title: idx.fullName || idx.name,
    text: '台股即時市場指標。',
  }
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
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {Array.from({ length: 5 }).map((_, i) => (
          <div
            key={i}
            className="flex-1 min-w-[148px] h-[64px] rounded-lg bg-[#131722] border border-[#232936] animate-pulse"
          />
        ))}
      </div>
    )
  }

  return (
    <div className="flex gap-2 overflow-x-auto no-scrollbar">
      {indices.map((idx) => {
        const isUp = (idx.change ?? 0) > 0
        const isDown = (idx.change ?? 0) < 0
        const textColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-300'
        const isSelected = !idx.isMetricOnly && selectedSymbol === idx.symbol
        const guide = getIndexGuide(idx)

        if (idx.isMetricOnly) {
          if (idx.metricType === 'breadth') {
            const up = idx.upCount ?? 0
            const down = idx.downCount ?? 0
            const flat = idx.flatCount ?? 0
            const total = Math.max(1, up + down + flat)
            const upW = Math.round((up / total) * 100)
            const downW = Math.round((down / total) * 100)
            return (
              <InfoTooltip key={idx.symbol} guide={guide} as="div" className="flex-1 min-w-[148px]">
                <div className="h-full text-left rounded-lg px-2.5 py-2 bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors cursor-help">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-slate-400 truncate">{idx.name}</span>
                    <span className="text-[10px] text-slate-500 font-mono truncate">
                      {idx.subLabel || ''}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-1 mt-1 tabular-nums">
                    <span className={`text-sm font-bold ${colors.upText}`}>▲{up}</span>
                    <span className="text-[10px] text-slate-500">平{flat}</span>
                    <span className={`text-sm font-bold ${colors.downText}`}>▼{down}</span>
                  </div>
                  <div className="mt-1 h-1 w-full rounded-full overflow-hidden bg-slate-700/70 flex">
                    <div className="bg-[#f6465d]" style={{ width: `${upW}%` }} />
                    <div className="bg-[#0ecb81] ml-auto" style={{ width: `${downW}%` }} />
                  </div>
                </div>
              </InfoTooltip>
            )
          }

          if (idx.metricType === 'fx') {
            const fxTextColor = isDown ? colors.upText : isUp ? colors.downText : 'text-slate-300'
            return (
              <InfoTooltip key={idx.symbol} guide={guide} as="div" className="flex-1 min-w-[148px]">
                <div className="h-full text-left rounded-lg px-2.5 py-2 bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors cursor-help">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-slate-400 truncate">{idx.name}</span>
                    <span className={`text-[10px] font-medium truncate ${fxTextColor}`}>
                      {idx.subLabel || ''}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-1 mt-1">
                    <span className="text-sm font-bold tabular-nums text-slate-100">
                      {idx.price !== null ? idx.price.toFixed(3) : '--'}
                    </span>
                    <span className={`text-[11px] font-semibold tabular-nums ${fxTextColor}`}>
                      {idx.changePercent !== null && idx.changePercent !== undefined
                        ? formatSigned(idx.changePercent, '%', 2)
                        : '--'}
                    </span>
                  </div>
                </div>
              </InfoTooltip>
            )
          }

          // Combined current + estimated turnover vs 5MA card
          const estPct = idx.estChangePercent ?? idx.changePercent
          const estColor =
            (estPct ?? 0) > 0 ? colors.upText : (estPct ?? 0) < 0 ? colors.downText : 'text-slate-300'
          return (
            <InfoTooltip key={idx.symbol} guide={guide} as="div" className="flex-1 min-w-[168px]">
              <div className="h-full text-left rounded-lg px-2.5 py-1.5 bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors cursor-help flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-slate-400 truncate">{idx.name}</span>
                  <span className="text-[10px] text-slate-500 font-mono truncate">
                    {idx.subLabel || idx.tradeTime || ''}
                  </span>
                </div>
                <div className="mt-1 space-y-0.5 tabular-nums">
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-[11px] text-slate-300 font-semibold whitespace-nowrap">
                      <span className="text-slate-500 font-normal mr-0.5">現</span>
                      {idx.price !== null
                        ? `${idx.price.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}億`
                        : '--'}
                    </span>
                    <span className={`text-[10px] font-medium whitespace-nowrap ${textColor}`}>
                      {idx.changePercent !== null && idx.changePercent !== undefined
                        ? formatSigned(idx.changePercent, '%', 1)
                        : '--'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-[11px] text-sky-300 font-bold whitespace-nowrap">
                      <span className="text-slate-400 font-normal mr-0.5">估</span>
                      {idx.estPrice !== null && idx.estPrice !== undefined
                        ? `${idx.estPrice.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}億`
                        : '--'}
                    </span>
                    <span className={`text-[10px] font-semibold whitespace-nowrap ${estColor}`}>
                      {estPct !== null && estPct !== undefined
                        ? `較5MA ${formatSigned(estPct, '%', 1)}`
                        : '--'}
                    </span>
                  </div>
                </div>
              </div>
            </InfoTooltip>
          )
        }

        return (
          <InfoTooltip key={idx.symbol} guide={guide} as="div" className="flex-1 min-w-[158px]">
            <button
              type="button"
              onClick={() => onSelect(idx)}
              className={`w-full h-full text-left rounded-lg px-2.5 py-2 transition-colors border cursor-pointer ${
                isSelected
                  ? 'bg-[#1c2230] border-sky-500/70'
                  : 'bg-[#131722] border-[#232936] hover:border-[#363e52] hover:bg-[#171c28]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-slate-400 truncate">{idx.name}</span>
                <span className="text-[10px] text-slate-500 font-mono">
                  {idx.tradeTime ? idx.tradeTime.slice(0, 5) : idx.source}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-1 mt-1">
                <span className={`text-sm font-bold tabular-nums whitespace-nowrap ${textColor}`}>
                  {formatPrice(idx.price, idx.price && idx.price >= 1000 ? 2 : 2)}
                </span>
                <span className={`text-[11px] font-semibold tabular-nums whitespace-nowrap ${textColor}`}>
                  {formatSigned(idx.changePercent, '%')}
                </span>
              </div>
            </button>
          </InfoTooltip>
        )
      })}
    </div>
  )
}
