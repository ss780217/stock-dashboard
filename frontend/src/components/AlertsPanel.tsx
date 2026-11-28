import { useMemo, useState } from 'react'
import {
  Check,
  Flag,
  Loader2,
  Play,
  Plus,
  Radar,
  Send,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import type { AlertConfig, AlertEvent, AlertsResponse, ColorMode, PriceTarget, StockQuote } from '../types'
import { formatPrice, formatSigned, getTrendColors } from '../utils/format'
import { InfoTooltip } from './InfoTooltip'

interface AlertsPanelProps {
  data: AlertsResponse | null
  quotesMap: Record<string, StockQuote>
  watchlistSymbols: string[]
  colorMode: ColorMode
  onUpdateConfig: (next: AlertConfig) => Promise<void>
  onScanNow: () => Promise<void>
  onTestAlert: () => Promise<void>
  onClearAlerts: () => Promise<void>
  onSelectSymbol: (symbol: string) => void
  onAddToWatchlist: (symbol: string) => void
}

export function AlertsPanel({
  data,
  quotesMap,
  watchlistSymbols,
  colorMode,
  onUpdateConfig,
  onScanNow,
  onTestAlert,
  onClearAlerts,
  onSelectSymbol,
  onAddToWatchlist,
}: AlertsPanelProps) {
  const colors = getTrendColors(colorMode)
  const existingSet = useMemo(() => new Set(watchlistSymbols.map((s) => s.toUpperCase())), [watchlistSymbols])

  const [filterMode, setFilterMode] = useState<'all' | 'high'>('all')
  const [showSettings, setShowSettings] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lastChangePct, setLastChangePct] = useState<number>(4)
  const [lastSwingPct, setLastSwingPct] = useState<number>(2)
  const [lastVolRatio, setLastVolRatio] = useState<number>(2.5)

  // New price target form
  const [targetSymbol, setTargetSymbol] = useState<string>(watchlistSymbols[0] || '2330.TW')
  const [targetDir, setTargetDir] = useState<'above' | 'below'>('above')
  const [targetPriceInput, setTargetPriceInput] = useState<string>('')

  if (!data) {
    return (
      <div className="rounded-lg bg-[#131722] border border-[#232936] py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        <span>載入主動監控時間軸中...</span>
      </div>
    )
  }

  const { config, alerts, status } = data
  const latestAlert = alerts[0] ?? null
  const visibleAlerts = filterMode === 'high' ? alerts.filter((a) => a.severity === 'high') : alerts

  const commitConfig = async (next: AlertConfig) => {
    setSaving(true)
    try {
      await onUpdateConfig(next)
    } finally {
      setSaving(false)
    }
  }

  const handleScan = async () => {
    setScanning(true)
    try {
      await onScanNow()
    } finally {
      setScanning(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    try {
      await onTestAlert()
    } finally {
      setTesting(false)
    }
  }

  const handleAddTarget = async () => {
    const num = Number(targetPriceInput)
    if (!targetSymbol || Number.isNaN(num) || num <= 0) return
    const q = quotesMap[targetSymbol]
    const nextTarget: PriceTarget = {
      id: `pt_${Date.now()}`,
      symbol: targetSymbol,
      name: q?.name || targetSymbol.replace(/\.TWO?$/, ''),
      direction: targetDir,
      targetPrice: Math.round(num * 100) / 100,
      enabled: true,
    }
    await commitConfig({
      ...config,
      priceTargets: [nextTarget, ...config.priceTargets],
    })
    setTargetPriceInput('')
  }

  const handleRemoveTarget = async (id: string) => {
    await commitConfig({
      ...config,
      priceTargets: config.priceTargets.filter((t) => t.id !== id),
    })
  }

  const badgeColors = (ev: AlertEvent) => {
    if (ev.category === 'price_target') return 'bg-sky-500/20 text-sky-300 border-sky-500/40'
    if (ev.category === 'limit' || ev.category === 'large_buy')
      return 'bg-[#f6465d]/20 text-[#f6465d] border-[#f6465d]/45'
    if (ev.category === 'large_sell') return 'bg-[#0ecb81]/20 text-[#0ecb81] border-[#0ecb81]/45'
    if (ev.category === 'volume_surge') return 'bg-amber-500/20 text-amber-300 border-amber-500/40'
    if (ev.category === 'test') return 'bg-purple-500/20 text-purple-300 border-purple-500/40'
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
  }

  const todayDay = new Date().getDate()

  const ruleChips = [
    {
      key: 'watchlistChange',
      label: `自選漲跌 ±${config.rules.watchlistChangePct || lastChangePct}%`,
      active: config.rules.watchlistChangePct > 0,
      tip: '當自選股當日漲跌幅達到設定門檻時推播通知。',
      toggle: () => {
        if (config.rules.watchlistChangePct > 0) {
          setLastChangePct(config.rules.watchlistChangePct)
          commitConfig({ ...config, rules: { ...config.rules, watchlistChangePct: 0 } })
        } else {
          commitConfig({ ...config, rules: { ...config.rules, watchlistChangePct: lastChangePct } })
        }
      },
    },
    {
      key: 'watchlistSwing',
      label: `5分急拉/殺 ±${config.rules.watchlistSwingPct || lastSwingPct}%`,
      active: config.rules.watchlistSwingPct > 0,
      tip: '盤中自選股在 5 分鐘內快速拉升或急殺超過門檻時即時示警。',
      toggle: () => {
        if (config.rules.watchlistSwingPct > 0) {
          setLastSwingPct(config.rules.watchlistSwingPct)
          commitConfig({ ...config, rules: { ...config.rules, watchlistSwingPct: 0 } })
        } else {
          commitConfig({ ...config, rules: { ...config.rules, watchlistSwingPct: lastSwingPct } })
        }
      },
    },
    {
      key: 'watchlistLimit',
      label: '自選漲跌停',
      active: config.rules.watchlistLimitAlert,
      tip: '自選股逼近或觸及漲停 / 跌停板（±9.5%）時推播通知。',
      toggle: () =>
        commitConfig({
          ...config,
          rules: { ...config.rules, watchlistLimitAlert: !config.rules.watchlistLimitAlert },
        }),
    },
    {
      key: 'mainstreamSurge',
      label: `主流爆量點火 ≥${(config.rules.mainstreamVolRatio || lastVolRatio).toFixed(1)}x`,
      active: config.rules.mainstreamVolRatio > 0,
      tip: `掃描前 120 大主流股，09:30 後預估量比達標且漲幅 ≥ +${config.rules.mainstreamMinGainPct}% 時推播。`,
      toggle: () => {
        if (config.rules.mainstreamVolRatio > 0) {
          setLastVolRatio(config.rules.mainstreamVolRatio)
          commitConfig({ ...config, rules: { ...config.rules, mainstreamVolRatio: 0 } })
        } else {
          commitConfig({ ...config, rules: { ...config.rules, mainstreamVolRatio: lastVolRatio } })
        }
      },
    },
    {
      key: 'mainstreamLimitUp',
      label: '主流股漲停',
      active: config.rules.mainstreamLimitUp,
      tip: '前 120 大主流上市股盤中觸及漲停時即時推播。',
      toggle: () =>
        commitConfig({
          ...config,
          rules: { ...config.rules, mainstreamLimitUp: !config.rules.mainstreamLimitUp },
        }),
    },
    {
      key: 'largeBuy',
      label: '突發大單買進',
      active: config.rules.largeBuyAlert,
      tip: `盤中 1 分鐘內成交量突增 ≥ 平常每分鐘均量 5 倍、金額達 ${config.rules.largeOrderMinWan.toLocaleString('en-US')} 萬以上（或自選 ≥200 張），且價漲或外盤敲進時推播。`,
      toggle: () =>
        commitConfig({
          ...config,
          rules: { ...config.rules, largeBuyAlert: !config.rules.largeBuyAlert },
        }),
    },
    {
      key: 'largeSell',
      label: '突發大單賣出',
      active: config.rules.largeSellAlert,
      tip: `盤中 1 分鐘內成交量突增 ≥ 平常每分鐘均量 5 倍、金額達 ${config.rules.largeOrderMinWan.toLocaleString('en-US')} 萬以上（或自選 ≥200 張），且價跌或內盤倒貨時推播。`,
      toggle: () =>
        commitConfig({
          ...config,
          rules: { ...config.rules, largeSellAlert: !config.rules.largeSellAlert },
        }),
    },
  ]

  const activeRuleCount = ruleChips.filter((c) => c.active).length

  return (
    <div className="max-w-4xl mx-auto space-y-3">
      {/* Always-Visible Multi-Select Rules Bar */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-100">監控規則（複選）</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              已選 {activeRuleCount} / {ruleChips.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enabled}
                disabled={saving}
                onChange={(e) => commitConfig({ ...config, enabled: e.target.checked })}
                className="accent-amber-400 cursor-pointer"
              />
              盤中自動監控
            </label>
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                showSettings
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  : 'bg-[#0b0e11] text-slate-300 border-[#232936] hover:border-slate-500'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              門檻 / 到價
              {config.priceTargets.length > 0 && (
                <span className="text-[10px] font-mono px-1 rounded bg-sky-500/25 text-sky-200">
                  {config.priceTargets.length}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {ruleChips.map((chip) => (
            <InfoTooltip
              key={chip.key}
              guide={{ title: chip.label, text: chip.tip }}
            >
              <button
                type="button"
                disabled={saving}
                onClick={chip.toggle}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                  chip.active
                    ? 'bg-amber-500/15 text-amber-200 border-amber-500/50 hover:bg-amber-500/25'
                    : 'bg-[#0b0e11] text-slate-400 border-[#232936] hover:border-slate-500 hover:text-slate-200'
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded flex items-center justify-center border text-[10px] ${
                    chip.active
                      ? 'bg-amber-400 border-amber-400 text-slate-950'
                      : 'border-slate-600 text-transparent'
                  }`}
                >
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
                {chip.label}
              </button>
            </InfoTooltip>
          ))}
        </div>
      </div>

      {/* Top Breaking Speed Bar (latest alert ticker) */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/35 text-[11px] font-semibold">
            <Radar className="w-3 h-3" />
            {latestAlert ? latestAlert.badge : '盤中雷達'}
          </span>
          {latestAlert ? (
            <button
              type="button"
              onClick={() => onSelectSymbol(latestAlert.symbol)}
              className="flex items-center gap-2 min-w-0 text-left hover:text-sky-300 transition-colors cursor-pointer"
            >
              <span className="text-[11px] font-mono text-slate-400 shrink-0">{latestAlert.timeText}</span>
              <span className="text-xs font-medium text-slate-100 truncate">
                {latestAlert.name}（{latestAlert.code}）{latestAlert.title}
              </span>
            </button>
          ) : (
            <span className="text-xs text-slate-400 truncate">
              {status.isMarketOpen
                ? `${status.marketStatus} · 每 ${config.intervalSeconds} 秒自動掃描自選股與前 120 大主流股`
                : `${status.marketStatus} · 開盤後自動每 ${config.intervalSeconds} 秒推播異動，現在可按「立即掃描」測試`}
            </span>
          )}
        </div>

        <span
          className={`hidden sm:inline-flex items-center gap-1.5 text-[10px] px-2 py-0.5 rounded border shrink-0 ${
            config.enabled && status.isMarketOpen
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
              : 'bg-[#0b0e11] text-slate-400 border-[#232936]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              config.enabled && status.isMarketOpen ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
            }`}
          />
          {!config.enabled ? '已暫停' : status.marketStatus}
        </span>
      </div>

      {/* Date Header + Controls Bar (matches reference newsfeed header) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-[#131722] border border-[#2a3142] flex flex-col items-center justify-center leading-none">
            <span className="w-3 h-0.5 rounded-full bg-amber-400 mb-0.5" />
            <span className="text-xs font-bold text-slate-100 font-mono">{todayDay}</span>
          </div>
          <span className="text-sm font-bold text-white">今天</span>
          <span className="text-[11px] font-mono text-slate-500">
            共 {alerts.length} 則
            {status.lastScanAt ? ` · 上次掃描 ${new Date(status.lastScanAt).toLocaleTimeString('zh-TW')}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Important / All filter toggle */}
          <div className="flex items-center bg-[#131722] p-0.5 rounded-md border border-[#232936] text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('high')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                filterMode === 'high'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Flag className="w-3 h-3" />
              重要
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                filterMode === 'all'
                  ? 'bg-[#232936] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              全部
            </button>
          </div>

          <button
            type="button"
            onClick={handleScan}
            disabled={scanning}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 cursor-pointer disabled:opacity-50"
          >
            {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            立即掃描
          </button>

          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#131722] border border-[#232936] text-slate-300 hover:border-amber-500/60 hover:text-amber-300 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            測試
          </button>

          {alerts.length > 0 && (
            <button
              type="button"
              onClick={onClearAlerts}
              className="px-2 py-1.5 text-[11px] text-slate-400 hover:text-red-400 cursor-pointer"
            >
              清空
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Rules & Price Target Settings Drawer */}
      {showSettings && (
        <div className="rounded-lg bg-[#131722] border border-[#232936] p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Rules */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-200">自動監控條件</span>
              <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  disabled={saving}
                  onChange={(e) => commitConfig({ ...config, enabled: e.target.checked })}
                  className="accent-sky-500 cursor-pointer"
                />
                盤中自動監控
              </label>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between bg-[#0f131c] px-2.5 py-1.5 rounded border border-[#1e2433]">
                <span className="text-slate-300">自選股漲跌幅異動</span>
                <select
                  value={config.rules.watchlistChangePct}
                  disabled={saving}
                  onChange={(e) =>
                    commitConfig({
                      ...config,
                      rules: { ...config.rules, watchlistChangePct: Number(e.target.value) },
                    })
                  }
                  className="bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-0.5 text-xs text-slate-100"
                >
                  <option value={0}>關閉</option>
                  <option value={3}>±3%</option>
                  <option value={4}>±4%</option>
                  <option value={5}>±5%</option>
                  <option value={7}>±7%</option>
                </select>
              </div>

              <div className="flex items-center justify-between bg-[#0f131c] px-2.5 py-1.5 rounded border border-[#1e2433]">
                <span className="text-slate-300">自選股 5 分鐘急拉 / 急殺</span>
                <select
                  value={config.rules.watchlistSwingPct}
                  disabled={saving}
                  onChange={(e) =>
                    commitConfig({
                      ...config,
                      rules: { ...config.rules, watchlistSwingPct: Number(e.target.value) },
                    })
                  }
                  className="bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-0.5 text-xs text-slate-100"
                >
                  <option value={0}>關閉</option>
                  <option value={1.5}>±1.5%</option>
                  <option value={2}>±2.0%</option>
                  <option value={3}>±3.0%</option>
                </select>
              </div>

              <div className="flex items-center justify-between bg-[#0f131c] px-2.5 py-1.5 rounded border border-[#1e2433]">
                <span className="text-slate-300">主流 120 檔爆量點火（漲≥2.5%）</span>
                <select
                  value={config.rules.mainstreamVolRatio}
                  disabled={saving}
                  onChange={(e) =>
                    commitConfig({
                      ...config,
                      rules: { ...config.rules, mainstreamVolRatio: Number(e.target.value) },
                    })
                  }
                  className="bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-0.5 text-xs text-slate-100"
                >
                  <option value={0}>關閉</option>
                  <option value={2}>≥ 2.0x</option>
                  <option value={2.5}>≥ 2.5x</option>
                  <option value={3}>≥ 3.0x</option>
                </select>
              </div>

              <div className="flex items-center justify-between bg-[#0f131c] px-2.5 py-1.5 rounded border border-[#1e2433]">
                <span className="text-slate-300">突發大單最低金額（1分鐘）</span>
                <select
                  value={config.rules.largeOrderMinWan}
                  disabled={saving}
                  onChange={(e) =>
                    commitConfig({
                      ...config,
                      rules: { ...config.rules, largeOrderMinWan: Number(e.target.value) },
                    })
                  }
                  className="bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-0.5 text-xs text-slate-100"
                >
                  <option value={1000}>1,000 萬</option>
                  <option value={3000}>3,000 萬</option>
                  <option value={5000}>5,000 萬</option>
                  <option value={10000}>1 億</option>
                </select>
              </div>
            </div>
          </div>

          {/* Price Targets */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-slate-200">自選股到價提醒</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <select
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value)}
                className="flex-1 min-w-[115px] bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-1 text-xs text-slate-100"
              >
                {watchlistSymbols.map((sym) => (
                  <option key={sym} value={sym}>
                    {quotesMap[sym]?.name ? `${quotesMap[sym].name} (${sym.replace(/\.TWO?$/, '')})` : sym}
                  </option>
                ))}
              </select>
              <select
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value as 'above' | 'below')}
                className="bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-1 text-xs text-slate-100"
              >
                <option value="above">突破 ≥</option>
                <option value="below">跌破 ≤</option>
              </select>
              <input
                type="number"
                step="0.5"
                value={targetPriceInput}
                onChange={(e) => setTargetPriceInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddTarget()}
                placeholder={quotesMap[targetSymbol]?.price ? `${quotesMap[targetSymbol].price}` : '目標價'}
                className="w-20 bg-[#0b0e11] border border-[#2a3142] rounded px-2 py-1 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={handleAddTarget}
                disabled={saving || !targetPriceInput}
                className="flex items-center gap-0.5 px-2.5 py-1 text-xs font-semibold rounded bg-sky-500 text-slate-950 hover:bg-sky-400 cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                新增
              </button>
            </div>

            {config.priceTargets.length === 0 ? (
              <div className="text-[11px] text-slate-500 py-3 text-center bg-[#0f131c] rounded border border-[#1e2433]">
                尚未設定到價提醒
              </div>
            ) : (
              <div className="divide-y divide-[#1e2433] rounded border border-[#1e2433] bg-[#0f131c] max-h-36 overflow-y-auto">
                {config.priceTargets.map((pt) => (
                  <div key={pt.id} className="px-2.5 py-1.5 flex items-center justify-between text-xs tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-slate-100">{pt.name}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded border ${
                          pt.direction === 'above' ? colors.upBg : colors.downBg
                        }`}
                      >
                        {pt.direction === 'above' ? '≥' : '≤'} {formatPrice(pt.targetPrice)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveTarget(pt.id)}
                      className="p-0.5 text-slate-500 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Chronological Feed Stream (newest always stacked on top, scroll down for history) */}
      <div className="rounded-lg bg-[#131722] border border-[#232936] px-4 py-3">
        {visibleAlerts.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <div className="text-sm font-medium text-slate-300">
              {filterMode === 'high' && alerts.length > 0
                ? '目前沒有「重要」等級的推播，可切換「全部」檢視'
                : '尚無推播訊息'}
            </div>
            <div className="text-xs text-slate-500">
              盤中（週一～五 09:00–13:30）將自動偵測異動並即時疊加於最上方；現在可按上方「立即掃描」或「測試」查看推播效果
            </div>
          </div>
        ) : (
          <div className="relative pl-6 space-y-0">
            {/* Vertical timeline rail */}
            <div className="absolute left-[11px] top-3 bottom-3 w-px bg-[#232936]" />

            {visibleAlerts.map((ev) => {
              const isUp = (ev.changePercent ?? 0) > 0
              const isDown = (ev.changePercent ?? 0) < 0
              const pctColor = isUp ? colors.upText : isDown ? colors.downText : 'text-slate-300'
              const inWatchlist = existingSet.has(ev.symbol.toUpperCase())
              const isHigh = ev.severity === 'high'

              return (
                <article
                  key={ev.id}
                  className="relative py-3.5 border-b border-[#1e2433] last:border-b-0 group"
                >
                  {/* Timeline node flag / dot */}
                  <div
                    className={`absolute -left-6 top-4 w-5 h-5 rounded flex items-center justify-center border ${
                      isHigh
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                        : 'bg-[#1a2030] border-[#2d364d] text-slate-400'
                    }`}
                  >
                    <Flag className="w-3 h-3" />
                  </div>

                  {/* Time & Source Meta */}
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1">
                    <span className="font-mono text-slate-300">{ev.timeText}</span>
                    <span>·</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeColors(ev)}`}>
                      {ev.badge}
                    </span>
                  </div>

                  {/* Headline */}
                  <button
                    type="button"
                    onClick={() => onSelectSymbol(ev.symbol)}
                    className="block text-left text-sm sm:text-[15px] font-bold text-slate-100 hover:text-sky-300 transition-colors leading-snug cursor-pointer"
                  >
                    {ev.name}（{ev.code}）{ev.title}
                  </button>

                  {/* Detail line */}
                  <p className="text-xs text-slate-400 mt-1">{ev.detail}</p>

                  {/* Bottom Stock Pill + Quick Watchlist Action (like Futu/Cnyes pills) */}
                  <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(ev.symbol)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3347] text-xs transition-colors cursor-pointer tabular-nums"
                    >
                      <span className="font-semibold text-slate-100">{ev.name}</span>
                      {ev.price !== null && (
                        <span className="text-slate-300 font-mono">{formatPrice(ev.price)}</span>
                      )}
                      {ev.changePercent !== null && (
                        <span className={`font-semibold ${pctColor}`}>
                          {formatSigned(ev.changePercent, '%')}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!inWatchlist) onAddToWatchlist(ev.symbol)
                      }}
                      disabled={inWatchlist}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors ${
                        inWatchlist
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 cursor-default'
                          : 'bg-[#0b0e11] text-slate-300 border-[#2a3142] hover:border-sky-500/60 hover:text-sky-300 cursor-pointer'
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
                          加自選
                        </>
                      )}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
