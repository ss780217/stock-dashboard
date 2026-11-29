import { Loader2, Users, Landmark, Scale } from 'lucide-react'
import type { ColorMode, StockChips } from '../types'
import { formatSignedInt, getTrendColors } from '../utils/format'
import { InfoTooltip } from './InfoTooltip'

interface ChipsPanelProps {
  chips: StockChips | null
  loading: boolean
  error: string | null
  colorMode: ColorMode
}

export function ChipsPanel({ chips, loading, error, colorMode }: ChipsPanelProps) {
  const colors = getTrendColors(colorMode)

  const valClass = (v: number) =>
    v > 0 ? colors.upText : v < 0 ? colors.downText : 'text-slate-400'

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
        載入三大法人、融資融券與集保大戶籌碼中...
      </div>
    )
  }

  if (error) {
    return <div className="py-12 text-center text-xs text-red-400">{error}</div>
  }

  if (!chips || !chips.supported) {
    return (
      <div className="py-12 text-center text-xs text-slate-400">
        {chips?.message || '此標的無個股籌碼資料'}
      </div>
    )
  }

  const inst = chips.institutional
  const instRecent5 = inst.slice(-5)
  const sum5 = {
    foreign: instRecent5.reduce((s, r) => s + r.foreign, 0),
    trust: instRecent5.reduce((s, r) => s + r.trust, 0),
    dealer: instRecent5.reduce((s, r) => s + r.dealer, 0),
    total: instRecent5.reduce((s, r) => s + r.total, 0),
  }
  const maxInstAbs = Math.max(1, ...inst.map((r) => Math.abs(r.total)))

  const margin = chips.margin
  const latestMargin = margin[margin.length - 1]
  const whale = chips.whale

  // AI Diagnosis for Institutional, Margin/Short, and TDCC Whale
  const instVerdict = (() => {
    if (inst.length === 0) return null
    const f = sum5.foreign
    const t = sum5.trust
    const tot = sum5.total
    if (f > 0 && t > 0) {
      return `外資與投信近 5 日同步買超（土洋合買，合計 ${formatSignedInt(tot)} 張），籌碼共識度高、有利波段推升。`
    }
    if (f < 0 && t < 0) {
      return `外資與投信近 5 日同步賣超（合計 ${formatSignedInt(tot)} 張），雙主力站在賣方，短線反彈易遇調節壓力。`
    }
    if (f < 0 && t > 0) {
      return `呈現「外資賣、投信買」土洋對作（投信 5 日 ${formatSignedInt(t)} 張），內資低接撐盤，留意投信是否持續認養。`
    }
    if (f > 0 && t < 0) {
      return `呈現「外資買、投信賣」土洋對作（外資 5 日 ${formatSignedInt(f)} 張），外資回補力道將主導短線方向。`
    }
    return `三大法人近 5 日合計 ${formatSignedInt(tot)} 張，籌碼動向偏中性觀望。`
  })()

  const marginVerdict = (() => {
    if (!latestMargin) return null
    const recent3 = margin.slice(-3)
    const down3 = recent3.length === 3 && recent3.every((r) => r.marginChange < 0)
    const up3 = recent3.length === 3 && recent3.every((r) => r.marginChange > 0)
    const parts: string[] = []
    if (down3) parts.push('融資已連 3 日減少，散戶浮額持續洗淨、籌碼趨於乾淨')
    else if (up3) parts.push('融資連 3 日增加，散戶槓桿積極進場，須留意籌碼轉趨凌亂')
    else if (latestMargin.marginChange < -200) parts.push(`最新一日融資明顯減少 ${formatSignedInt(latestMargin.marginChange)} 張，浮額獲得清洗`)
    else if (latestMargin.marginChange > 200) parts.push(`最新一日融資增加 ${formatSignedInt(latestMargin.marginChange)} 張，短線散戶追價意願升溫`)
    else parts.push('融資餘額變化溫和，無明顯斷頭或暴衝現象')

    if (latestMargin.shortRatio >= 20) {
      parts.push(`券資比達 ${latestMargin.shortRatio.toFixed(1)}%（偏高，留意軋空或空單回補波動）`)
    }
    return `${parts.join('；')}。`
  })()

  const whaleVerdict = (() => {
    if (!whale) return null
    if (whale.over400Pct >= 70) {
      return `≥400 張大戶持股高達 ${whale.over400Pct.toFixed(1)}%（超大戶 ${whale.over1000Pct.toFixed(1)}%），籌碼高度集中在大股東與法人手中，流通浮額少。`
    }
    if (whale.over400Pct >= 50) {
      return `≥400 張大戶持股 ${whale.over400Pct.toFixed(1)}%，籌碼集中度屬中上水準，結構相對穩健。`
    }
    return `≥400 張大戶持股僅 ${whale.over400Pct.toFixed(1)}%，籌碼偏分散、散戶持股比重高，拉抬需較大成交量能。`
  })()

  return (
    <div className="space-y-4">
      {/* 1. 三大法人買賣超 */}
      <section className="rounded-lg border border-[#232936] bg-[#0f131c] p-3">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Landmark className="w-3.5 h-3.5 text-sky-400" />
            三大法人買賣超（近 5 日累計 / 每日明細）
          </div>
          <span className="text-[10px] text-slate-500">單位：張</span>
        </div>

        {instVerdict && (
          <div className="mb-2.5 rounded-md bg-sky-500/8 border border-sky-500/25 px-2.5 py-1.5 text-[11px] text-slate-200 leading-snug">
            <span className="text-sky-300 font-semibold mr-1">✦ AI 判讀：</span>
            {instVerdict}
          </div>
        )}

        {/* 5-Day Summary KPIs */}
        <div className="grid grid-cols-4 gap-2 mb-3 text-center">
          {(() => {
            const calcStreak = (field: 'foreign' | 'trust' | 'dealer' | 'total') => {
              let buy = 0
              let sell = 0
              for (let i = inst.length - 1; i >= 0; i--) {
                const v = inst[i][field]
                if (v > 0 && sell === 0) buy++
                else if (v < 0 && buy === 0) sell++
                else break
              }
              return buy > 0 ? `連買 ${buy} 日` : sell > 0 ? `連賣 ${sell} 日` : '昨日平盤'
            }

            const kpis = [
              {
                label: '外資 5日',
                val: sum5.foreign,
                guide: {
                  title: '外資近 5 日買賣超',
                  verdict:
                    sum5.foreign > 0
                      ? `近 5 日累計買超 ${formatSignedInt(sum5.foreign)} 張（${calcStreak('foreign')}），國際資金偏向回補，對權值與波段支撐有利。`
                      : sum5.foreign < 0
                        ? `近 5 日累計賣超 ${formatSignedInt(sum5.foreign)} 張（${calcStreak('foreign')}），外資持續調節提款，短線上方賣壓偏重。`
                        : '近 5 日外資進出持平，暫無明顯方向性動作。',
                  meaning: '外資主導台股大型權值股與波段趨勢，連買或連賣常具延續性。',
                },
              },
              {
                label: '投信 5日',
                val: sum5.trust,
                guide: {
                  title: '投信近 5 日買賣超',
                  verdict:
                    sum5.trust > 0
                      ? `近 5 日累計買超 ${formatSignedInt(sum5.trust)} 張（${calcStreak('trust')}），本土法人逢低認養／作帳積極，具籌碼鎖碼效果。`
                      : sum5.trust < 0
                        ? `近 5 日累計賣超 ${formatSignedInt(sum5.trust)} 張（${calcStreak('trust')}），內資投信偏向結帳獲利了結，留意季底或短線調節。`
                        : '近 5 日投信無明顯進出動作。',
                  meaning: '投信重視基本面與中小型成長股，連續買超常是波段起漲的重要訊號。',
                },
              },
              {
                label: '自營 5日',
                val: sum5.dealer,
                guide: {
                  title: '自營商近 5 日買賣超',
                  verdict:
                    sum5.dealer > 0
                      ? `近 5 日累計買超 ${formatSignedInt(sum5.dealer)} 張（${calcStreak('dealer')}），短線交易與權證避險買盤偏向做多。`
                      : sum5.dealer < 0
                        ? `近 5 日累計賣超 ${formatSignedInt(sum5.dealer)} 張（${calcStreak('dealer')}），自營商短線獲利調節或避險賣出。`
                        : '近 5 日自營商進出平緩。',
                  meaning: '自營商操作週期極短（含權證避險），適合輔助判斷短線氣氛，不宜單獨作為波段依據。',
                },
              },
              {
                label: '合計 5日',
                val: sum5.total,
                guide: {
                  title: '三大法人近 5 日合計',
                  verdict:
                    instVerdict ||
                    `近 5 日三大法人合計 ${formatSignedInt(sum5.total)} 張（${calcStreak('total')}）。`,
                  meaning: '外資＋投信＋自營商總和，反映整體機構法人真金白銀的多空態度。',
                },
              },
            ]

            return kpis.map((k) => (
              <InfoTooltip key={k.label} guide={k.guide} as="div">
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    {k.label}
                  </div>
                  <div className={`text-xs font-bold tabular-nums mt-0.5 ${valClass(k.val)}`}>
                    {formatSignedInt(k.val)}
                  </div>
                </div>
              </InfoTooltip>
            ))
          })()}
        </div>

        {/* Mini Bar Chart for 20-day Institutional Total */}
        {inst.length > 0 && (
          <div className="mb-3 px-1">
            <div className="flex items-end gap-1 h-16 border-b border-[#232936] pb-1">
              {inst.map((r) => {
                const hPct = Math.max(8, Math.round((Math.abs(r.total) / maxInstAbs) * 100))
                const bg = r.total >= 0 ? colors.upHex : colors.downHex
                return (
                  <div
                    key={r.date}
                    title={`${r.date}\n外資: ${formatSignedInt(r.foreign)}\n投信: ${formatSignedInt(r.trust)}\n自營: ${formatSignedInt(r.dealer)}\n合計: ${formatSignedInt(r.total)}`}
                    className="flex-1 flex flex-col justify-end h-full group"
                  >
                    <div
                      style={{ height: `${hPct}%`, backgroundColor: bg }}
                      className="w-full rounded-t-[2px] opacity-80 group-hover:opacity-100 transition-opacity"
                    />
                  </div>
                )
              })}
            </div>
            <div className="flex justify-between text-[10px] text-slate-500 mt-1 font-mono">
              <span>{inst[0]?.date.slice(5)}</span>
              <span>三大法人近 {inst.length} 日合計買賣超</span>
              <span>{inst[inst.length - 1]?.date.slice(5)}</span>
            </div>
          </div>
        )}

        {/* Institutional Daily Table */}
        <div className="max-h-48 overflow-y-auto">
          <table className="w-full text-[11px] tabular-nums">
            <thead className="sticky top-0 bg-[#0f131c] text-slate-500 border-b border-[#232936]">
              <tr>
                <th className="py-1 text-left font-medium">日期</th>
                <th className="py-1 text-right font-medium">外資</th>
                <th className="py-1 text-right font-medium">投信</th>
                <th className="py-1 text-right font-medium">自營商</th>
                <th className="py-1 text-right font-medium">合計</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a2030]">
              {[...inst].reverse().slice(0, 12).map((r) => (
                <tr key={r.date} className="hover:bg-[#161c29]">
                  <td className="py-1.5 text-slate-400 font-mono">{r.date.slice(5)}</td>
                  <td className={`py-1.5 text-right ${valClass(r.foreign)}`}>{formatSignedInt(r.foreign)}</td>
                  <td className={`py-1.5 text-right ${valClass(r.trust)}`}>{formatSignedInt(r.trust)}</td>
                  <td className={`py-1.5 text-right ${valClass(r.dealer)}`}>{formatSignedInt(r.dealer)}</td>
                  <td className={`py-1.5 text-right font-semibold ${valClass(r.total)}`}>{formatSignedInt(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. 融資融券 */}
      <section className="rounded-lg border border-[#232936] bg-[#0f131c] p-3">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Scale className="w-3.5 h-3.5 text-amber-400" />
            融資融券與券資比
          </div>
          <span className="text-[10px] text-slate-500">單位：張</span>
        </div>

        {latestMargin ? (
          <>
            {marginVerdict && (
              <div className="mb-2.5 rounded-md bg-sky-500/8 border border-sky-500/25 px-2.5 py-1.5 text-[11px] text-slate-200 leading-snug">
                <span className="text-sky-300 font-semibold mr-1">✦ AI 判讀：</span>
                {marginVerdict}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 mb-3 text-center">
              <InfoTooltip
                as="div"
                guide={{
                  title: '融資餘額（散戶槓桿籌碼）',
                  verdict:
                    latestMargin.marginChange <= -200
                      ? `單日融資大減 ${formatSignedInt(latestMargin.marginChange)} 張，散戶停損退場、浮額明顯洗淨；若同時處 KD 超賣區，v1.0 回測 5 日反彈勝率達 66.5%～73.3%。`
                      : latestMargin.marginChange >= 200
                        ? `單日融資增加 ${formatSignedInt(latestMargin.marginChange)} 張，散戶槓桿進場追價；若股價滯漲須提防籌碼凌亂。`
                        : `最新融資增減 ${formatSignedInt(latestMargin.marginChange)} 張，餘額變化平穩。`,
                  meaning: '融資代表散戶借錢買股。通常「資減」代表籌碼沉澱變乾淨、「資增」代表散戶擁擠。',
                }}
              >
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    融資餘額
                  </div>
                  <div className="text-xs font-bold text-slate-100 tabular-nums mt-0.5">
                    {latestMargin.marginBalance.toLocaleString('en-US')}
                  </div>
                  <div className={`text-[10px] tabular-nums ${valClass(latestMargin.marginChange)}`}>
                    {formatSignedInt(latestMargin.marginChange)}
                  </div>
                </div>
              </InfoTooltip>

              <InfoTooltip
                as="div"
                guide={{
                  title: '融券餘額（市場放空籌碼）',
                  verdict:
                    latestMargin.shortChange >= 50
                      ? `單日融券增加 ${formatSignedInt(latestMargin.shortChange)} 張，空單進場佈局；若股價不跌反漲，容易成為潛在軋空燃料。`
                      : latestMargin.shortChange <= -50
                        ? `單日融券減少 ${formatSignedInt(latestMargin.shortChange)} 張，空單偏向回補了結，短線空方壓力減輕。`
                        : `融券餘額 ${latestMargin.shortBalance.toLocaleString('en-US')} 張（${formatSignedInt(latestMargin.shortChange)}），空單變化不大。`,
                  meaning: '融券代表市場借券放空張數，需對照股價走勢判斷是「看空壓盤」還是「誘空軋空」。',
                }}
              >
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    融券餘額
                  </div>
                  <div className="text-xs font-bold text-slate-100 tabular-nums mt-0.5">
                    {latestMargin.shortBalance.toLocaleString('en-US')}
                  </div>
                  <div className={`text-[10px] tabular-nums ${valClass(latestMargin.shortChange)}`}>
                    {formatSignedInt(latestMargin.shortChange)}
                  </div>
                </div>
              </InfoTooltip>

              <InfoTooltip
                as="div"
                guide={{
                  title: '券資比（融券 ÷ 融資）',
                  verdict:
                    latestMargin.shortRatio >= 20
                      ? `券資比高達 ${latestMargin.shortRatio.toFixed(2)}%（≥20% 警戒區），空單相對融資比例高，股價波動容易加劇（強勢易軋空、弱勢易續殺）。`
                      : latestMargin.shortRatio >= 10
                        ? `券資比 ${latestMargin.shortRatio.toFixed(2)}%，具一定空單水位，可觀察是否持續攀升。`
                        : `券資比僅 ${latestMargin.shortRatio.toFixed(2)}%，空單比重極低，目前無明顯軋空結構。`,
                  formula: '融券餘額 ÷ 融資餘額 × 100%。',
                  meaning: '一般 > 20% 視為高券資比，除權息或強制回補日前常引發軋空波動。',
                }}
              >
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    券資比
                  </div>
                  <div className="text-xs font-bold text-amber-300 tabular-nums mt-0.5">
                    {latestMargin.shortRatio.toFixed(2)}%
                  </div>
                  <div className="text-[10px] text-slate-500">{latestMargin.date.slice(5)}</div>
                </div>
              </InfoTooltip>
            </div>

            <div className="max-h-44 overflow-y-auto">
              <table className="w-full text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-[#0f131c] text-slate-500 border-b border-[#232936]">
                  <tr>
                    <th className="py-1 text-left font-medium">日期</th>
                    <th className="py-1 text-right font-medium">融資餘額</th>
                    <th className="py-1 text-right font-medium">融資增減</th>
                    <th className="py-1 text-right font-medium">融券餘額</th>
                    <th className="py-1 text-right font-medium">券資比</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a2030]">
                  {[...margin].reverse().slice(0, 10).map((r) => (
                    <tr key={r.date} className="hover:bg-[#161c29]">
                      <td className="py-1.5 text-slate-400 font-mono">{r.date.slice(5)}</td>
                      <td className="py-1.5 text-right text-slate-200">{r.marginBalance.toLocaleString('en-US')}</td>
                      <td className={`py-1.5 text-right ${valClass(r.marginChange)}`}>{formatSignedInt(r.marginChange)}</td>
                      <td className="py-1.5 text-right text-slate-200">{r.shortBalance.toLocaleString('en-US')}</td>
                      <td className="py-1.5 text-right text-amber-300/90">{r.shortRatio.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="py-4 text-center text-xs text-slate-500">暫無融資融券資料</div>
        )}
      </section>

      {/* 3. 集保大戶持股分級 (TDCC) */}
      <section className="rounded-lg border border-[#232936] bg-[#0f131c] p-3">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Users className="w-3.5 h-3.5 text-purple-400" />
            集保大戶持股分級（TDCC 每週統計）
          </div>
          {whale?.date && <span className="text-[10px] text-slate-500">資料日 {whale.date}</span>}
        </div>

        {whale ? (
          <>
            {whaleVerdict && (
              <div className="mb-2.5 rounded-md bg-sky-500/8 border border-sky-500/25 px-2.5 py-1.5 text-[11px] text-slate-200 leading-snug">
                <span className="text-sky-300 font-semibold mr-1">✦ AI 判讀：</span>
                {whaleVerdict}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 mb-3 text-center">
              <InfoTooltip
                as="div"
                guide={{
                  title: '≥400 張大戶持股比例',
                  verdict:
                    whale.over400Pct >= 70
                      ? `大戶持股高達 ${whale.over400Pct.toFixed(1)}%，籌碼高度鎖定在大股東與機構手中，籌碼結構非常穩定。`
                      : whale.over400Pct >= 50
                        ? `大戶持股 ${whale.over400Pct.toFixed(1)}%，屬中上集中度，籌碼結構尚稱穩健。`
                        : `大戶持股僅 ${whale.over400Pct.toFixed(1)}%，籌碼相對分散在散戶手中，上攻需較大買盤推動。`,
                  meaning: '來自集保結算所（TDCC）每週五公布的股權分散表，比例越高代表主力鎖碼度越高。',
                }}
              >
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    ≥400張 大戶
                  </div>
                  <div className="text-sm font-bold text-purple-300 tabular-nums mt-0.5">
                    {whale.over400Pct.toFixed(1)}%
                  </div>
                </div>
              </InfoTooltip>

              <InfoTooltip
                as="div"
                guide={{
                  title: '≥1000 張超大戶持股比例',
                  verdict:
                    whale.over1000Pct >= 60
                      ? `千張超大戶持有 ${whale.over1000Pct.toFixed(1)}%，屬於大型法人、公司派或長線資金主導的籌碼結構。`
                      : `千張超大戶持有 ${whale.over1000Pct.toFixed(1)}%，籌碼分布較平均。`,
                  meaning: '代表公司董監事、外資長線基金與超級大戶的持股比重。',
                }}
              >
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    ≥1000張 超大戶
                  </div>
                  <div className="text-sm font-bold text-sky-300 tabular-nums mt-0.5">
                    {whale.over1000Pct.toFixed(1)}%
                  </div>
                </div>
              </InfoTooltip>

              <InfoTooltip
                as="div"
                guide={{
                  title: '總股東人數',
                  verdict: `最新一週總股東人數為 ${whale.totalShareholders.toLocaleString('en-US')} 人，可搭配「≥400張大戶%」觀察籌碼是集中還是分散。`,
                  meaning: '一般而言，大戶持股上升且總股東人數減少，代表籌碼正由散戶流向大戶手中（偏多訊號）。',
                }}
              >
                <div className="rounded bg-[#131722] border border-[#232936] hover:border-[#363e52] transition-colors py-1.5 px-1 cursor-help">
                  <div className="text-[10px] text-slate-400 underline decoration-dotted decoration-slate-600 underline-offset-2">
                    總股東人數
                  </div>
                  <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
                    {whale.totalShareholders.toLocaleString('en-US')}
                  </div>
                </div>
              </InfoTooltip>
            </div>

            <div className="space-y-2">
              {whale.tiers.map((t) => (
                <div key={t.label} className="text-[11px]">
                  <div className="flex justify-between mb-0.5 tabular-nums">
                    <span className="text-slate-300">{t.label}</span>
                    <span className="text-slate-400">
                      {t.holders.toLocaleString('en-US')} 人 ·{' '}
                      <strong className="text-slate-100">{t.pct.toFixed(2)}%</strong>
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#1a2030] rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.min(100, t.pct)}%` }}
                      className={`h-full rounded-full ${
                        t.label.includes('超大戶')
                          ? 'bg-sky-400'
                          : t.label.includes('大戶')
                            ? 'bg-purple-400'
                            : 'bg-slate-500'
                      }`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="py-4 text-center text-xs text-slate-500">暫無集保股權分散資料</div>
        )}
      </section>
    </div>
  )
}
