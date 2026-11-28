import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Award,
  Banknote,
  Check,
  Flame,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  TrendingUp,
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
  | 'tradeValue'
  | 'volumeRatio'
  | 'primaryMetric'
  | 'secondaryMetric'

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

  const [sortField, setSortField] = useState<SortField>('default')
  const [sortAsc, setSortAsc] = useState<boolean>(false)

  const [data, setData] = useState<ScreenerResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const loadData = useCallback(
    async (forceRefresh = false) => {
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
          refresh: forceRefresh,
        })
        setData(res)
      } catch (e) {
        setError(e instanceof Error ? e.message : '盤後選股載入失敗')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [strategy, investor, minStreak, minVolRatio, minVolume, excludeEtf, onlyUp]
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

  const activeMeta = STRATEGY_TABS.find((t) => t.key === strategy)!
  const investorLabel = investor === 'foreign' ? '外資' : investor === 'trust' ? '投信' : '三大法人'

  const primaryColMeta: { label: string; guide: TooltipGuide } =
    strategy === 'value_div'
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
    strategy === 'co_buy'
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white leading-tight">盤後選股</h1>
              <p className="text-[11px] text-slate-400">
                上市全市場盤後掃描（TWSE 三大法人＋價量＋估值＋集保大戶）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
            {data && (
              <span className="px-2 py-1 rounded bg-[#0b0e11] border border-[#232936] font-mono">
                基準日 {data.asOfDate} · {data.totalScanned.toLocaleString('en-US')} 檔
                {data.marketReturn5d !== null &&
                  ` · 5日大盤 ${formatSigned(data.marketReturn5d, '%')}`}
              </span>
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
        </div>

        {/* 8 Strategy Tabs (2x4 grid) */}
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

      {/* Results Table Card */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] overflow-hidden">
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
                      className="hover:text-slate-200 cursor-pointer"
                    >
                      收盤價
                      <SortIcon col="price" />
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('changePercent')}
                      className="hover:text-slate-200 cursor-pointer"
                    >
                      漲跌幅
                      <SortIcon col="changePercent" />
                    </button>
                  </th>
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
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        成交值(億)
                        <SortIcon col="tradeValue" />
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
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        量比 / 量(張)
                        <SortIcon col="volumeRatio" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <InfoTooltip guide={primaryColMeta.guide}>
                      <button
                        type="button"
                        onClick={() => handleSort('primaryMetric')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        {primaryColMeta.label}
                        <SortIcon col="primaryMetric" />
                      </button>
                    </InfoTooltip>
                  </th>
                  <th className="py-2 px-2 text-right hidden sm:table-cell">
                    <InfoTooltip guide={secondaryColMeta.guide}>
                      <button
                        type="button"
                        onClick={() => handleSort('secondaryMetric')}
                        className="hover:text-slate-200 cursor-pointer underline decoration-dotted decoration-slate-600 underline-offset-4"
                      >
                        {secondaryColMeta.label}
                        <SortIcon col="secondaryMetric" />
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
                        {strategy === 'value_div' ? (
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
                        {strategy === 'co_buy' ? (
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
