import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  History,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Target,
  TrendingDown,
  Trophy,
} from 'lucide-react'
import { fetchScreener } from '../api'
import type {
  ColorMode,
  ScreenerItem,
  ScreenerResponse,
  ScreenerStrategy,
} from '../types'
import { formatLots, formatPrice, formatSigned, formatSignedInt, getTrendColors } from '../utils/format'
import { InfoTooltip, type TooltipGuide } from './InfoTooltip'

interface ScreenerPanelProps {
  colorMode: ColorMode
  existingSymbols: string[]
  onSelectSymbol: (symbol: string) => void
  onAddToWatchlist: (symbol: string) => void
}

type SortField =
  | 'default'
  | 'price'
  | 'changePercent'
  | 'nextDayReturn'
  | 'tradeValue'
  | 'volumeRatio'
  | 'primaryMetric'
  | 'secondaryMetric'

const QUANT_COMBO_TABS: {
  key: ScreenerStrategy
  label: string
  winBadge: string
  desc: string
  icon: typeof Trophy
  guide: TooltipGuide
}[] = [
  {
    key: 'ai_bull',
    label: '✦ AI 綜合強多',
    winBadge: '5日勝率 68.0%',
    desc: 'EXP-008 實證校準總分 ≥ +4 分（整合 v1.0 多方訊號、融資洗淨、KD 超賣、大盤廣度與風口族群）',
    icon: Sparkles,
    guide: {
      title: '✦ AI 綜合強多（EXP-008 實證 ≥+4分，5日淨勝率 68.0% / 淨均報 +4.72%）',
      formula: '與個股頁「AI 終極總合結論」完全同源：v1.0多方(+3) + 融資急減/連3減(+1) + KD<25(+1) + 大盤廣度健康(+1) + 風口族群(+1)，扣除負向因子後總分 ≥ +4。',
      meaning: '18,692 筆 1 年期全市場實測：樣本內 67.5% → 樣本外 68.9%（n=175），多因子共振且嚴格單調遞增。',
      usage: '一鍵篩出全市場「AI 終極總合結論」達強烈偏多等級的標的，點擊可直達看盤頁再跑 Gemini 深度總結。',
    },
  },
  {
    key: 'margin_triple_buy',
    label: '三維極致抄底',
    winBadge: '5日勝率 73.3%',
    desc: '融資單日急減(<-5%且≥200張) ＋ 法人近2日買超 ＋ KD超賣(K<25)，散戶籌碼×法人×技術三維共振',
    icon: Trophy,
    guide: {
      title: '三維極致抄底（v1.0 1年期回測 5日淨勝率 73.3% / 淨均報 +7.06%）',
      formula: '融資單日減少 ≥ 5% 且 ≥ 200 張 ＋ 近 2 日三大法人合計買超 > 0 ＋ KD(9,3,3) K值 < 25。',
      meaning: '樣本內 65.5% → 樣本外 76.4%（n=101），散戶融資斷頭殺出時法人逆勢接手，勝率與報酬最高。',
      usage: '觸發次數最精準，屬於 5 日波段抄底王牌訊號。',
    },
  },
  {
    key: 'margin_inst_buy',
    label: '資減法人低接',
    winBadge: '5日勝率 68.4%',
    desc: '融資連減 ≥ 3 日 ＋ 法人近5日累計買超 ＋ KD超賣(K<25)，籌碼沉澱完畢且法人持續吸收',
    icon: Target,
    guide: {
      title: '資減法人低接（v1.0 1年期回測 5日淨勝率 68.4% / 淨均報 +5.42%）',
      formula: '融資餘額連續減少 ≥ 3 個交易日 ＋ 近 5 日三大法人累計買超 > 0 ＋ KD(9,3,3) K值 < 25。',
      meaning: '樣本內 63.4% → 樣本外 73.7%（n=158），散戶退場、法人吸籌的穩健低接結構。',
      usage: '多頭盤 (58.9%) 與空頭盤 (73.5%) 皆顯著打敗大盤基準，適合 5 日波段布局。',
    },
  },
  {
    key: 'margin_flush_oversold',
    label: '融資斷頭超賣',
    winBadge: '5日勝率 66.5%',
    desc: '融資單日急減(<-5%且≥200張) ＋ KD超賣(K<25)，多頭(63.3%)與空頭(67.6%)雙盤零衰減',
    icon: TrendingDown,
    guide: {
      title: '融資斷頭超賣（v1.0 1年期回測 5日淨勝率 66.5% / 淨均報 +4.62%）',
      formula: '融資單日減少 ≥ 5% 且 ≥ 200 張 ＋ KD(9,3,3) K值 < 25。',
      meaning: '樣本內 66.1% → 樣本外 66.7%（n=346），多頭盤 63.3%、空頭盤 67.6%，全天候不挑盤勢。',
      usage: '樣本數最充足且表現最穩定，抓散戶停損洗淨後的 5 日反彈波段。',
    },
  },
  {
    key: 'rev_12m_high',
    label: '營收大戶主升段',
    winBadge: '20日勝62.5% · +10.2%',
    desc: '【20日多頭主升段】官方月營收創12個月新高 ＋ 400張大戶近4週吃貨 ≥ +2% ＋ 站上月線，EXP-011 2年期實測零衰減（大盤多頭勝率 64.7%）',
    icon: Trophy,
    guide: {
      title: '營收大戶主升段（EXP-011 2年期回測 20日淨勝 62.5% / 淨均報 +10.23%）',
      formula: '最新官方月營收（11號後生效）創近 12 個月新高 ＋ 集保 400 張以上大戶近 4 週持股增加 ≥ +2.0% ＋ 股價站上月線 MA20。',
      meaning: '2年期樣本內 62.6% → 樣本外 62.4%（零衰減，n=320），20日淨均報 +10.23%（樣本外 +10.71%），為大盤基準 (+2.91%) 的 3.5 倍。',
      usage: '屬於純正「多頭主升段」20 日月波段策略（大盤多頭勝率 64.7%），若大盤跌破月線進入修正期（空頭勝率 39.3%）應減碼或觀望。',
    },
  },
]

const BEARISH_COMBO_TABS: {
  key: ScreenerStrategy
  label: string
  dropBadge: string
  desc: string
  icon: typeof AlertTriangle
  guide: TooltipGuide
}[] = [
  {
    key: 'ai_bear',
    label: '✦ AI 綜合警戒',
    dropBadge: '5日跌率 66.4%',
    desc: 'EXP-008 實證校準總分 ≤ -3 分（整合 v1.0 避雷訊號、弱盤逆漲、高融資擁擠、廣度極端與弱勢族群）',
    icon: AlertTriangle,
    guide: {
      title: '✦ AI 綜合警戒（EXP-008 實證 ≤-3分，5日跌率 66.4% / 均 -3.94%）',
      formula: '與個股頁「AI 終極總合結論」完全同源：v1.0反比避雷(-3) + 弱盤逆漲3日(-2) + 廣度過弱/過熱(-1) + 高融資/過熱(-1) + 弱勢族群(-1)，總分 ≤ -3。',
      meaning: '18,692 筆 1 年期實測：5 日淨勝率僅 30.3%（樣本外 30.8%，n=492），下跌機率高達 66.4%。',
      usage: '全市場高風險地雷雷達，用來檢查手中持股是否亮紅燈、或避免追高套牢。',
    },
  },
  {
    key: 'high_margin_surge',
    label: '高融資急漲避雷',
    dropBadge: '5日跌率 63.2%',
    desc: '融資使用率 > 40% 且近 5 日急漲 ≥ +8%，散戶槓桿過重極易回檔（5日均 -2.75%）',
    icon: AlertTriangle,
    guide: {
      title: '高融資急漲避雷（v1.0 1年期回測 5日跌率 63.2% / 均 -2.75%）',
      formula: '融資使用率（融資餘額 ÷ 限額）≥ 40% ＋ 近 5 個交易日漲幅 ≥ +8%。',
      meaning: '樣本內 63.4% → 樣本外 61.9%（n=247）；連多頭盤下跌率都高達 62.4%（空頭盤 71.4%）。',
      usage: '籌碼塞滿散戶融資又短期急拉，切忌追高，有持股可分批獲利了結。',
    },
  },
  {
    key: 'bear_mkt_up3',
    label: '弱勢盤連漲誘多',
    dropBadge: '5日跌率 61.1%',
    desc: '大盤跌破 MA20 修正期間，個股逆勢連漲 ≥ 3 日，2年期驗證 5日跌率 61.1%（均 -2.22%）',
    icon: TrendingDown,
    guide: {
      title: '弱勢盤連漲誘多（v1.0 2年期回測 5日跌率 61.1% / 均 -2.22%）',
      formula: '加權指數收盤 < MA20（大盤修正）＋ 個股連續上漲 ≥ 3 個交易日。',
      meaning: '2年期樣本內 59.2% → 樣本外 63.5%（n=1,366），扣成本做空淨勝率 56.9%。',
      usage: '僅在大盤跌破月線時觸發；多頭盤為 0 檔屬正常現象，提醒弱勢盤勿追連漲股。',
    },
  },
  {
    key: 'div_overbought',
    label: '高檔量價背離',
    dropBadge: '5日跌率 59.2%',
    desc: 'KD(K>80) 高檔超買但 OBV 能量潮跌破 10 日線，2年期多空雙盤皆領先基準 +10%（均 -1.51%）',
    icon: AlertTriangle,
    guide: {
      title: '高檔量價背離（v1.0 2年期回測 5日跌率 59.2% / 均 -1.51%）',
      formula: 'KD(9,3,3) K值 > 80（高檔超買）＋ OBV 能量潮 < OBV 10日均線（量能背離轉弱）。',
      meaning: '2年期樣本內 55.4% → 樣本外 65.7%（n=277），多頭盤 57.9% / 空頭盤 64.3%，雙盤皆高於基準 +10%～+13%。',
      usage: '主力邊拉邊出貨的經典背離訊號，適合持股減碼警訊或反向觀察。',
    },
  },
]

const BEARISH_STRATEGY_SET = new Set<ScreenerStrategy>(['ai_bear', 'high_margin_surge', 'bear_mkt_up3', 'div_overbought'])

function buildAiScoreGuide(item: ScreenerItem): TooltipGuide {
  const score = item.aiScore ?? 0
  const badge = item.aiBadge ?? '中性觀望'
  const scoreStr = score > 0 ? `+${score}` : `${score}`

  const breakdown = (item.aiFactors ?? []).map((raw) => {
    const m = raw.match(/^([+-]?\d+)\s+(.*)$/)
    if (m) return { delta: Number(m[1]), label: m[2] }
    return { delta: 0, label: raw }
  })

  let histRef = 'EXP-008 實測 5日淨勝 47.3% · 均 +0.56%（中性觀望）'
  if (score >= 4) histRef = 'EXP-008 實測 5日淨勝 68.0% · 均 +4.72%（樣本外 68.9%）'
  else if (score >= 2) histRef = 'EXP-008 實測 5日淨勝 52.6% · 均 +1.83%（樣本外 55.3%）'
  else if (score <= -3) histRef = 'EXP-008 實測 5日跌率 66.4% · 均 -3.94%（高檔/空方警戒）'
  else if (score <= -1) histRef = 'EXP-008 實測 5日淨勝 37.3% · 均 -1.70%（偏弱保守）'

  return {
    title: `${item.name} (${item.code}) AI 評分：${scoreStr} 分（${badge}）`,
    verdict: histRef,
    scoreBreakdown: breakdown.length > 0 ? breakdown : [{ delta: 0, label: '目前無顯著加減分因子觸發' }],
    scoreTotal: score,
    meaning: '評級分層：≥+4 強烈偏多｜+2~+3 偏多觀察｜0~+1 中性｜-2~-1 偏弱｜≤-3 高檔警戒。',
  }
}

export function ScreenerPanel({
  colorMode,
  existingSymbols,
  onSelectSymbol,
  onAddToWatchlist,
}: ScreenerPanelProps) {
  const colors = getTrendColors(colorMode)
  const existingSet = useMemo(() => new Set(existingSymbols.map((s) => s.toUpperCase())), [existingSymbols])

  const [strategy, setStrategy] = useState<ScreenerStrategy>('ai_bull')
  const [minVolume, setMinVolume] = useState<number>(1000)
  const [excludeEtf, setExcludeEtf] = useState<boolean>(true)
  const [onlyUp, setOnlyUp] = useState<boolean>(false)
  const [asOfDate, setAsOfDate] = useState<string>('')

  const [sortField, setSortField] = useState<SortField>('default')
  const [sortAsc, setSortAsc] = useState<boolean>(false)

  const [data, setData] = useState<ScreenerResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const reqSeqRef = useRef(0)

  const loadData = useCallback(
    async (forceRefresh = false) => {
      const seq = ++reqSeqRef.current
      if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)
      try {
        const res = await fetchScreener({
          strategy,
          investor: 'total',
          minStreak: 3,
          minVolRatio: 2.0,
          minVolume,
          excludeEtf,
          onlyUp,
          asOf: asOfDate || null,
          refresh: forceRefresh,
        })
        if (seq !== reqSeqRef.current) return
        setData(res)
      } catch (e) {
        if (seq !== reqSeqRef.current) return
        setError(e instanceof Error ? e.message : '盤後選股載入失敗')
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [strategy, minVolume, excludeEtf, onlyUp, asOfDate]
  )

  useEffect(() => {
    setSortField('default')
    setSortAsc(false)
    loadData(false)
  }, [loadData])

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      if (!sortAsc) {
        setSortAsc(true)
      } else {
        setSortField('default')
        setSortAsc(false)
      }
    } else {
      setSortField(field)
      setSortAsc(false)
    }
  }

  const getStreak = useCallback((item: ScreenerItem) => item.totalStreak, [])

  const getInst5d = useCallback((item: ScreenerItem) => item.total5d, [])

  const getPrimarySortVal = useCallback(
    (item: ScreenerItem) => {
      if (strategy === 'ai_bull') return (item.aiScore ?? 0) * 1000 + item.total5d
      if (strategy === 'ai_bear') return -(item.aiScore ?? 0) * 1000 + (item.marginUtilPct ?? 0)
      if (strategy === 'rev_12m_high') return (item.whale4wDelta ?? -999) * 100 + (item.revYoyPct ?? 0)
      if (strategy === 'margin_triple_buy' || strategy === 'margin_flush_oversold') return -(item.marginChgPct ?? 0)
      if (strategy === 'margin_inst_buy') return (item.marginDownStreak ?? 0) * 100 - (item.kVal ?? 99)
      if (strategy === 'high_margin_surge') return item.marginUtilPct ?? -Infinity
      if (strategy === 'div_overbought') return item.kVal ?? -Infinity
      if (strategy === 'bear_mkt_up3') return item.upStreak * 100 + (item.return5d ?? 0)
      return getStreak(item) * 1000 + item.instBuyPct
    },
    [strategy, getStreak]
  )

  const getSecondarySortVal = useCallback(
    (item: ScreenerItem) => {
      if (strategy === 'margin_triple_buy') return item.total2d
      return getInst5d(item)
    },
    [strategy, getInst5d]
  )

  const sortedResults = useMemo(() => {
    const list = data?.results ?? []
    if (sortField === 'default') return list
    return [...list].sort((a, b) => {
      let av = 0
      let bv = 0
      if (sortField === 'price') {
        av = a.price
        bv = b.price
      } else if (sortField === 'changePercent') {
        av = a.changePercent ?? -Infinity
        bv = b.changePercent ?? -Infinity
      } else if (sortField === 'nextDayReturn') {
        av = a.nextDayReturnPct ?? -Infinity
        bv = b.nextDayReturnPct ?? -Infinity
      } else if (sortField === 'tradeValue') {
        av = a.tradeValue
        bv = b.tradeValue
      } else if (sortField === 'volumeRatio') {
        av = a.volumeRatio
        bv = b.volumeRatio
      } else if (sortField === 'primaryMetric') {
        av = getPrimarySortVal(a)
        bv = getPrimarySortVal(b)
      } else if (sortField === 'secondaryMetric') {
        av = getSecondarySortVal(a)
        bv = getSecondarySortVal(b)
      }
      return sortAsc ? av - bv : bv - av
    })
  }, [data, sortField, sortAsc, getPrimarySortVal, getSecondarySortVal])

  const SortIcon = ({ col }: { col: SortField }) => {
    if (sortField !== col) return null
    return sortAsc ? <ArrowUp className="w-3 h-3 inline ml-0.5" /> : <ArrowDown className="w-3 h-3 inline ml-0.5" />
  }

  const allTabs = [...QUANT_COMBO_TABS, ...BEARISH_COMBO_TABS]
  const activeMeta = allTabs.find((t) => t.key === strategy) ?? QUANT_COMBO_TABS[0]
  const isBearishStrategy = BEARISH_STRATEGY_SET.has(strategy)
  const investorLabel = '三大法人'

  const primaryColMeta: { label: string; guide: TooltipGuide } =
    strategy === 'ai_bull' || strategy === 'ai_bear'
      ? {
          label: 'AI 評分',
          guide: {
            title: 'EXP-008 AI 綜合評分（Hover 看明細）',
            text: '與個股頁完全同源的量化實證評分（≥+4 強烈偏多 / ≤-3 高檔警戒）；滑鼠移至分數上可展開完整加減分細項。',
          },
        }
      : strategy === 'rev_12m_high'
        ? {
            label: '大戶4週 / 營收YoY',
            guide: {
              title: '400張大戶近4週吃貨幅度 & 最新月營收 YoY%',
              text: '上方為集保 ≥400 張大戶近 4 週持股比例增減（≥+2.0% 代表主力大幅吸籌）；下方為最新創 12 個月新高之月營收年增率 YoY%。',
            },
          }
        : strategy === 'margin_triple_buy' || strategy === 'margin_flush_oversold'
      ? {
          label: '融資急減 / KD-K',
          guide: {
            title: '當日融資減幅與 KD(9,3,3) K值',
            text: '上方為當日融資張數與減幅（≤-5%且≥200張代表散戶停損洗淨）；下方為超賣 K 值（<25）。',
          },
        }
      : strategy === 'margin_inst_buy'
        ? {
            label: '資連減 / KD-K',
            guide: {
              title: '融資連減天數與 KD(9,3,3) K值',
              text: '上方為融資連續減少天數（≥3日）；下方為超賣 K 值（<25），搭配右側近 5 日法人買超。',
            },
          }
        : strategy === 'high_margin_surge'
          ? {
              label: '融資使用率 / 5日',
              guide: {
                title: '融資使用率 % 與近 5 日漲幅',
                text: '融資使用率 ≥ 40% 代表散戶槓桿擁擠，短期再急漲 ≥ 8% 極易引發高檔獲利了結回檔。',
              },
            }
          : strategy === 'div_overbought'
            ? {
                label: 'KD-K / OBV',
                guide: {
                  title: 'KD(9,3,3) K值與 OBV 背離',
                  text: 'K值 > 80 處於高檔超買，但 OBV 已跌破 10 日均線，代表上漲量縮、主力邊拉邊出。',
                },
              }
            : {
                label: '連漲 / 5日漲幅',
                guide: {
                  title: '弱勢盤逆勢連漲天數與 5 日漲幅',
                  text: '大盤處於月線下方修正，個股逆勢連漲 ≥ 3 日，短線補跌風險高。',
                },
              }

  const secondaryColMeta: { label: string; guide: TooltipGuide } =
    strategy === 'margin_triple_buy'
      ? {
          label: '近2日法人 / 大戶%',
          guide: {
            title: '近 2 日三大法人累計(張) / 集保大戶%',
            text: '上方為近 2 個交易日三大法人逆勢買超合計張數；下方為最新一週集保 ≥400 張大戶持股比例。',
          },
        }
      : {
          label: `近5日${investorLabel} / 大戶%`,
          guide: {
            title: `近 5 日${investorLabel}累計(張) / 集保大戶%`,
            text: '上方為近 5 個交易日累計買賣超張數；下方為最新一週集保 ≥400 張大戶持股比例。',
          },
        }

  return (
    <div className="space-y-3">
      {/* Header + Strategy Selector Card */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] p-3.5 sm:p-4 space-y-3">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white leading-tight">盤後選股</h1>
              <p className="text-[11px] text-slate-400">
                上市全市場盤後掃描（TWSE 三大法人＋融資融券＋技術面＋大盤多空）
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            {/* Left: Date Selector + Rescan Controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {data && (
                <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#0b0e11] border border-[#2a3142]">
                  {loading || refreshing ? (
                    <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                  ) : (
                    <Calendar className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <span className="text-slate-400">基準日</span>
                  <input
                    type="date"
                    value={asOfDate || data.asOfDate}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => setAsOfDate(e.target.value)}
                    className="bg-transparent text-slate-100 font-mono text-[11px] focus:outline-none cursor-pointer [color-scheme:dark]"
                    title="選擇歷史基準日，查看隔日與 5 日後實際表現"
                  />
                  {asOfDate && (
                    <button
                      type="button"
                      onClick={() => setAsOfDate('')}
                      disabled={loading || refreshing}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 text-[10px] font-medium cursor-pointer disabled:opacity-50"
                      title="回到最新交易日"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      最新
                    </button>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => loadData(true)}
                disabled={refreshing || loading}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#0b0e11] border border-[#2a3142] text-slate-300 hover:border-sky-500/60 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
                重掃
              </button>
            </div>

            {/* Right: Top-Down Macro Readouts (TAIEX + Breadth + SOX) */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {data && data.marketAboveMa20 !== null && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border font-semibold transition-opacity ${
                    loading || refreshing
                      ? 'bg-slate-800/60 text-slate-300 border-[#2a3142] opacity-80'
                      : data.marketAboveMa20
                        ? 'bg-[#f6465d]/15 text-[#f6465d] border-[#f6465d]/35'
                        : 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/35'
                  }`}
                >
                  {loading || refreshing ? (
                    <Loader2 className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                  ) : (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        data.marketAboveMa20 ? 'bg-[#f6465d]' : 'bg-[#0ecb81]'
                      }`}
                    />
                  )}
                  {data.marketAboveMa20 ? '大盤多頭 (站上MA20)' : '大盤修正 (跌破MA20)'}
                </span>
              )}
              {data && data.marketReturn5d !== null && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[#0b0e11] border border-[#232936] font-mono transition-opacity ${
                    loading || refreshing ? 'opacity-70 text-slate-400' : ''
                  }`}
                >
                  {(loading || refreshing) && (
                    <Loader2 className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                  )}
                  <span>5日大盤 {formatSigned(data.marketReturn5d, '%')}</span>
                </span>
              )}
              {data && data.marketBreadthPct !== null && data.marketBreadthPct !== undefined && (
                <InfoTooltip
                  guide={{
                    title: '台股市場廣度（站上 MA20 股票比例）',
                    formula: '主流上市股收盤站上 20 日均線的家數百分比。',
                    meaning: '2年期回測：廣度 >55% 時 10日均報 +1.61%；廣度 <40% 驟降至 -2.03%（比單看加權指數更能防「拉積盤」失真）；>75% 則為短線過熱警訊。',
                  }}
                >
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border font-mono cursor-help transition-opacity ${
                      loading || refreshing
                        ? 'bg-slate-800/60 text-slate-400 border-[#2a3142] opacity-70'
                        : data.marketBreadthPct < 40
                          ? 'bg-[#0ecb81]/15 text-[#0ecb81] border-[#0ecb81]/35'
                          : data.marketBreadthPct > 75
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                            : 'bg-[#0b0e11] text-slate-200 border-[#232936]'
                    }`}
                  >
                    {(loading || refreshing) && (
                      <Loader2 className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                    )}
                    <span>
                      廣度 {data.marketBreadthPct.toFixed(0)}%
                      {data.marketBreadthPct < 40 ? ' 偏弱' : data.marketBreadthPct > 75 ? ' 過熱' : ''}
                    </span>
                  </span>
                </InfoTooltip>
              )}
              {data && data.soxReturn5d !== null && data.soxReturn5d !== undefined && (
                <InfoTooltip
                  guide={{
                    title: '美股費城半導體（^SOX）前日狀態',
                    meaning: '台股與費半高度連動。2年期回測：費半站上 MA20 時台股 10日均報 +1.93%；跌破 MA20 時掉至 -0.82%。',
                  }}
                >
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border font-mono cursor-help transition-opacity ${
                      loading || refreshing
                        ? 'bg-slate-800/60 text-slate-400 border-[#2a3142] opacity-70'
                        : data.soxAboveMa20
                          ? 'bg-[#0b0e11] text-rose-300 border-rose-500/25'
                          : 'bg-[#0b0e11] text-emerald-300 border-emerald-500/25'
                    }`}
                  >
                    {(loading || refreshing) && (
                      <Loader2 className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                    )}
                    <span>費半 {formatSigned(data.soxReturn5d, '%')}</span>
                  </span>
                </InfoTooltip>
              )}
            </div>
          </div>

          {/* Top-Down Sector Wind-Tunnel Strip */}
          {data && ((data.topSectors && data.topSectors.length > 0) || (data.weakSectors && data.weakSectors.length > 0)) && (
            <div
              className={`rounded-md bg-[#0b0e11] border border-[#1e2433] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] transition-opacity ${
                loading || refreshing ? 'opacity-60' : ''
              }`}
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                <InfoTooltip
                  guide={{
                    title: '強勢族群風口（近 5 日產業均漲幅前段）',
                    meaning: '2年期回測：站在前 3 強勢風口族群的個股 10 日均報 +2.04%，明顯優於破線弱勢族群（-0.99%）。括號內為該族群站上 MA20 比例。',
                  }}
                >
                  <span className="text-amber-300 font-semibold cursor-help">🔥 風口族群</span>
                </InfoTooltip>
                {data.topSectors && data.topSectors.length > 0 ? (
                  data.topSectors.map((sec) => (
                    <span
                      key={sec.sector}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#f6465d]/10 border border-[#f6465d]/25 text-slate-200 font-mono text-[10px]"
                    >
                      <span className="font-sans font-medium text-slate-100">{sec.sector}</span>
                      <span className="text-[#f6465d] font-semibold">{formatSigned(sec.avgReturn5d, '%', 1)}</span>
                      {sec.breadthPct !== null && (
                        <span className="text-slate-400">({sec.breadthPct.toFixed(0)}%)</span>
                      )}
                    </span>
                  ))
                ) : (
                  <span className="text-slate-500 text-[10px]">今日無正報酬強勢族群</span>
                )}
              </div>
              {data.weakSectors && data.weakSectors.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-slate-400 font-semibold">🧊 弱勢族群</span>
                  {data.weakSectors.map((sec) => (
                    <span
                      key={sec.sector}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0ecb81]/10 border border-[#0ecb81]/25 text-slate-300 font-mono text-[10px]"
                    >
                      <span className="font-sans">{sec.sector}</span>
                      <span className="text-[#0ecb81] font-semibold">{formatSigned(sec.avgReturn5d, '%', 1)}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Highlighted 3 Backtested 60%+ Bullish Combo Strategies */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
            <Trophy className="w-3.5 h-3.5" />
            <span>實測回測 60%+ 高勝率多方組合（多指標共振）</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {QUANT_COMBO_TABS.map((tab) => {
              const Icon = tab.icon
              const active = strategy === tab.key
              const count = data?.counts?.[tab.key]
              return (
                <InfoTooltip key={tab.key} guide={tab.guide} as="div">
                  <button
                    type="button"
                    onClick={() => setStrategy(tab.key)}
                    className={`w-full text-left rounded-lg px-3 py-2 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/60 text-amber-100'
                        : 'bg-[#0f131c] border-amber-500/25 text-slate-200 hover:border-amber-400/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 text-xs font-bold truncate">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-amber-300' : 'text-amber-400/80'}`} />
                        <span className="truncate">{tab.label}</span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-medium">
                          {tab.winBadge}
                        </span>
                        {count !== undefined && (
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              active ? 'bg-amber-400 text-slate-950 font-bold' : 'bg-[#1a2030] text-slate-300'
                            }`}
                          >
                            {count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </InfoTooltip>
              )
            })}
          </div>
        </div>

        {/* Highlighted 3 Backtested 60%+ Bearish / Inverse Warning Combo Strategies */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>實測回測 60%+ 反比避雷組合（高機率回檔／放空參考）</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {BEARISH_COMBO_TABS.map((tab) => {
              const Icon = tab.icon
              const active = strategy === tab.key
              const count = data?.counts?.[tab.key]
              return (
                <InfoTooltip key={tab.key} guide={tab.guide} as="div">
                  <button
                    type="button"
                    onClick={() => setStrategy(tab.key)}
                    className={`w-full text-left rounded-lg px-3 py-2 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-100'
                        : 'bg-[#0f131c] border-emerald-500/25 text-slate-200 hover:border-emerald-400/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 text-xs font-bold truncate">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-emerald-300' : 'text-emerald-400/80'}`} />
                        <span className="truncate">{tab.label}</span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-medium">
                          {tab.dropBadge}
                        </span>
                        {count !== undefined && (
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              active ? 'bg-emerald-400 text-slate-950 font-bold' : 'bg-[#1a2030] text-slate-300'
                            }`}
                          >
                            {count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </InfoTooltip>
              )
            })}
          </div>
        </div>

        {/* Sub-filters Bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1e2433] text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Min Volume */}
            <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
              {[
                { val: 500, label: '量≥500張' },
                { val: 1000, label: '量≥1千張' },
                { val: 3000, label: '量≥3千張' },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setMinVolume(opt.val)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                    minVolume === opt.val
                      ? 'bg-[#232936] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Only Up (Red Candle) Toggle */}
            <button
              type="button"
              onClick={() => setOnlyUp((v) => !v)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                onlyUp
                  ? 'bg-[#f6465d]/20 text-[#f6465d] border-[#f6465d]/50'
                  : 'bg-[#0b0e11] text-slate-400 border-[#232936] hover:text-slate-200'
              }`}
            >
              {onlyUp ? '✓ 只看收紅' : '只看收紅'}
            </button>

            {/* Exclude ETF Toggle */}
            <button
              type="button"
              onClick={() => setExcludeEtf((v) => !v)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                excludeEtf
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-[#0b0e11] text-slate-400 border-[#232936]'
              }`}
            >
              {excludeEtf ? '✓ 已排除 ETF' : '包含 ETF'}
            </button>
          </div>

          <span className="text-[11px] text-slate-500">{activeMeta.desc}</span>
        </div>
      </div>

      {/* Historical Time-Machine Summary Banner */}
      {data?.isHistorical && data.forwardSummary && (
        <div className="rounded-lg bg-sky-500/10 border border-sky-500/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/20 text-sky-200 font-semibold text-[11px]">
              <History className="w-3.5 h-3.5" />
              基準日回測驗證
            </span>
            <span className="text-slate-200">
              基準日 <span className="font-mono font-semibold text-white">{data.asOfDate}</span>
              {data.forwardSummary.nextDayDate && (
                <>
                  {' '}→ 隔日 <span className="font-mono font-semibold text-white">{data.forwardSummary.nextDayDate}</span>
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-4 tabular-nums flex-wrap">
            {data.forwardSummary.nextDayCount > 0 && (
              <div>
                <span className="text-slate-400">隔日收盤：</span>
                <span className="font-semibold text-slate-100">
                  {isBearishStrategy
                    ? `下跌率 ${(data.forwardSummary.nextDayDropRate ?? 0).toFixed(1)}%`
                    : `勝率 ${data.forwardSummary.nextDayWinRate?.toFixed(1)}%`}
                </span>
                <span
                  className={`ml-1.5 font-bold ${
                    (data.forwardSummary.nextDayAvgPct ?? 0) > 0
                      ? colors.upText
                      : (data.forwardSummary.nextDayAvgPct ?? 0) < 0
                        ? colors.downText
                        : 'text-slate-300'
                  }`}
                >
                  均 {formatSigned(data.forwardSummary.nextDayAvgPct, '%')}
                </span>
              </div>
            )}
            {data.forwardSummary.after5dCount > 0 && (
              <div>
                <span className="text-slate-400">{data.forwardSummary.after5dLabel}：</span>
                <span className="font-semibold text-slate-100">
                  {isBearishStrategy
                    ? `下跌率 ${(data.forwardSummary.after5dDropRate ?? 0).toFixed(1)}%`
                    : `勝率 ${data.forwardSummary.after5dWinRate?.toFixed(1)}%`}
                </span>
                <span
                  className={`ml-1.5 font-bold ${
                    (data.forwardSummary.after5dAvgPct ?? 0) > 0
                      ? colors.upText
                      : (data.forwardSummary.after5dAvgPct ?? 0) < 0
                        ? colors.downText
                        : 'text-slate-300'
                  }`}
                >
                  均 {formatSigned(data.forwardSummary.after5dAvgPct, '%')}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Results Table Card */}
      <div className="relative rounded-lg bg-[#131722] border border-[#232936] overflow-hidden">
        {(loading || refreshing) && data && (
          <div className="absolute inset-0 z-20 bg-[#0b0e11]/75 backdrop-blur-[1px] flex items-center justify-center">
            <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#131722] border border-sky-500/40 shadow-xl text-xs text-slate-200">
              <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
              <span>
                {asOfDate
                  ? `正在載入 ${asOfDate} 全市場資料與隔日表現...`
                  : '正在更新最新全市場選股資料...'}
              </span>
            </div>
          </div>
        )}
        {loading && !data ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span>正在掃描上市全市場近 6 個交易日法人、價量、估值與大戶資料...</span>
          </div>
        ) : error ? (
          <div className="py-12 text-center text-xs text-red-400">{error}</div>
        ) : sortedResults.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            目前條件下無符合個股，可嘗試降低「最低成交量」或取消「只看收紅」濾網
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#0f131c] border-b border-[#232936] text-[11px] font-medium text-slate-400 select-none">
                  <th className="py-2 px-3">名稱 / 代號</th>
                  <th className="py-2 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('price')}
                      className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight"
                    >
                      <span>
                        收盤價
                        <SortIcon col="price" />
                      </span>
                      {data?.asOfDate && (
                        <span className="text-[10px] font-mono font-normal text-slate-500">
                          基準 {data.asOfDate.slice(5).replace('-', '/')}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('changePercent')}
                      className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight"
                    >
                      <span>
                        漲跌幅
                        <SortIcon col="changePercent" />
                      </span>
                      {data?.asOfDate && (
                        <span className="text-[10px] font-mono font-normal text-slate-500">
                          基準 {data.asOfDate.slice(5).replace('-', '/')}
                        </span>
                      )}
                    </button>
                  </th>
                  {data?.isHistorical && (
                    <th className="py-2 px-2 text-right">
                      <InfoTooltip
                        guide={{
                          title: '隔日 / 後續實際表現',
                          text: '上方為基準日隔天收盤漲跌幅（對比基準日收盤）；下方為隔日開盤買進後 5 個交易日（或截至最新收盤）之報酬。',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handleSort('nextDayReturn')}
                          className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight text-sky-300"
                        >
                          <span className="underline decoration-dotted decoration-sky-500/70 underline-offset-2">
                            隔日 / 後續
                            <SortIcon col="nextDayReturn" />
                          </span>
                          {data.forwardSummary?.nextDayDate && (
                            <span className="text-[10px] font-mono font-normal text-sky-400/80">
                              隔日 {data.forwardSummary.nextDayDate.slice(5).replace('-', '/')}
                            </span>
                          )}
                        </button>
                      </InfoTooltip>
                    </th>
                  )}
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip
                      guide={{
                        title: '當日成交值（億元）',
                        text: '個股當日總成交金額（單位：億元），數值越高代表市場資金越集中。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('tradeValue')}
                        className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight"
                      >
                        <span className="underline decoration-dotted decoration-slate-600 underline-offset-2">
                          成交值(億)
                          <SortIcon col="tradeValue" />
                        </span>
                        {data?.asOfDate && (
                          <span className="text-[10px] font-mono font-normal text-slate-500">
                            基準 {data.asOfDate.slice(5).replace('-', '/')}
                          </span>
                        )}
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip
                      guide={{
                        title: '量比 / 成交量（張）',
                        formula: '量比 = 當日成交張數 ÷ 前 5 個交易日均量。',
                        meaning: '2.0x 代表今天成交量是過去 5 天平均的 2 倍；下方為當日總成交張數。',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('volumeRatio')}
                        className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight"
                      >
                        <span className="underline decoration-dotted decoration-slate-600 underline-offset-2">
                          量比 / 量(張)
                          <SortIcon col="volumeRatio" />
                        </span>
                        {data?.asOfDate && (
                          <span className="text-[10px] font-mono font-normal text-slate-500">
                            基準 {data.asOfDate.slice(5).replace('-', '/')}
                          </span>
                        )}
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip guide={primaryColMeta.guide}>
                      <button
                        type="button"
                        onClick={() => handleSort('primaryMetric')}
                        className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight"
                      >
                        <span className="underline decoration-dotted decoration-slate-600 underline-offset-2">
                          {primaryColMeta.label}
                          <SortIcon col="primaryMetric" />
                        </span>
                        {data?.asOfDate && (
                          <span className="text-[10px] font-mono font-normal text-slate-500">
                            基準 {data.asOfDate.slice(5).replace('-', '/')}
                          </span>
                        )}
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right hidden sm:table-cell">
                    <InfoTooltip guide={secondaryColMeta.guide}>
                      <button
                        type="button"
                        onClick={() => handleSort('secondaryMetric')}
                        className="hover:text-slate-200 cursor-pointer inline-flex flex-col items-end gap-0.5 leading-tight"
                      >
                        <span className="underline decoration-dotted decoration-slate-600 underline-offset-2">
                          {secondaryColMeta.label}
                          <SortIcon col="secondaryMetric" />
                        </span>
                        {data?.asOfDate && (
                          <span className="text-[10px] font-mono font-normal text-slate-500">
                            基準 {data.asOfDate.slice(5).replace('-', '/')}
                          </span>
                        )}
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c2230] text-xs tabular-nums">
                {sortedResults.map((item) => {
                  const isUp = item.change > 0
                  const isDown = item.change < 0
                  const priceColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-200'
                  const pillClass = isUp
                    ? colors.upBg
                    : isDown
                      ? colors.downBg
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  const inWatchlist = existingSet.has(item.symbol.toUpperCase())
                  const inst5d = getInst5d(item)

                  return (
                    <tr
                      key={item.symbol}
                      onClick={() => onSelectSymbol(item.symbol)}
                      className="hover:bg-[#1a2030] transition-colors cursor-pointer"
                    >
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-100">{item.name}</span>
                          <span className="text-[11px] font-mono text-slate-400">{item.code}</span>
                          {item.aiScore !== undefined && Math.abs(item.aiScore) >= 2 && strategy !== 'ai_bull' && strategy !== 'ai_bear' && (
                            <InfoTooltip guide={buildAiScoreGuide(item)}>
                              <span
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-help ${
                                  item.aiScore >= 4
                                    ? 'bg-[#f6465d]/20 text-rose-200 border-[#f6465d]/45'
                                    : item.aiScore >= 2
                                      ? 'bg-amber-500/15 text-amber-200 border-amber-500/35'
                                      : item.aiScore <= -3
                                        ? 'bg-[#0ecb81]/20 text-emerald-200 border-[#0ecb81]/45'
                                        : 'bg-slate-700/60 text-slate-300 border-slate-600/50'
                                }`}
                              >
                                AI {item.aiScore > 0 ? `+${item.aiScore}` : item.aiScore}
                              </span>
                            </InfoTooltip>
                          )}
                          {item.sector && (
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                item.isHotSector
                                  ? 'bg-[#f6465d]/15 text-rose-200 border-[#f6465d]/35'
                                  : item.isWeakSector
                                    ? 'bg-[#0ecb81]/10 text-emerald-300 border-[#0ecb81]/25'
                                    : 'bg-[#1a2030] text-slate-400 border-[#262e40]'
                              }`}
                            >
                              {item.isHotSector ? `🔥 ${item.sector}` : item.sector}
                            </span>
                          )}
                          {item.isRev12mHigh && strategy !== 'rev_12m_high' ? (
                            <span
                              title={`官方 ${item.revYm ?? ''} 月營收創近12個月新高（YoY ${formatSigned(item.revYoyPct, '%', 1)} / MoM ${formatSigned(item.revMomPct, '%', 1)}）`}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-200 border border-sky-400/35"
                            >
                              營收新高{item.revYoyPct != null ? ` ${formatSigned(item.revYoyPct, '%', 0)}` : ''}
                            </span>
                          ) : item.revYoyPct != null && item.revYoyPct >= 30 && strategy !== 'rev_12m_high' ? (
                            <span
                              title={`官方 ${item.revYm ?? ''} 月營收年增 ${formatSigned(item.revYoyPct, '%', 1)}`}
                              className="hidden md:inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/25"
                            >
                              營收{formatSigned(item.revYoyPct, '%', 0)}
                            </span>
                          ) : item.revYoyPct != null && item.revYoyPct <= -20 ? (
                            <span
                              title={`官方 ${item.revYm ?? ''} 月營收年減 ${formatSigned(item.revYoyPct, '%', 1)}`}
                              className="hidden md:inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/25"
                            >
                              營收{formatSigned(item.revYoyPct, '%', 0)}
                            </span>
                          ) : null}
                          {item.isTrustFirstBuy && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/35">
                              投信首買
                            </span>
                          )}
                          {item.volumeRatio >= 2.0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              {item.volumeRatio.toFixed(1)}x爆量
                            </span>
                          )}
                          {item.foreignToday > 0 && item.trustToday > 0 && (
                            <span className="hidden md:inline-block text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                              土洋合買
                            </span>
                          )}
                        </div>
                      </td>

                      <td className={`py-2 px-2 text-right font-bold ${priceColor}`}>
                        {formatPrice(item.price)}
                      </td>

                      <td className="py-2 px-2 text-right">
                        <span
                          className={`inline-block min-w-[60px] text-center text-[11px] font-semibold px-1.5 py-0.5 rounded border ${pillClass}`}
                        >
                          {formatSigned(item.changePercent, '%')}
                        </span>
                      </td>

                      {data?.isHistorical && (
                        <td className="py-2 px-2 text-right">
                          <div
                            className={`font-bold ${
                              (item.nextDayReturnPct ?? 0) > 0
                                ? colors.upText
                                : (item.nextDayReturnPct ?? 0) < 0
                                  ? colors.downText
                                  : 'text-slate-400'
                            }`}
                          >
                            {item.nextDayReturnPct !== null && item.nextDayReturnPct !== undefined
                              ? formatSigned(item.nextDayReturnPct, '%')
                              : '--'}
                          </div>
                          {item.after5dReturnPct !== null && item.after5dReturnPct !== undefined && (
                            <div
                              className={`text-[10px] ${
                                item.after5dReturnPct > 0
                                  ? colors.upText
                                  : item.after5dReturnPct < 0
                                    ? colors.downText
                                    : 'text-slate-500'
                              }`}
                            >
                              {item.after5dDays ? `${item.after5dDays}日 ` : '後續 '}
                              {formatSigned(item.after5dReturnPct, '%')}
                            </div>
                          )}
                        </td>
                      )}

                      <td className="py-2 px-2 text-right font-semibold text-sky-300">
                        {item.tradeValue.toLocaleString('en-US', {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })}
                        億
                      </td>

                      <td className="py-2 px-2 text-right">
                        <div className="font-semibold text-amber-300">{item.volumeRatio.toFixed(2)}x</div>
                        <div className="text-[10px] text-slate-400">{formatLots(item.volume)}</div>
                      </td>

                      {/* Dynamic Primary Metric Column */}
                      <td className="py-2 px-2 text-right">
                        {strategy === 'ai_bull' || strategy === 'ai_bear' ? (
                          <InfoTooltip guide={buildAiScoreGuide(item)} as="div" className="inline-block text-right cursor-help">
                            <div
                              className={`font-bold font-mono underline decoration-dotted underline-offset-2 ${
                                (item.aiScore ?? 0) >= 4
                                  ? 'text-rose-300 decoration-rose-400/50'
                                  : (item.aiScore ?? 0) <= -3
                                    ? 'text-emerald-300 decoration-emerald-400/50'
                                    : 'text-amber-300 decoration-amber-400/50'
                              }`}
                            >
                              {(item.aiScore ?? 0) > 0 ? `+${item.aiScore}` : item.aiScore}分 · {item.aiBadge}
                            </div>
                          </InfoTooltip>
                        ) : strategy === 'rev_12m_high' ? (
                          <div>
                            <div className="font-bold font-mono text-rose-300">
                              大戶4週 {formatSigned(item.whale4wDelta, '%', 2)}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {item.revYm ? `${item.revYm.slice(5)}月 ` : ''}
                              YoY {formatSigned(item.revYoyPct, '%', 1)}
                            </div>
                          </div>
                        ) : strategy === 'margin_triple_buy' || strategy === 'margin_flush_oversold' ? (
                          <div>
                            <div className="font-semibold text-amber-300">
                              資 {formatSignedInt(item.marginChg ?? 0)} ({formatSigned(item.marginChgPct ?? 0, '%', 1)})
                            </div>
                            <div className="text-[10px] text-slate-400">
                              KD-K {item.kVal !== null ? item.kVal.toFixed(1) : '--'}
                            </div>
                          </div>
                        ) : strategy === 'margin_inst_buy' ? (
                          <div>
                            <div className="font-semibold text-amber-300">
                              資連減 {item.marginDownStreak ?? 0} 日
                            </div>
                            <div className="text-[10px] text-slate-400">
                              KD-K {item.kVal !== null ? item.kVal.toFixed(1) : '--'}
                            </div>
                          </div>
                        ) : strategy === 'high_margin_surge' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">
                              使用率 {(item.marginUtilPct ?? 0).toFixed(1)}%
                            </div>
                            <div className={`text-[10px] ${(item.return5d ?? 0) > 0 ? colors.upText : 'text-slate-400'}`}>
                              5日 {formatSigned(item.return5d, '%')}
                            </div>
                          </div>
                        ) : strategy === 'div_overbought' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">
                              K {item.kVal !== null ? item.kVal.toFixed(1) : '--'}
                            </div>
                            <div className="text-[10px] text-slate-400">OBV 破10日線</div>
                          </div>
                        ) : (
                          <div>
                            <div className="font-semibold text-emerald-300">連漲 {item.upStreak} 日</div>
                            <div className={`text-[10px] ${(item.return5d ?? 0) > 0 ? colors.upText : 'text-slate-400'}`}>
                              5日 {formatSigned(item.return5d, '%')}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Dynamic Secondary Metric Column + TDCC Whale % */}
                      <td className="py-2 px-2 text-right hidden sm:table-cell">
                        {strategy === 'margin_triple_buy' ? (
                          <div className={`font-semibold ${item.total2d > 0 ? colors.upText : colors.downText}`}>
                            {formatSignedInt(item.total2d)}
                          </div>
                        ) : (
                          <div
                            className={`font-semibold ${
                              inst5d > 0 ? colors.upText : inst5d < 0 ? colors.downText : 'text-slate-400'
                            }`}
                          >
                            {formatSignedInt(inst5d)}
                          </div>
                        )}
                        <div className="text-[10px] text-slate-500">
                          {item.whaleOver400Pct !== null ? `大戶 ${item.whaleOver400Pct.toFixed(1)}%` : ''}
                        </div>
                      </td>

                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (!inWatchlist) onAddToWatchlist(item.symbol)
                          }}
                          disabled={inWatchlist}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                            inWatchlist
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 cursor-default'
                              : 'bg-[#0b0e11] text-slate-200 border-[#2a3142] hover:border-sky-500/60 hover:text-sky-300 cursor-pointer'
                          }`}
                        >
                          {inWatchlist ? (
                            <>
                              <Check className="w-3 h-3" />
                              已自選
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3" />
                              自選
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
