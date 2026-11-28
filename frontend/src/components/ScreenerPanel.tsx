import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Award,
  Banknote,
  Calendar,
  Check,
  Flame,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Trophy,
  Users,
  Zap,
} from 'lucide-react'
import { fetchScreener } from '../api'
import type {
  ColorMode,
  ScreenerInvestor,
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
    key: 'triple_oversold',
    label: '三重超賣反彈',
    winBadge: '5日勝率 61.5%',
    desc: '布林觸下軌 ＋ RSI(14)<35 ＋ KD(K<20) 三重超賣共振，短線 3～5 日快打反彈',
    icon: Target,
    guide: {
      title: '三重超賣反彈（1年期回測 5日勝率 61.5% / 均報 +4.50%）',
      formula: '收盤觸及布林下軌(20,2) ＋ RSI(14) < 35 ＋ KD(9,3,3) K值 < 20（掃描前 200 大主流股）。',
      meaning: '樣本內 61.2% → 樣本外 61.8% 零衰減，代表短線賣壓已達極限、反彈機率高。',
      usage: '屬於 3～5 天短線反彈策略，見反彈獲利就分批收割，不宜長抱。',
    },
  },
  {
    key: 'oversold_inst',
    label: '超跌法人低接',
    winBadge: '5日勝率 63.8%',
    desc: '連跌 ≥ 3 日（5日跌 ≥ 5%）且近 2 日三大法人逆勢買超，抓散戶砍、法人撿的錯殺股',
    icon: TrendingDown,
    guide: {
      title: '超跌法人低接（回測 5日勝率 63.8% / 均報 +2.32%）',
      formula: '連續下跌 ≥ 3 個交易日、近 5 日跌幅 ≤ -5%，且近 2 日三大法人合計逆勢買超 > 0。',
      meaning: '空頭或修正盤中極度抗跌，散戶停損殺低時法人趁機低接吸收籌碼。',
      usage: '適合在震盪或回檔盤中逢低布局 3～5 日反彈波段。',
    },
  },
  {
    key: 'squeeze_breakout',
    label: '壓縮突破主升段',
    winBadge: '10日勝率 60.6%',
    desc: '布林帶寬壓縮(<12%)後帶量(≥1.5x)突破上軌且創 20 日新高，大盤站上 MA20 時最強',
    icon: Trophy,
    guide: {
      title: '壓縮突破主升段（1年期回測 10日勝率 60.6% / 均報 +3.09%）',
      formula: '前一日布林帶寬 < 12%（整理壓縮）＋ 今日帶量(≥1.5x)突破布林上軌 ＋ 創近 20 日新高。',
      meaning: '唯一 10 日勝率比 5 日更高的真波段主升段策略，避開已漲多的假突破。',
      usage: '搭配上方「大盤站上 MA20（多頭）」燈號使用效果最佳，適合抱 5～10 日波段。',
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
    key: 'div_overbought',
    label: '高檔量價背離',
    dropBadge: '5日跌率 70.1%',
    desc: 'KD(K>80) 高檔超買但 OBV 能量潮跌破 10 日均線，主力邊拉邊出貨、5日平均 -3.15%',
    icon: AlertTriangle,
    guide: {
      title: '高檔量價背離（1年期回測 5日跌率 70.1% / 均 -3.15%）',
      formula: 'KD(9,3,3) K值 > 80（高檔超買）＋ OBV 能量潮 < OBV 10日均線（量能背離轉弱）。',
      meaning: '樣本內 63.6% → 樣本外 84.6%，上漲量縮、下跌出量，扣成本做空淨勝率達 64.6%。',
      usage: '手上有持股時可作為獲利了結／減碼警訊，或切忌追高，亦可供反向操作參考。',
    },
  },
  {
    key: 'up3_upper_shadow',
    label: '連漲爆量避雷針',
    dropBadge: '5日跌率 61.8%',
    desc: '連漲 ≥ 3 日後爆量(≥1.8x)留長上影線(>2%)，高檔賣壓湧現、遇大盤修正跌率飆至 69.4%',
    icon: TrendingDown,
    guide: {
      title: '連漲爆量避雷針（1年期回測 5日跌率 61.8% / 均 -1.47%）',
      formula: '連續收漲 ≥ 3 個交易日 ＋ 當日量比 ≥ 1.8x ＋ 上影線長度 > 收盤價 2%。',
      meaning: '樣本內 59.6% → 樣本外 68.2%；若同時處於「大盤修正」跌率高達 69.4%（均 -6.71%）。',
      usage: '典型高檔出貨避雷針訊號，短線容易拉回整理，避免隔日開高追買。',
    },
  },
  {
    key: 'bear_mkt_up3',
    label: '弱勢盤連漲誘多',
    dropBadge: '5日跌率 62.7%',
    desc: '大盤跌破 MA20 修正期間，個股逆勢連漲 ≥ 3 日，補跌與隔日出貨風險高（5日均 -3.60%）',
    icon: AlertTriangle,
    guide: {
      title: '弱勢盤連漲誘多（1年期回測 5日跌率 62.7% / 均 -3.60%）',
      formula: '加權指數收盤 < MA20（大盤修正）＋ 個股連續上漲 ≥ 3 個交易日。',
      meaning: '樣本內 55.0% → 樣本外 74.7%，弱勢盤中逆勢連漲股常成為資金最後提款機。',
      usage: '僅在大盤跌破月線時觸發；多頭盤為 0 檔屬正常現象，提醒弱勢盤勿追連漲股。',
    },
  },
]

const BEARISH_STRATEGY_SET = new Set<ScreenerStrategy>(['div_overbought', 'up3_upper_shadow', 'bear_mkt_up3'])

const STRATEGY_TABS: {
  key: ScreenerStrategy
  label: string
  desc: string
  icon: typeof TrendingUp
  guide: TooltipGuide
}[] = [
  {
    key: 'turnover',
    label: '成交值排行',
    desc: '依當日成交金額（億元）由高到低排序，掌握市場主流資金流向',
    icon: Banknote,
    guide: {
      title: '成交值排行（億元）',
      formula: '證交所官方每日個股總成交金額（換算為億元）由高到低排序。',
      meaning: '成交值越高代表大資金與法人越聚焦，是最直接的市場主戰場指標。',
      usage: '每天盤後掃一眼前 20 名，搭配「漲跌幅」與「近5日法人」確認資金正在加碼還是撤出。',
    },
  },
  {
    key: 'institutional',
    label: '法人連買',
    desc: '近 6 個交易日內連續買超，依連買天數與累計買超張數排序',
    icon: TrendingUp,
    guide: {
      title: '法人連續買超',
      formula: '從最新交易日往前計算外資 / 投信 / 三大法人連續買超 (>0) 天數，並累計近 5 日買超張數。',
      meaning: '法人通常分批建倉，連買 3～6 天代表波段籌碼持續進駐。',
      usage: '可切到「投信」找中小型作帳／認養股，並參考「買超占量%」確認法人鎖碼力道。',
    },
  },
  {
    key: 'trust_first',
    label: '投信首買',
    desc: '前 4 日投信未買或賣超，今日突然轉為買超點火（≥200張或≥2千萬）',
    icon: Rocket,
    guide: {
      title: '投信首買（由賣轉買點火）',
      formula: '昨日投信 ≤ 0 且前 4 日累計 ≤ 0，今日投信轉買超（≥ 200 張或買超金額 ≥ 2,000 萬）。',
      meaning: '相較已連買多日的高位股，投信第一天進場往往是研究員剛訪查完、開始建倉的起漲訊號。',
      usage: '優先挑「投信買超金額大、占日量%高、且剛收紅站上均線」的標的。',
    },
  },
  {
    key: 'volume',
    label: '突發爆量',
    desc: '當日成交量相較前 5 日均量明顯放大（量比放大），依量比排序',
    icon: Flame,
    guide: {
      title: '突發爆量（盤後）',
      formula: '量比 = 最新交易日成交張數 ÷ 前 5 個交易日平均成交張數。',
      meaning: '量比 ≥ 2.0x 代表今天成交量是過去一週平均的 2 倍以上，籌碼出現重大換手。',
      usage: '可開啟「只看收紅」濾掉爆量長黑出貨，專注找帶量上漲的突破股。',
    },
  },
  {
    key: 'co_buy',
    label: '土洋合買',
    desc: '外資與投信當日同步買超，依土洋合計買超張數排序',
    icon: Users,
    guide: {
      title: '土洋合買（外資＋投信同買）',
      formula: '篩選當日「外資買超 > 0」且「投信買超 > 0」的個股，依兩者合計買超張數排序。',
      meaning: '外資與本土投信看多方向一致，籌碼共識度高、較不容易出現你買我丟的對作。',
      usage: '特別適合挑選具波段延續性的強勢股，可再點進個股看 K 線位置與大戶持股。',
    },
  },
  {
    key: 'resonance',
    label: '爆量＋法人齊買',
    desc: '量能顯著放大且三大法人同步買超之量價籌碼共振股',
    icon: Zap,
    guide: {
      title: '爆量＋法人齊買（量價籌碼共振）',
      formula: '同時符合「量比放大（預設 ≥ 1.8x）」且「當日三大法人合計買超 > 0」。',
      meaning: '過濾掉純散戶當沖爆量，鎖定「有量且是法人真金白銀買進」的焦點強勢股。',
      usage: '適合做為每日盤後最精簡的重點觀察名單，點進 K 線與籌碼頁確認趨勢即可。',
    },
  },
  {
    key: 'rs_leader',
    label: '強於大盤 RS',
    desc: '近 5 個交易日漲幅大幅領先加權指數（超額報酬 ≥ +3%）',
    icon: Award,
    guide: {
      title: '相對強度 RS（強於大盤）',
      formula: 'RS = 個股近 5 日漲跌幅 − 加權指數同期近 5 日漲跌幅（篩選 RS ≥ +3%）。',
      meaning: '大盤盤整或回檔時仍逆勢創高、或大盤漲時噴更兇的領頭羊，台股動能回測長期有效。',
      usage: '搭配「近5日法人買超 > 0」與「大戶持股%高」，最容易抓到強者恆強的主流波段股。',
    },
  },
  {
    key: 'value_div',
    label: '低估值高息',
    desc: '本益比 PE ≤ 15、殖利率 ≥ 4% 且近 5 日法人買超之防禦價值股',
    icon: ShieldCheck,
    guide: {
      title: '低估值高息＋法人買',
      formula: '證交所官方 BWIBBU_ALL：0 < 本益比 PE ≤ 15、殖利率 ≥ 4%，且近 5 日三大法人買超 > 0。',
      meaning: '兼具低評價、高配息保護與法人進場啟動訊號，避開只便宜但沒人買的價值陷阱。',
      usage: '適合震盪盤布局穩健波段或存股加碼點，點進籌碼頁可再確認集保大戶是否集中。',
    },
  },
]

export function ScreenerPanel({
  colorMode,
  existingSymbols,
  onSelectSymbol,
  onAddToWatchlist,
}: ScreenerPanelProps) {
  const colors = getTrendColors(colorMode)
  const existingSet = useMemo(() => new Set(existingSymbols.map((s) => s.toUpperCase())), [existingSymbols])

  const [strategy, setStrategy] = useState<ScreenerStrategy>('turnover')
  const [investor, setInvestor] = useState<ScreenerInvestor>('total')
  const [minStreak, setMinStreak] = useState<number>(3)
  const [minVolRatio, setMinVolRatio] = useState<number>(2.0)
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
          investor,
          minStreak,
          minVolRatio,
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
    [strategy, investor, minStreak, minVolRatio, minVolume, excludeEtf, onlyUp, asOfDate]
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

  const getStreak = useCallback(
    (item: ScreenerItem) => {
      if (investor === 'foreign') return item.foreignStreak
      if (investor === 'trust') return item.trustStreak
      return item.totalStreak
    },
    [investor]
  )

  const getInst5d = useCallback(
    (item: ScreenerItem) => {
      if (investor === 'foreign') return item.foreign5d
      if (investor === 'trust') return item.trust5d
      return item.total5d
    },
    [investor]
  )

  const getPrimarySortVal = useCallback(
    (item: ScreenerItem) => {
      if (strategy === 'triple_oversold') return -(item.rsi14 ?? 999)
      if (strategy === 'oversold_inst') return item.downStreak * 100 - (item.return5d ?? 0)
      if (strategy === 'squeeze_breakout') return -(item.bbWidth ?? 999)
      if (strategy === 'div_overbought') return item.kVal ?? -Infinity
      if (strategy === 'up3_upper_shadow') return item.upperShadowPct ?? -Infinity
      if (strategy === 'bear_mkt_up3') return item.upStreak * 100 + (item.return5d ?? 0)
      if (strategy === 'value_div') return item.dividendYield ?? -Infinity
      if (strategy === 'rs_leader') return item.rs5d ?? -Infinity
      if (strategy === 'trust_first') return item.trustTodayValueWan
      if (strategy === 'co_buy') return item.foreignToday + item.trustToday
      return getStreak(item) * 1000 + item.instBuyPct
    },
    [strategy, getStreak]
  )

  const getSecondarySortVal = useCallback(
    (item: ScreenerItem) => {
      if (strategy === 'oversold_inst') return item.total2d
      if (strategy === 'co_buy') return item.foreignToday + item.trustToday
      if (strategy === 'trust_first') return item.trustBuyPct
      if (strategy === 'value_div') return item.total5d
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

  const allTabs = [...QUANT_COMBO_TABS, ...BEARISH_COMBO_TABS, ...STRATEGY_TABS]
  const activeMeta = allTabs.find((t) => t.key === strategy) ?? STRATEGY_TABS[0]
  const isBearishStrategy = BEARISH_STRATEGY_SET.has(strategy)
  const investorLabel = investor === 'foreign' ? '外資' : investor === 'trust' ? '投信' : '三大法人'

  const primaryColMeta: { label: string; guide: TooltipGuide } =
    strategy === 'triple_oversold'
      ? {
          label: 'RSI14 / KD-K',
          guide: {
            title: 'RSI(14) 與 KD(9,3,3) K值',
            text: '數值越低代表超賣越嚴重，同時觸及布林下軌時短線 5 日反彈勝率達 61.5%。',
          },
        }
      : strategy === 'oversold_inst'
        ? {
            label: '連跌 / 5日跌幅',
            guide: {
              title: '連跌天數與近 5 日跌幅',
              text: '顯示連續下跌天數與 5 日累計跌幅，搭配右側近 2 日法人逆勢買超確認低接力道。',
            },
          }
        : strategy === 'squeeze_breakout'
          ? {
              label: '布林帶寬 / 突破',
              guide: {
                title: '布林通道帶寬 %',
                text: '帶寬 < 12% 代表盤整壓縮完成，帶量突破上軌並創 20 日新高具 10 日波段動能。',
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
            : strategy === 'up3_upper_shadow'
              ? {
                  label: '連漲 / 上影%',
                  guide: {
                    title: '連漲天數與上影線長度 %',
                    text: '連漲 3 日以上且爆量留長上影線（>2%），高檔獲利了結賣壓沉重。',
                  },
                }
              : strategy === 'bear_mkt_up3'
                ? {
                    label: '連漲 / 5日漲幅',
                    guide: {
                      title: '弱勢盤逆勢連漲天數與 5 日漲幅',
                      text: '大盤處於月線下方修正，個股逆勢連漲 ≥ 3 日，短線補跌風險高。',
                    },
                  }
                : strategy === 'value_div'
      ? {
          label: '殖利率 / PE',
          guide: {
            title: '殖利率 % / 本益比 PE',
            text: '來自證交所 BWIBBU_ALL 官方每日估值資料，上方為現金殖利率，下方為本益比 PE。',
          },
        }
      : strategy === 'rs_leader'
        ? {
            label: 'RS 勝大盤',
            guide: {
              title: '近 5 日相對強度 RS',
              formula: '個股近 5 日漲跌幅 − 加權指數近 5 日漲跌幅。',
              meaning: '正值越大代表越領先大盤、多方動能越強。',
            },
          }
        : strategy === 'trust_first'
          ? {
              label: '今日投信(張/萬)',
              guide: {
                title: '今日投信買超張數與估算金額',
                text: '上方為今日投信買超張數，下方為換算之買超金額（萬元）。',
              },
            }
          : strategy === 'co_buy'
            ? {
                label: '今日外資 / 投信',
                guide: {
                  title: '今日外資與投信買超（張）',
                  text: '列出當日外資與投信個別買超張數，確認雙主力買進力道。',
                },
              }
            : {
                label: '連買 / 占量%',
                guide: {
                  title: '法人連買天數 / 今日買超占成交量 %',
                  formula: '占量% = 今日三大法人買賣超張數 ÷ 今日總成交張數。',
                  meaning: '占量% ≥ 10% 代表法人鎖碼吸收力道顯著。',
                },
              }

  const secondaryColMeta: { label: string; guide: TooltipGuide } =
    strategy === 'oversold_inst'
      ? {
          label: '近2日法人 / 大戶%',
          guide: {
            title: '近 2 日三大法人逆勢買超(張) / 集保大戶%',
            text: '上方為股價連跌時法人近 2 日逆勢買超張數；下方為集保 ≥400 張大戶持股比例。',
          },
        }
      : strategy === 'co_buy'
      ? {
          label: '今日土洋 / 大戶%',
          guide: {
            title: '今日土洋合計(張) / 集保大戶%',
            text: '上方為外資＋投信今日合計買超張數；下方為最新一週集保 ≥400 張大戶持股比例。',
          },
        }
      : strategy === 'trust_first'
        ? {
            label: '投信占量% / 大戶%',
            guide: {
              title: '投信買超占量% / 集保大戶%',
              text: '上方為今日投信買超占成交量比例；下方為最新一週集保 ≥400 張大戶持股比例。',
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
                上市全市場盤後掃描（TWSE 三大法人＋價量＋估值＋集保大戶）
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

            {/* Right: Market Status Readouts */}
            <div className="flex items-center gap-2 flex-wrap">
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
            </div>
          </div>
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

        {/* 8 Classic Strategy Tabs (2x4 grid) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {STRATEGY_TABS.map((tab) => {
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
                      ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
                      : 'bg-[#0f131c] border-[#232936] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold truncate">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-sky-400' : 'text-slate-400'}`} />
                      <span className="truncate">{tab.label}</span>
                    </span>
                    {count !== undefined && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                          active ? 'bg-sky-500/25 text-sky-200' : 'bg-[#1a2030] text-slate-400'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </div>
                </button>
              </InfoTooltip>
            )
          })}
        </div>

        {/* Sub-filters Bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1e2433] text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {strategy === 'institutional' && (
              <>
                <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
                  {(
                    [
                      { key: 'total', label: '三大法人' },
                      { key: 'foreign', label: '外資' },
                      { key: 'trust', label: '投信' },
                    ] as const
                  ).map((inv) => (
                    <button
                      key={inv.key}
                      type="button"
                      onClick={() => setInvestor(inv.key)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        investor === inv.key
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {inv.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
                  {[2, 3, 5].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setMinStreak(days)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        minStreak === days
                          ? 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      連買≥{days}日
                    </button>
                  ))}
                </div>
              </>
            )}

            {(strategy === 'volume' || strategy === 'resonance') && (
              <div className="flex items-center gap-0.5 bg-[#0b0e11] p-0.5 rounded border border-[#232936]">
                {[1.5, 2.0, 3.0].map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setMinVolRatio(ratio)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                      minVolRatio === ratio
                        ? 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    量比≥{ratio.toFixed(1)}x
                  </button>
                ))}
              </div>
            )}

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
                  const streak = getStreak(item)
                  const inst5d = getInst5d(item)
                  const coBuyToday = item.foreignToday + item.trustToday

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
                        {strategy === 'triple_oversold' ? (
                          <div>
                            <div className="font-semibold text-amber-300">
                              RSI {item.rsi14 !== null ? item.rsi14.toFixed(1) : '--'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              K {item.kVal !== null ? item.kVal.toFixed(1) : '--'}
                            </div>
                          </div>
                        ) : strategy === 'oversold_inst' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">連跌 {item.downStreak} 日</div>
                            <div className={`text-[10px] ${colors.downText}`}>
                              5日 {formatSigned(item.return5d, '%')}
                            </div>
                          </div>
                        ) : strategy === 'squeeze_breakout' ? (
                          <div>
                            <div className="font-semibold text-amber-300">
                              帶寬 {item.bbWidth !== null ? `${item.bbWidth.toFixed(1)}%` : '--'}
                            </div>
                            <div className="text-[10px] text-sky-300">創20日新高</div>
                          </div>
                        ) : strategy === 'div_overbought' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">
                              K {item.kVal !== null ? item.kVal.toFixed(1) : '--'}
                            </div>
                            <div className="text-[10px] text-slate-400">OBV 破10日線</div>
                          </div>
                        ) : strategy === 'up3_upper_shadow' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">連漲 {item.upStreak} 日</div>
                            <div className="text-[10px] text-amber-300">
                              上影 {item.upperShadowPct !== null ? `${item.upperShadowPct.toFixed(1)}%` : '--'}
                            </div>
                          </div>
                        ) : strategy === 'bear_mkt_up3' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">連漲 {item.upStreak} 日</div>
                            <div className={`text-[10px] ${(item.return5d ?? 0) > 0 ? colors.upText : 'text-slate-400'}`}>
                              5日 {formatSigned(item.return5d, '%')}
                            </div>
                          </div>
                        ) : strategy === 'value_div' ? (
                          <div>
                            <div className="font-semibold text-emerald-300">
                              {item.dividendYield !== null ? `${item.dividendYield.toFixed(2)}%` : '--'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              PE {item.pe !== null ? item.pe.toFixed(1) : '--'}
                            </div>
                          </div>
                        ) : strategy === 'rs_leader' ? (
                          <div>
                            <div className={`font-semibold ${(item.rs5d ?? 0) > 0 ? colors.upText : colors.downText}`}>
                              {formatSigned(item.rs5d, '%')}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              5日 {formatSigned(item.return5d, '%')}
                            </div>
                          </div>
                        ) : strategy === 'trust_first' ? (
                          <div>
                            <div className={`font-semibold ${colors.upText}`}>
                              {formatSignedInt(item.trustToday)}張
                            </div>
                            <div className="text-[10px] text-slate-400">
                              約 {item.trustTodayValueWan.toLocaleString('en-US')}萬
                            </div>
                          </div>
                        ) : strategy === 'co_buy' ? (
                          <div className="text-[11px] space-y-0.5">
                            <div className={colors.upText}>外 {formatSignedInt(item.foreignToday)}</div>
                            <div className={colors.upText}>投 {formatSignedInt(item.trustToday)}</div>
                          </div>
                        ) : (
                          <div>
                            {streak > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                                連買 {streak} 日
                              </span>
                            ) : (
                              <span className="text-slate-500 text-[11px]">--</span>
                            )}
                            <div
                              className={`text-[10px] mt-0.5 ${
                                item.instBuyPct >= 10
                                  ? 'text-amber-300 font-semibold'
                                  : item.instBuyPct > 0
                                    ? 'text-slate-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              占量 {formatSigned(item.instBuyPct, '%', 1)}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Dynamic Secondary Metric Column + TDCC Whale % */}
                      <td className="py-2 px-2 text-right hidden sm:table-cell">
                        {strategy === 'oversold_inst' ? (
                          <div className={`font-semibold ${item.total2d > 0 ? colors.upText : colors.downText}`}>
                            {formatSignedInt(item.total2d)}
                          </div>
                        ) : strategy === 'co_buy' ? (
                          <div className={`font-semibold ${coBuyToday > 0 ? colors.upText : colors.downText}`}>
                            {formatSignedInt(coBuyToday)}
                          </div>
                        ) : strategy === 'trust_first' ? (
                          <div className="font-semibold text-amber-300">
                            {item.trustBuyPct.toFixed(1)}%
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
