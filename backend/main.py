from __future__ import annotations

import math
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pandas as pd
import yfinance as yf
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="StockPulse TW API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

FINMIND_TOKEN = os.getenv("FINMIND_TOKEN", "").strip()

# In-memory TTL caches
_cache: dict[str, tuple[float, Any]] = {}
QUOTE_TTL = 10  # 10s for real-time TWSE MIS quotes
INDICES_TTL = 10
HISTORY_TTL = 180
CHIPS_TTL = 7200  # 2 hours (updated once daily after market close)
TDCC_TTL = 21600  # 6 hours (updated weekly on Fridays)

# Popular Taiwan stocks dictionary (supports instant Chinese search & friendly display)
TW_STOCK_NAMES: dict[str, str] = {
    "2330.TW": "台積電",
    "2317.TW": "鴻海",
    "2454.TW": "聯發科",
    "2308.TW": "台達電",
    "2382.TW": "廣達",
    "2881.TW": "富邦金",
    "2882.TW": "國泰金",
    "2891.TW": "中信金",
    "2886.TW": "兆豐金",
    "2884.TW": "玉山金",
    "2885.TW": "元大金",
    "2892.TW": "第一金",
    "2412.TW": "中華電",
    "2303.TW": "聯電",
    "3711.TW": "日月光投控",
    "2603.TW": "長榮",
    "2609.TW": "陽明",
    "2615.TW": "萬海",
    "3231.TW": "緯創",
    "6669.TW": "緯穎",
    "2357.TW": "華碩",
    "2345.TW": "智邦",
    "3008.TW": "大立光",
    "3034.TW": "聯詠",
    "2379.TW": "瑞昱",
    "2002.TW": "中鋼",
    "1216.TW": "統一",
    "2301.TW": "光寶科",
    "2327.TW": "國巨",
    "2395.TW": "研華",
    "3017.TW": "奇鋐",
    "2383.TW": "台光電",
    "3661.TW": "世芯-KY",
    "3443.TW": "創意",
    "6488.TWO": "環球晶",
    "5274.TWO": "信驊",
    "3529.TWO": "力旺",
    "8069.TWO": "元太",
    "3293.TWO": "鈊象",
    "0050.TW": "元大台灣50",
    "0056.TW": "元大高股息",
    "00878.TW": "國泰永續高股息",
    "00919.TW": "群益台灣精選高息",
    "00929.TW": "復華台灣科技優息",
    "006208.TW": "富邦台50",
    "00713.TW": "元大台灣高息低波",
    "00940.TW": "元大台灣價值高息",
    "00679B.TWO": "元大美債20年",
    "00687B.TWO": "國泰20年美債",
}

MAJOR_INDICES = [
    {"symbol": "^TWII", "mis": "tse_t00.tw", "name": "台灣加權指數", "shortName": "加權指數"},
    {"symbol": "^TWOII", "mis": "otc_o00.tw", "name": "櫃買指數 (OTC)", "shortName": "櫃買指數"},
    {"symbol": "0050.TW", "mis": "tse_0050.tw", "name": "元大台灣50", "shortName": "台灣50"},
    {"symbol": "2330.TW", "mis": "tse_2330.tw", "name": "台積電 (權值)", "shortName": "台積電"},
]


def _get_cache(key: str, ttl: int) -> Any | None:
    entry = _cache.get(key)
    if entry and (time.time() - entry[0]) < ttl:
        return entry[1]
    return None


def _set_cache(key: str, value: Any) -> None:
    _cache[key] = (time.time(), value)


def _safe_float(val: Any) -> float | None:
    if val is None or val == "" or val == "-":
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    except (TypeError, ValueError):
        return None


def _safe_int(val: Any) -> int | None:
    f = _safe_float(val)
    return int(f) if f is not None else None


def _bare_code(symbol: str) -> str:
    s = symbol.strip().upper()
    for suffix in (".TW", ".TWO"):
        if s.endswith(suffix):
            return s[: -len(suffix)]
    return s


def _symbol_to_mis_ch(symbol: str) -> str:
    s = symbol.strip().upper()
    if s == "^TWII":
        return "tse_t00.tw"
    if s == "^TWOII":
        return "otc_o00.tw"
    if s.endswith(".TWO"):
        return f"otc_{s[:-4]}.tw"
    if s.endswith(".TW"):
        return f"tse_{s[:-3]}.tw"
    return f"tse_{s}.tw"


def _parse_five_levels(price_str: str | None, vol_str: str | None) -> list[dict[str, Any]]:
    if not price_str or not vol_str:
        return []
    prices = [p for p in price_str.split("_") if p]
    vols = [v for v in vol_str.split("_") if v]
    levels: list[dict[str, Any]] = []
    for p, v in zip(prices, vols):
        pf = _safe_float(p)
        vi = _safe_int(v)
        if pf is not None and vi is not None:
            levels.append({"price": round(pf, 2), "volume": vi})
    return levels[:5]


def _fetch_twse_mis_batch(symbols: list[str]) -> dict[str, dict[str, Any]]:
    """Fetch near real-time Taiwan quotes from official TWSE MIS API."""
    if not symbols:
        return {}

    ch_map: dict[str, str] = {}
    channels: list[str] = []
    for sym in symbols:
        ch = _symbol_to_mis_ch(sym)
        ch_map[ch] = sym
        channels.append(ch)
        # For generic .TW codes, also query otc_ in case user entered an OTC stock with .TW
        if sym.endswith(".TW") and not sym.startswith("^"):
            alt_ch = f"otc_{sym[:-3]}.tw"
            if alt_ch not in ch_map:
                ch_map[alt_ch] = sym
                channels.append(alt_ch)

    result: dict[str, dict[str, Any]] = {}
    url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp"
    try:
        # Query in chunks of 40 channels to stay well within URL limits
        with httpx.Client(timeout=6.0, verify=True) as client:
            for i in range(0, len(channels), 40):
                chunk = channels[i : i + 40]
                resp = client.get(
                    url,
                    params={"ex_ch": "|".join(chunk), "json": "1", "delay": "0"},
                    headers={"User-Agent": "Mozilla/5.0"},
                )
                if resp.status_code != 200:
                    continue
                data = resp.json()
                for item in data.get("msgArray", []):
                    ex = item.get("ex", "")
                    code = item.get("c", "")
                    key = f"{ex}_{code}.tw"
                    sym = ch_map.get(key)
                    if not sym:
                        continue

                    prev_close = _safe_float(item.get("y"))
                    price = _safe_float(item.get("z"))
                    bids = _parse_five_levels(item.get("b"), item.get("g"))
                    asks = _parse_five_levels(item.get("a"), item.get("f"))

                    # During matching/auction or thin volume, 'z' may be '-'; fallback to best bid or prev close
                    if price is None:
                        if bids:
                            price = bids[0]["price"]
                        elif asks:
                            price = asks[0]["price"]
                        else:
                            price = prev_close

                    open_p = _safe_float(item.get("o"))
                    high_p = _safe_float(item.get("h"))
                    low_p = _safe_float(item.get("l"))
                    vol_lots = _safe_int(item.get("v"))
                    up_limit = _safe_float(item.get("u"))
                    down_limit = _safe_float(item.get("w"))

                    change = None
                    change_pct = None
                    if price is not None and prev_close is not None and prev_close != 0:
                        change = round(price - prev_close, 2)
                        change_pct = round(((price - prev_close) / prev_close) * 100, 2)

                    raw_date = item.get("d", "")
                    formatted_date = (
                        f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}"
                        if len(raw_date) == 8
                        else None
                    )
                    trade_time = item.get("t") or None

                    # Prefer existing entry if it already has a valid price
                    if sym in result and result[sym].get("price") is not None and price is None:
                        continue

                    result[sym] = {
                        "symbol": sym,
                        "code": code,
                        "name": TW_STOCK_NAMES.get(sym) or item.get("n") or sym,
                        "exchange": "上櫃" if ex == "otc" else "上市",
                        "price": round(price, 2) if price is not None else None,
                        "previousClose": round(prev_close, 2) if prev_close is not None else None,
                        "open": round(open_p, 2) if open_p is not None else None,
                        "dayHigh": round(high_p, 2) if high_p is not None else None,
                        "dayLow": round(low_p, 2) if low_p is not None else None,
                        "upLimit": round(up_limit, 2) if up_limit is not None else None,
                        "downLimit": round(down_limit, 2) if down_limit is not None else None,
                        "change": change,
                        "changePercent": change_pct,
                        "volume": vol_lots,  # Already in 張 (lots)
                        "bids": bids,
                        "asks": asks,
                        "lastDate": formatted_date,
                        "tradeTime": trade_time,
                        "source": "TWSE即時",
                    }
    except Exception:
        pass
    return result


def _fetch_yf_fallback_quote(symbol: str, custom_name: str | None = None) -> dict[str, Any]:
    sym = symbol.strip().upper()
    ticker = yf.Ticker(sym)
    hist = ticker.history(period="5d", interval="1d", auto_adjust=False)
    price = prev_close = open_p = high_p = low_p = None
    volume_lots = None
    last_date = None

    if hist is not None and not hist.empty:
        hist = hist.dropna(subset=["Close"])
        if not hist.empty:
            last = hist.iloc[-1]
            price = _safe_float(last.get("Close"))
            open_p = _safe_float(last.get("Open"))
            high_p = _safe_float(last.get("High"))
            low_p = _safe_float(last.get("Low"))
            raw_vol = _safe_int(last.get("Volume"))
            if raw_vol is not None:
                volume_lots = raw_vol if sym.startswith("^") else round(raw_vol / 1000)
            last_date = hist.index[-1].strftime("%Y-%m-%d")
            if len(hist) >= 2:
                prev_close = _safe_float(hist.iloc[-2].get("Close"))

    change = change_pct = None
    if price is not None and prev_close is not None and prev_close != 0:
        change = round(price - prev_close, 2)
        change_pct = round(((price - prev_close) / prev_close) * 100, 2)

    return {
        "symbol": sym,
        "code": _bare_code(sym),
        "name": custom_name or TW_STOCK_NAMES.get(sym, sym),
        "exchange": "上櫃" if sym.endswith(".TWO") else "上市",
        "price": round(price, 2) if price is not None else None,
        "previousClose": round(prev_close, 2) if prev_close is not None else None,
        "open": round(open_p, 2) if open_p is not None else None,
        "dayHigh": round(high_p, 2) if high_p is not None else None,
        "dayLow": round(low_p, 2) if low_p is not None else None,
        "upLimit": None,
        "downLimit": None,
        "change": change,
        "changePercent": change_pct,
        "volume": volume_lots,
        "bids": [],
        "asks": [],
        "lastDate": last_date,
        "tradeTime": None,
        "source": "Yahoo",
    }


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/market-indices")
def get_market_indices() -> dict[str, Any]:
    cached = _get_cache("tw_indices", INDICES_TTL)
    if cached is not None:
        return cached

    symbols = [m["symbol"] for m in MAJOR_INDICES]
    mis_data = _fetch_twse_mis_batch(symbols)

    indices: list[dict[str, Any]] = []
    for meta in MAJOR_INDICES:
        sym = meta["symbol"]
        q = mis_data.get(sym)
        if not q or q.get("price") is None:
            q = _fetch_yf_fallback_quote(sym, custom_name=meta["shortName"])
        q["name"] = meta["shortName"]
        q["fullName"] = meta["name"]
        indices.append(q)

    payload = {"indices": indices, "updatedAt": int(time.time() * 1000)}
    _set_cache("tw_indices", payload)
    return payload


@app.get("/api/quotes")
def get_quotes(symbols: str = Query(..., description="Comma-separated Taiwan ticker symbols")) -> dict[str, Any]:
    raw = [s.strip().upper() for s in symbols.split(",") if s.strip()]
    seen: set[str] = set()
    unique: list[str] = []
    for s in raw:
        if s not in seen:
            seen.add(s)
            unique.append(s)

    if not unique:
        return {"quotes": [], "updatedAt": int(time.time() * 1000)}

    cache_key = f"tw_quotes:{','.join(unique)}"
    cached = _get_cache(cache_key, QUOTE_TTL)
    if cached is not None:
        return cached

    mis_map = _fetch_twse_mis_batch(unique)

    missing = [s for s in unique if s not in mis_map or mis_map[s].get("price") is None]
    if missing:
        with ThreadPoolExecutor(max_workers=min(6, len(missing))) as pool:
            for sym, q in zip(missing, pool.map(_fetch_yf_fallback_quote, missing)):
                mis_map[sym] = q

    quotes = [mis_map[s] for s in unique if s in mis_map]
    payload = {"quotes": quotes, "updatedAt": int(time.time() * 1000)}
    _set_cache(cache_key, payload)
    return payload


RANGE_LOOKBACK_MAP: dict[str, tuple[str, int]] = {
    "1mo": ("6mo", 23),
    "3mo": ("1y", 66),
    "6mo": ("1y", 130),
    "1y": ("2y", 255),
    "2y": ("5y", 505),
}


def _compute_rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0, float("nan"))
    return 100 - (100 / (1 + rs))


@app.get("/api/history/{symbol}")
def get_history(
    symbol: str,
    range: str = Query("3mo", pattern="^(1mo|3mo|6mo|1y|2y)$"),
) -> dict[str, Any]:
    sym = symbol.strip().upper()
    cache_key = f"tw_history:{sym}:{range}"
    cached = _get_cache(cache_key, HISTORY_TTL)
    if cached is not None:
        return cached

    fetch_period, display_bars = RANGE_LOOKBACK_MAP.get(range, ("1y", 66))

    # Try symbol directly; if .TW fails for an OTC stock, try .TWO
    df = yf.Ticker(sym).history(period=fetch_period, interval="1d", auto_adjust=False)
    if (df is None or df.empty) and sym.endswith(".TW"):
        alt = f"{sym[:-3]}.TWO"
        df = yf.Ticker(alt).history(period=fetch_period, interval="1d", auto_adjust=False)

    if df is None or df.empty:
        raise HTTPException(status_code=404, detail=f"找不到 {sym} 的歷史 K 線資料")

    df = df.dropna(subset=["Open", "High", "Low", "Close"]).copy()
    if df.empty:
        raise HTTPException(status_code=404, detail=f"找不到 {sym} 的有效歷史資料")

    close = df["Close"]
    # Moving Averages
    df["MA5"] = close.rolling(window=5).mean()
    df["MA20"] = close.rolling(window=20).mean()
    df["MA60"] = close.rolling(window=60).mean()

    # Bollinger Bands (20, 2)
    bb_std = close.rolling(window=20).std()
    df["BB_UPPER"] = df["MA20"] + 2 * bb_std
    df["BB_LOWER"] = df["MA20"] - 2 * bb_std

    # RSI (14)
    df["RSI14"] = _compute_rsi(close, 14)

    # MACD (12, 26, 9)
    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    df["MACD_DIF"] = ema12 - ema26
    df["MACD_DEA"] = df["MACD_DIF"].ewm(span=9, adjust=False).mean()
    df["MACD_HIST"] = df["MACD_DIF"] - df["MACD_DEA"]

    df_view = df.tail(display_bars)
    is_index = sym.startswith("^")

    candles: list[dict[str, Any]] = []
    volumes: list[dict[str, Any]] = []
    ma5: list[dict[str, Any]] = []
    ma20: list[dict[str, Any]] = []
    ma60: list[dict[str, Any]] = []
    bb_upper: list[dict[str, Any]] = []
    bb_lower: list[dict[str, Any]] = []
    rsi14: list[dict[str, Any]] = []
    macd_dif: list[dict[str, Any]] = []
    macd_dea: list[dict[str, Any]] = []
    macd_hist: list[dict[str, Any]] = []

    for idx, row in df_view.iterrows():
        d = idx.strftime("%Y-%m-%d")
        o = _safe_float(row["Open"])
        h = _safe_float(row["High"])
        l = _safe_float(row["Low"])
        c = _safe_float(row["Close"])
        v = _safe_int(row.get("Volume")) or 0
        if None in (o, h, l, c):
            continue

        candles.append({"time": d, "open": round(o, 2), "high": round(h, 2), "low": round(l, 2), "close": round(c, 2)})
        volumes.append({"time": d, "value": v if is_index else round(v / 1000), "isUp": c >= o})

        for col, target in (
            ("MA5", ma5),
            ("MA20", ma20),
            ("MA60", ma60),
            ("BB_UPPER", bb_upper),
            ("BB_LOWER", bb_lower),
            ("RSI14", rsi14),
            ("MACD_DIF", macd_dif),
            ("MACD_DEA", macd_dea),
            ("MACD_HIST", macd_hist),
        ):
            val = _safe_float(row[col])
            if val is not None:
                target.append({"time": d, "value": round(val, 2)})

    payload = {
        "symbol": sym,
        "range": range,
        "candles": candles,
        "volumes": volumes,
        "ma5": ma5,
        "ma20": ma20,
        "ma60": ma60,
        "bbUpper": bb_upper,
        "bbLower": bb_lower,
        "rsi14": rsi14,
        "macdDif": macd_dif,
        "macdDea": macd_dea,
        "macdHist": macd_hist,
    }
    _set_cache(cache_key, payload)
    return payload


def _load_tdcc_index() -> dict[str, list[dict[str, Any]]]:
    """Fetch official TDCC weekly shareholding distribution for all TW stocks and index by stock code."""
    cached = _get_cache("tdcc_all", TDCC_TTL)
    if cached is not None:
        return cached

    indexed: dict[str, list[dict[str, Any]]] = {}
    try:
        with httpx.Client(timeout=20.0) as client:
            resp = client.get("https://openapi.tdcc.com.tw/v1/opendata/1-5")
            if resp.status_code == 200:
                rows = resp.json()
                for r in rows:
                    code = str(r.get("證券代號", "")).strip()
                    if not code:
                        continue
                    indexed.setdefault(code, []).append(r)
        if indexed:
            _set_cache("tdcc_all", indexed)
    except Exception:
        pass
    return indexed


def _parse_whale_distribution(code: str) -> dict[str, Any] | None:
    tdcc = _load_tdcc_index()
    rows = tdcc.get(code)
    if not rows:
        return None

    date_str = None
    total_holders = 0
    over_400_pct = 0.0
    over_1000_pct = 0.0
    under_10_pct = 0.0

    # Group into 6 readable tiers
    tier_buckets = {
        "1~10張 (散戶)": {"levels": {1, 2, 3, 4, 5}, "holders": 0, "pct": 0.0},
        "10~50張": {"levels": {6, 7, 8}, "holders": 0, "pct": 0.0},
        "50~100張": {"levels": {9}, "holders": 0, "pct": 0.0},
        "100~400張 (中實戶)": {"levels": {10, 11}, "holders": 0, "pct": 0.0},
        "400~1000張 (大戶)": {"levels": {12, 13, 14}, "holders": 0, "pct": 0.0},
        "1000張以上 (超大戶)": {"levels": {15}, "holders": 0, "pct": 0.0},
    }

    for r in rows:
        if date_str is None:
            raw_d = r.get("資料日期") or r.get("\ufeff資料日期") or ""
            if len(raw_d) == 8:
                date_str = f"{raw_d[:4]}-{raw_d[4:6]}-{raw_d[6:8]}"

        lvl = _safe_int(r.get("持股分級"))
        holders = _safe_int(r.get("人數")) or 0
        pct = _safe_float(r.get("占集保庫存數比例%")) or 0.0

        if lvl == 17:
            total_holders = holders
            continue
        if lvl is None:
            continue

        if lvl in (1, 2, 3, 4, 5):
            under_10_pct += pct
        if lvl >= 12 and lvl <= 15:
            over_400_pct += pct
        if lvl == 15:
            over_1000_pct += pct

        for bucket in tier_buckets.values():
            if lvl in bucket["levels"]:
                bucket["holders"] += holders
                bucket["pct"] += pct

    tiers = [
        {"label": label, "holders": b["holders"], "pct": round(b["pct"], 2)}
        for label, b in tier_buckets.items()
    ]

    return {
        "date": date_str,
        "totalShareholders": total_holders,
        "over400Pct": round(over_400_pct, 2),
        "over1000Pct": round(over_1000_pct, 2),
        "under10Pct": round(under_10_pct, 2),
        "tiers": tiers,
    }


@app.get("/api/chips/{symbol}")
def get_chips(symbol: str) -> dict[str, Any]:
    sym = symbol.strip().upper()
    if sym.startswith("^"):
        return {
            "symbol": sym,
            "supported": False,
            "message": "大盤指數無個股籌碼資料，請選擇個股查看三大法人、融資融券與大戶持股。",
            "institutional": [],
            "margin": [],
            "whale": None,
        }

    code = _bare_code(sym)
    cache_key = f"tw_chips:{code}"
    cached = _get_cache(cache_key, CHIPS_TTL)
    if cached is not None:
        return cached

    start_date = (datetime.now() - timedelta(days=50)).strftime("%Y-%m-%d")
    base_params: dict[str, str] = {"data_id": code, "start_date": start_date}
    if FINMIND_TOKEN:
        base_params["token"] = FINMIND_TOKEN

    def fetch_finmind(dataset: str) -> list[dict[str, Any]]:
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.get(
                    "https://api.finmindtrade.com/api/v4/data",
                    params={**base_params, "dataset": dataset},
                )
                if resp.status_code == 200:
                    return resp.json().get("data", [])
        except Exception:
            pass
        return []

    with ThreadPoolExecutor(max_workers=3) as pool:
        f_inst = pool.submit(fetch_finmind, "TaiwanStockInstitutionalInvestorsBuySell")
        f_margin = pool.submit(fetch_finmind, "TaiwanStockMarginPurchaseShortSale")
        f_whale = pool.submit(_parse_whale_distribution, code)

        raw_inst = f_inst.result()
        raw_margin = f_margin.result()
        whale = f_whale.result()

    # Aggregate institutional investors per date (in 張 / lots)
    inst_by_date: dict[str, dict[str, float]] = {}
    for row in raw_inst:
        d = row.get("date")
        if not d:
            continue
        net_lots = ((_safe_float(row.get("buy")) or 0) - (_safe_float(row.get("sell")) or 0)) / 1000.0
        bucket = inst_by_date.setdefault(d, {"foreign": 0.0, "trust": 0.0, "dealer": 0.0})
        name = row.get("name", "")
        if "Foreign" in name:
            bucket["foreign"] += net_lots
        elif "Investment_Trust" in name:
            bucket["trust"] += net_lots
        elif "Dealer" in name:
            bucket["dealer"] += net_lots

    institutional = []
    for d in sorted(inst_by_date.keys())[-20:]:
        b = inst_by_date[d]
        f_net = round(b["foreign"])
        t_net = round(b["trust"])
        d_net = round(b["dealer"])
        institutional.append(
            {
                "date": d,
                "foreign": f_net,
                "trust": t_net,
                "dealer": d_net,
                "total": f_net + t_net + d_net,
            }
        )

    # Margin & Short Sale (already in 張 / lots)
    margin = []
    for row in raw_margin[-20:]:
        d = row.get("date")
        if not d:
            continue
        m_today = _safe_int(row.get("MarginPurchaseTodayBalance")) or 0
        m_yest = _safe_int(row.get("MarginPurchaseYesterdayBalance")) or 0
        s_today = _safe_int(row.get("ShortSaleTodayBalance")) or 0
        s_yest = _safe_int(row.get("ShortSaleYesterdayBalance")) or 0
        ratio = round((s_today / m_today) * 100, 2) if m_today > 0 else 0.0
        margin.append(
            {
                "date": d,
                "marginBalance": m_today,
                "marginChange": m_today - m_yest,
                "shortBalance": s_today,
                "shortChange": s_today - s_yest,
                "shortRatio": ratio,
            }
        )

    payload = {
        "symbol": sym,
        "code": code,
        "supported": True,
        "institutional": institutional,
        "margin": margin,
        "whale": whale,
    }
    _set_cache(cache_key, payload)
    return payload


@app.get("/api/search")
async def search_stocks(q: str = Query(..., min_length=1)) -> dict[str, Any]:
    query = q.strip()
    upper = query.upper()
    results: list[dict[str, str]] = []
    seen: set[str] = set()

    # 1. Local dictionary match (supports Chinese & stock codes)
    for sym, name in TW_STOCK_NAMES.items():
        if upper in sym.upper() or query in name:
            if sym not in seen:
                seen.add(sym)
                results.append(
                    {
                        "symbol": sym,
                        "code": _bare_code(sym),
                        "name": name,
                        "exchange": "上櫃" if sym.endswith(".TWO") else "上市",
                    }
                )

    # 2. Direct 4-6 char Taiwan stock code (e.g. 2330, 00878, 00679B)
    if len(upper) >= 4 and upper[:4].isdigit() and not upper.endswith((".TW", ".TWO")):
        tw_sym = f"{upper}.TW"
        two_sym = f"{upper}.TWO"
        if tw_sym not in seen:
            seen.add(tw_sym)
            results.insert(
                0,
                {
                    "symbol": tw_sym,
                    "code": upper,
                    "name": TW_STOCK_NAMES.get(tw_sym, f"台股上市 {upper}"),
                    "exchange": "上市",
                },
            )
        if two_sym not in seen:
            seen.add(two_sym)
            results.append(
                {
                    "symbol": two_sym,
                    "code": upper,
                    "name": TW_STOCK_NAMES.get(two_sym, f"台股上櫃 {upper}"),
                    "exchange": "上櫃",
                },
            )

    # 3. Yahoo Finance autocomplete filtered to Taiwan tickers (.TW / .TWO)
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(
                "https://query2.finance.yahoo.com/v1/finance/search",
                params={"q": query, "quotesCount": 10, "newsCount": 0},
                headers={"User-Agent": "Mozilla/5.0"},
            )
            if resp.status_code == 200:
                for item in resp.json().get("quotes", []):
                    sym = item.get("symbol", "").upper()
                    if not (sym.endswith(".TW") or sym.endswith(".TWO")):
                        continue
                    if sym not in seen:
                        seen.add(sym)
                        results.append(
                            {
                                "symbol": sym,
                                "code": _bare_code(sym),
                                "name": TW_STOCK_NAMES.get(
                                    sym,
                                    item.get("shortname") or item.get("longname") or sym,
                                ),
                                "exchange": "上櫃" if sym.endswith(".TWO") else "上市",
                            }
                        )
    except Exception:
        pass

    return {"results": results[:10]}


# Serve built React frontend in single-port mode
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        file_path = FRONTEND_DIST / full_path
        if full_path and file_path.is_file():
            return FileResponse(file_path)
        return FileResponse(FRONTEND_DIST / "index.html")
