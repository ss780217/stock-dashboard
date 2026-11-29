import type { StockChips, StockHistory } from '../types'

export interface QuantFactor {
  label: string
  delta: number
}

export interface QuantVerdictResult {
  score: number
  badge: string
  badgeStyle: string
  histRef: string
  techTag: string
  chipsTag: string
  summaryText: string
  factors: QuantFactor[]
}

/**
 * EXP-008 Calibrated Multi-Factor Scoring Engine (Backtest Standard v1.0, 18,692 rows, 70/30 OOS):
 *   >= +4 : 強烈偏多   (5D NetWin 68.0%, Avg +4.72%, OOS 68.9%)
 *   +2~+3 : 偏多觀察   (5D NetWin 52.6%, Avg +1.83%, OOS 55.3%)
 *    0~+1 : 中性觀望   (5D NetWin 47.3%, Avg +0.56%)
 *   -2~-1 : 偏弱保守   (5D NetWin 37.3%, Avg -1.70%, Drop 58.1%)
 *   <= -3 : 高檔/空方警戒 (5D NetWin 30.3%, Avg -3.94%, Drop 66.4%)
 */
export function evaluateQuantVerdict(
  history: StockHistory,
  chips: StockChips | null,
  chipsLoading: boolean,
  symbol: string
): QuantVerdictResult {
  const lastC = history.candles[history.candles.length - 1].close
  const m5 = history.ma5[history.ma5.length - 1]?.value
  const m20 = history.ma20[history.ma20.length - 1]?.value
  const m60 = history.ma60[history.ma60.length - 1]?.value
  const kl = history.keyLevels
  const qm = history.quantMeta
  const sigs = qm?.signals ?? []
  const hasBullSig = sigs.some((s) => s.side === 'bull')
  const hasBearSig = sigs.some((s) => s.side === 'bear')

  const kVal = kl?.kVal ?? null
  const isKdOversold = kVal !== null && kVal < 25
  const isKdOverbought = kVal !== null && kVal > 80

  const mktBull = qm?.marketAboveMa20 ?? null
  const breadth = qm?.marketBreadthPct ?? null
  const isUp3 = Boolean(qm?.isUp3)
  const isSurge5d = Boolean(qm?.isSurge5d)
  const isMarginFlush = Boolean(qm?.isMarginFlush)
  const isHighMarginUtil = Boolean(qm?.isHighMarginUtil)

  // Descriptive technical tag
  let techTag = '區間整理'
  if (m5 !== undefined && m20 !== undefined && m60 !== undefined) {
    if (lastC > m5 && m5 > m20 && m20 > m60) techTag = '多頭排列'
    else if (lastC < m5 && m5 < m20 && m20 < m60) techTag = '空頭承壓'
    else if (lastC >= m20) techTag = '站穩月線'
    else if (lastC >= m5 && lastC < m20) techTag = '弱勢反彈'
    else techTag = '月線下整理'
  }

  // Chips state from live chips endpoint (if loaded for current symbol)
  const validChips =
    chips && chips.supported && chips.symbol.toUpperCase() === symbol.toUpperCase() ? chips : null
  let chipsTag = chipsLoading ? '載入中' : '無籌碼'
  let chipsNote = ''
  let mgDown3 = false
  let localMarginFlush = isMarginFlush

  if (validChips) {
    const inst5 = validChips.institutional.slice(-5)
    const f5 = inst5.reduce((s, r) => s + r.foreign, 0)
    const t5 = inst5.reduce((s, r) => s + r.trust, 0)
    const tot5 = inst5.reduce((s, r) => s + r.total, 0)
    const mg3 = validChips.margin.slice(-3)
    mgDown3 = mg3.length === 3 && mg3.every((r) => r.marginChange < 0)
    const latestMg = validChips.margin[validChips.margin.length - 1]
    if (latestMg && latestMg.marginBalance > 0) {
      const prevBal = latestMg.marginBalance - latestMg.marginChange
      if (prevBal >= 200 && latestMg.marginChange <= -200 && (latestMg.marginChange / prevBal) * 100 <= -5) {
        localMarginFlush = true
      }
    }

    if (f5 > 0 && t5 > 0) {
      chipsTag = '土洋合買'
      chipsNote = `外資投信近 5 日同步買超 ${tot5.toLocaleString('en-US')} 張`
    } else if (tot5 > 0) {
      chipsTag = '法人偏多'
      chipsNote = `近 5 日三大法人買超 ${tot5.toLocaleString('en-US')} 張`
    } else if (f5 < 0 && t5 < 0) {
      chipsTag = '法人雙賣'
      chipsNote = `外資投信近 5 日同步賣超 ${Math.abs(tot5).toLocaleString('en-US')} 張`
    } else if (tot5 < 0) {
      chipsTag = '法人調節'
      chipsNote = `近 5 日三大法人賣超 ${Math.abs(tot5).toLocaleString('en-US')} 張`
    } else {
      chipsTag = '籌碼中性'
    }
    if (mgDown3) chipsNote = chipsNote ? `${chipsNote}、融資連3減` : '融資連 3 日減少洗浮額'
  }

  // Exact EXP-008 calibrated factor weights
  const factors: QuantFactor[] = []
  let score = 0

  if (hasBullSig) {
    score += 3
    factors.push({ label: `v1.0 多方認證 (${sigs.filter((s) => s.side === 'bull').map((s) => s.label).join('、')})`, delta: 3 })
  }
  if (localMarginFlush || mgDown3) {
    score += 1
    factors.push({ label: localMarginFlush ? '融資單日急減洗淨浮額' : '融資連 3 日減少', delta: 1 })
  }
  if (isKdOversold) {
    score += 1
    factors.push({ label: `KD 低檔超賣 (K${kVal?.toFixed(0)})`, delta: 1 })
  }
  if (mktBull === true && (breadth === null || (breadth >= 45 && breadth <= 75))) {
    score += 1
    factors.push({ label: breadth !== null ? `大盤多頭且廣度健康 (${breadth.toFixed(0)}%)` : '大盤站上 MA20 多頭', delta: 1 })
  }
  if (qm?.isHotSector && !isKdOverbought) {
    score += 1
    factors.push({ label: `強勢風口族群 (${qm.sector})`, delta: 1 })
  }

  if (hasBearSig) {
    score -= 3
    factors.push({ label: `v1.0 反比避雷 (${sigs.filter((s) => s.side === 'bear').map((s) => s.label).join('、')})`, delta: -3 })
  }
  if (breadth !== null && breadth < 40 && isUp3) {
    score -= 2
    factors.push({ label: `市場廣度偏弱(${breadth.toFixed(0)}%)卻逆勢連漲3日`, delta: -2 })
  }
  if (breadth !== null && (breadth < 40 || breadth > 75)) {
    score -= 1
    factors.push({ label: breadth < 40 ? `市場廣度偏弱 (${breadth.toFixed(0)}%)` : `市場廣度過熱 (${breadth.toFixed(0)}%)`, delta: -1 })
  } else if (mktBull === false && breadth === null) {
    score -= 1
    factors.push({ label: '大盤跌破 MA20 修正期', delta: -1 })
  }
  if (isHighMarginUtil || (isKdOverbought && isSurge5d)) {
    score -= 1
    factors.push({ label: isHighMarginUtil ? '融資使用率偏高 (≥40%)' : 'KD超買且5日急漲過熱', delta: -1 })
  }
  if (qm?.isWeakSector) {
    score -= 1
    factors.push({ label: `弱勢板塊族群 (${qm.sector})`, delta: -1 })
  }

  let badge = '中性觀望'
  let badgeStyle = 'bg-slate-700/70 text-slate-100 border-slate-500/50'
  let histRef = 'EXP-008 實測 5日淨勝 47.3% · 均 +0.56%'
  let action = '多空實證因子互抵，未達高勝率門檻，建議中性觀望、等待關鍵位階或籌碼明確表態。'

  if (score >= 4) {
    badge = '強烈偏多'
    badgeStyle = 'bg-[#f6465d]/25 text-rose-100 border-[#f6465d]/60'
    histRef = 'EXP-008 實測 5日淨勝 68.0% · 均 +4.72%（樣本外 68.9%）'
    action = '多項 v1.0 高勝率因子同步共振，統計期望值顯著偏多，可納入 5 日波段積極布局觀察。'
  } else if (score >= 2) {
    badge = '偏多觀察'
    badgeStyle = 'bg-amber-500/20 text-amber-200 border-amber-400/50'
    histRef = 'EXP-008 實測 5日淨勝 52.6% · 均 +1.83%（樣本外 55.3%）'
    action = '整體具備正向超額優勢，可搭配盤中量能與支撐位階分批觀察，不宜過度追高。'
  } else if (score <= -3) {
    badge = '高檔/空方警戒'
    badgeStyle = 'bg-[#0ecb81]/25 text-emerald-100 border-[#0ecb81]/60'
    histRef = 'EXP-008 實測 5日下跌率 66.4% · 均 -3.94%'
    action = '多重反比避雷因子疊加，短線回檔／補跌風險極高，切忌追買，有持股宜逢高分批獲利了結。'
  } else if (score <= -1) {
    badge = '偏弱保守'
    badgeStyle = 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40'
    histRef = 'EXP-008 實測 5日下跌率 58.1% · 均 -1.70%'
    action = '實證因子偏向空方逆風（大盤廣度／族群／過熱承壓），建議保守觀望、嚴控部位。'
  }

  const summaryText = chipsNote ? `${action}（${chipsNote}）` : action

  return {
    score,
    badge,
    badgeStyle,
    histRef,
    techTag,
    chipsTag,
    summaryText,
    factors,
  }
}
