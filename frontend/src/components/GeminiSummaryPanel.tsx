import { useEffect, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from 'lucide-react'
import { fetchGeminiConfig, requestGeminiAnalysis, saveGeminiConfig } from '../api'
import type {
  GeminiAnalysisResult,
  GeminiConfigStatus,
  StockChips,
  StockHistory,
  StockQuote,
} from '../types'
import type { QuantVerdictResult } from '../utils/quantEngine'

interface GeminiSummaryPanelProps {
  symbol: string
  quote: StockQuote
  history: StockHistory
  chips: StockChips | null
  verdict: QuantVerdictResult
}

function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="text-slate-100 font-semibold">
          {part.slice(2, -2)}
        </strong>
      )
    }
    return <span key={idx}>{part}</span>
  })
}

function renderMarkdownBlocks(markdown: string): ReactNode {
  const lines = markdown.split(/\r?\n/)
  const elements: ReactNode[] = []
  let bullets: string[] = []
  let keyCounter = 0

  const flushBullets = () => {
    if (bullets.length === 0) return
    elements.push(
      <ul key={`ul-${keyCounter++}`} className="space-y-1 pl-4 list-disc marker:text-violet-400/80 text-xs text-slate-200 leading-relaxed">
        {bullets.map((b, i) => (
          <li key={i}>{renderInlineBold(b)}</li>
        ))}
      </ul>
    )
    bullets = []
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flushBullets()
      continue
    }
    if (line.startsWith('### ') || line.startsWith('## ')) {
      flushBullets()
      const heading = line.replace(/^#{2,3}\s+/, '')
      elements.push(
        <h4
          key={`h-${keyCounter++}`}
          className="text-xs font-bold text-amber-300 pt-1.5 first:pt-0 tracking-wide"
        >
          {renderInlineBold(heading)}
        </h4>
      )
      continue
    }
    if (/^[-*•]\s+/.test(line)) {
      bullets.push(line.replace(/^[-*•]\s+/, ''))
      continue
    }
    flushBullets()
    elements.push(
      <p key={`p-${keyCounter++}`} className="text-xs text-slate-200 leading-relaxed">
        {renderInlineBold(line)}
      </p>
    )
  }
  flushBullets()
  return <div className="space-y-1.5">{elements}</div>
}

export function GeminiSummaryPanel({
  symbol,
  quote,
  history,
  chips,
  verdict,
}: GeminiSummaryPanelProps) {
  const [config, setConfig] = useState<GeminiConfigStatus | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [modelInput, setModelInput] = useState('gemini-2.5-flash')
  const [useSearchInput, setUseSearchInput] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [pendingAnalyzeAfterSave, setPendingAnalyzeAfterSave] = useState(false)

  const [analysis, setAnalysis] = useState<GeminiAnalysisResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)

  // Load Gemini config once
  useEffect(() => {
    let active = true
    fetchGeminiConfig()
      .then((cfg) => {
        if (!active) return
        setConfig(cfg)
        setModelInput(cfg.model)
        setUseSearchInput(cfg.useSearch)
      })
      .catch(() => {
        // Ignore initial config fetch error; user can retry on click
      })
    return () => {
      active = false
    }
  }, [])

  // Reset per-stock report cleanly whenever symbol changes (zero stale data)
  useEffect(() => {
    setAnalysis(null)
    setError(null)
    setLoading(false)
    setCollapsed(false)
  }, [symbol])

  const runAnalysis = async (force = false) => {
    setError(null)
    let latestCfg = config
    if (!latestCfg) {
      try {
        latestCfg = await fetchGeminiConfig()
        setConfig(latestCfg)
        setModelInput(latestCfg.model)
        setUseSearchInput(latestCfg.useSearch)
      } catch {
        // proceed to API call so backend returns exact error
      }
    }

    if (latestCfg && !latestCfg.configured) {
      setShowSettings(true)
      setPendingAnalyzeAfterSave(true)
      return
    }

    setLoading(true)
    setCollapsed(false)
    const targetSymbol = symbol.toUpperCase()
    try {
      const res = await requestGeminiAnalysis({
        symbol: quote.symbol,
        name: quote.fullName || quote.name,
        code: quote.code,
        quote,
        quantVerdict: {
          score: verdict.score,
          badge: verdict.badge,
          techTag: verdict.techTag,
          chipsTag: verdict.chipsTag,
          summaryText: verdict.summaryText,
          histRef: verdict.histRef,
          factors: verdict.factors,
        },
        keyLevels: history.keyLevels,
        quantMeta: history.quantMeta,
        chips,
        events: history.events,
        force,
      })
      // Guard against race if user switched stocks mid-request
      if (targetSymbol === symbol.toUpperCase()) {
        setAnalysis(res)
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Gemini 深度分析失敗'
      setError(msg)
      if (msg.includes('API Key')) {
        setShowSettings(true)
      }
    } finally {
      setLoading(false)
    }
  }

  const handleSaveConfig = async () => {
    setSavingConfig(true)
    setError(null)
    try {
      const updated = await saveGeminiConfig({
        apiKey: apiKeyInput.trim() || undefined,
        model: modelInput,
        useSearch: useSearchInput,
      })
      setConfig(updated)
      setApiKeyInput('')
      setShowSettings(false)
      if (pendingAnalyzeAfterSave && updated.configured) {
        setPendingAnalyzeAfterSave(false)
        await runAnalysis(true)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '儲存設定失敗')
    } finally {
      setSavingConfig(false)
    }
  }

  const freshAnalysis =
    analysis && analysis.symbol.toUpperCase() === symbol.toUpperCase() ? analysis : null

  return (
    <div className="pt-2 mt-1 border-t border-amber-400/20 space-y-2">
      {/* Action Row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={loading}
            onClick={() => runAnalysis(false)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-gradient-to-r from-violet-500/85 to-sky-500/85 hover:from-violet-400 hover:to-sky-400 text-slate-950 shadow-sm shadow-violet-500/20 transition-all cursor-pointer disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {loading ? 'Gemini 深度研判中...' : freshAnalysis ? 'Gemini 深度總結（已生成）' : 'Gemini 深度總結'}
          </button>

          {freshAnalysis && !loading && (
            <button
              type="button"
              onClick={() => runAnalysis(true)}
              title="忽略 15 分鐘快取重新生成"
              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded-md bg-[#0d1018]/85 border border-violet-400/30 text-violet-200 hover:border-violet-400/70 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              重新分析
            </button>
          )}

          {freshAnalysis && (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              {collapsed ? (
                <>
                  展開報告 <ChevronDown className="w-3 h-3" />
                </>
              ) : (
                <>
                  收合 <ChevronUp className="w-3 h-3" />
                </>
              )}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setShowSettings((s) => !s)
            setPendingAnalyzeAfterSave(false)
          }}
          title="設定 Gemini API Key 與模型"
          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] rounded-md bg-[#0d1018]/75 border border-[#2a3142] text-slate-400 hover:text-slate-200 hover:border-violet-400/50 transition-colors cursor-pointer"
        >
          <Settings className="w-3 h-3" />
          <span>{config?.configured ? `${config.model}` : '設定 API Key'}</span>
        </button>
      </div>

      {/* Inline Settings Drawer */}
      {showSettings && (
        <div className="rounded-md bg-[#0d1018]/95 border border-violet-500/35 p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-violet-200">
              <KeyRound className="w-3.5 h-3.5 text-violet-400" />
              <span>Gemini LLM 設定（僅儲存在本機，不會上傳 Git）</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowSettings(false)
                setPendingAnalyzeAfterSave(false)
              }}
              className="text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  Gemini API Key{' '}
                  {config?.configured && (
                    <span className="text-emerald-400 font-mono">（已設定 {config.maskedKey}）</span>
                  )}
                </span>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-400 hover:underline inline-flex items-center gap-0.5"
                >
                  取得 Key <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={config?.configured ? '留空維持原金鑰，或貼上新 Key 更新...' : '貼上 AIza... 開頭的 Gemini API Key'}
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#131722] border border-[#2a3142] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-violet-400"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] text-slate-400">選擇模型</label>
              <select
                value={modelInput}
                onChange={(e) => setModelInput(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#131722] border border-[#2a3142] text-slate-100 focus:outline-none focus:border-violet-400"
              >
                {(config?.availableModels ?? [
                  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（快速均衡・推薦）' },
                  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro（深度推理）' },
                  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash（輕量高速）' },
                ]).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useSearchInput}
                onChange={(e) => setUseSearchInput(e.target.checked)}
                className="rounded border-slate-600 accent-violet-500"
              />
              <Globe className="w-3 h-3 text-sky-400" />
              <span>啟用 Google 即時新聞搜尋（結合最新法說會 / 營收 / 產業新聞）</span>
            </label>

            <button
              type="button"
              disabled={savingConfig}
              onClick={handleSaveConfig}
              className="px-3 py-1 text-[11px] font-semibold rounded bg-violet-500 hover:bg-violet-400 text-slate-950 transition-colors cursor-pointer disabled:opacity-60"
            >
              {savingConfig ? '儲存中...' : pendingAnalyzeAfterSave ? '儲存並開始分析' : '儲存設定'}
            </button>
          </div>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="rounded-md bg-red-500/10 border border-red-500/35 px-3 py-2 text-[11px] text-red-300">
          {error}
        </div>
      )}

      {/* Loading Indicator */}
      {loading && (
        <div className="rounded-md bg-[#0d1018]/85 border border-violet-500/30 px-3 py-2.5 flex items-center gap-2 text-xs text-violet-200">
          <Loader2 className="w-4 h-4 animate-spin text-violet-400 shrink-0" />
          <span>
            Gemini 正在交叉分析 <strong className="text-white">{quote.name} ({quote.code})</strong> 的技術位階、法人資券籌碼、EXP-008 量化因子與最新市場消息...
          </span>
        </div>
      )}

      {/* Gemini Report Output */}
      {freshAnalysis && !collapsed && (
        <div className="rounded-md bg-[#0d1018]/90 border border-violet-500/35 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap pb-1.5 border-b border-[#232936]">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-violet-300">✦ Gemini LLM 深度分析報告</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-200 border border-violet-500/30">
                {freshAnalysis.model}
              </span>
              {freshAnalysis.grounded && (
                <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                  <Globe className="w-2.5 h-2.5" />
                  含即時新聞搜尋
                </span>
              )}
            </div>
            <span className="text-[10px] font-mono text-slate-500">
              {freshAnalysis.generatedAt}
              {freshAnalysis.cached ? ' · 快取' : ''}
            </span>
          </div>

          {renderMarkdownBlocks(freshAnalysis.text)}

          {freshAnalysis.sources.length > 0 && (
            <div className="pt-2 border-t border-[#232936] space-y-1">
              <div className="text-[10px] text-slate-400 font-medium">參考新聞與公開來源：</div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {freshAnalysis.sources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.uri}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 max-w-[240px] px-2 py-0.5 rounded bg-[#151a27] border border-[#2a3142] hover:border-sky-500/60 text-[10px] text-sky-300 transition-colors"
                  >
                    <span className="truncate">{src.title}</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          )}

          <div className="text-[10px] text-slate-500">
            ※ 以上由 Gemini 結合本機即時技術／籌碼數據與公開資訊自動生成，僅供研究參考，不構成任何投資建議。
          </div>
        </div>
      )}
    </div>
  )
}
