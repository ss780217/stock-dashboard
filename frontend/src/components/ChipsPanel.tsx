import { Loader2, Users, Landmark, Scale } from 'lucide-react'
import type { ColorMode, StockChips } from '../types'
import { formatSignedInt, getTrendColors } from '../utils/format'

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

  return (
    <div className="space-y-4">
      {/* 1. 三大法人買賣超 */}
      <section className="rounded-lg border border-[#232936] bg-[#0f131c] p-3">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Landmark className="w-3.5 h-3.5 text-sky-400" />
            三大法人買賣超（近 5 日累計 / 每日明細）
          </div>
          <span className="text-[10px] text-slate-500">單位：張</span>
        </div>

        {/* 5-Day Summary KPIs */}
        <div className="grid grid-cols-4 gap-2 mb-3 text-center">
          {[
            { label: '外資 5日', val: sum5.foreign },
            { label: '投信 5日', val: sum5.trust },
            { label: '自營 5日', val: sum5.dealer },
            { label: '合計 5日', val: sum5.total },
          ].map((k) => (
            <div key={k.label} className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
              <div className="text-[10px] text-slate-400">{k.label}</div>
              <div className={`text-xs font-bold tabular-nums mt-0.5 ${valClass(k.val)}`}>
                {formatSignedInt(k.val)}
              </div>
            </div>
          ))}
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
            <div className="grid grid-cols-3 gap-2 mb-3 text-center">
              <div className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
                <div className="text-[10px] text-slate-400">融資餘額</div>
                <div className="text-xs font-bold text-slate-100 tabular-nums mt-0.5">
                  {latestMargin.marginBalance.toLocaleString('en-US')}
                </div>
                <div className={`text-[10px] tabular-nums ${valClass(latestMargin.marginChange)}`}>
                  {formatSignedInt(latestMargin.marginChange)}
                </div>
              </div>
              <div className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
                <div className="text-[10px] text-slate-400">融券餘額</div>
                <div className="text-xs font-bold text-slate-100 tabular-nums mt-0.5">
                  {latestMargin.shortBalance.toLocaleString('en-US')}
                </div>
                <div className={`text-[10px] tabular-nums ${valClass(latestMargin.shortChange)}`}>
                  {formatSignedInt(latestMargin.shortChange)}
                </div>
              </div>
              <div className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
                <div className="text-[10px] text-slate-400">券資比</div>
                <div className="text-xs font-bold text-amber-300 tabular-nums mt-0.5">
                  {latestMargin.shortRatio.toFixed(2)}%
                </div>
                <div className="text-[10px] text-slate-500">{latestMargin.date.slice(5)}</div>
              </div>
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
            <div className="grid grid-cols-3 gap-2 mb-3 text-center">
              <div className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
                <div className="text-[10px] text-slate-400">≥400張 大戶</div>
                <div className="text-sm font-bold text-purple-300 tabular-nums mt-0.5">
                  {whale.over400Pct.toFixed(1)}%
                </div>
              </div>
              <div className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
                <div className="text-[10px] text-slate-400">≥1000張 超大戶</div>
                <div className="text-sm font-bold text-sky-300 tabular-nums mt-0.5">
                  {whale.over1000Pct.toFixed(1)}%
                </div>
              </div>
              <div className="rounded bg-[#131722] border border-[#232936] py-1.5 px-1">
                <div className="text-[10px] text-slate-400">總股東人數</div>
                <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
                  {whale.totalShareholders.toLocaleString('en-US')}
                </div>
              </div>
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
