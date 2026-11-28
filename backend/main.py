from __future__ import annotations

import math
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pandas as pd
import yfinance as yf
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

TW_TZ = timezone(timedelta(hours=8))

app = FastAPI(title="StockPulse TW API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

FINMIND_TOKEN = os.getenv("FINMIND_TOKEN", "").strip()
WATCHLIST_FILE = Path(
    os.getenv(
        "WATCHLIST_FILE",
        str(Path(__file__).resolve().parent / "data" / "watchlist.json"),
    )
)
UPSTASH_URL = os.getenv("UPSTASH_REDIS_REST_URL", "").strip().rstrip("/")
UPSTASH_TOKEN = os.getenv("UPSTASH_REDIS_REST_TOKEN", "").strip()
UPSTASH_WATCHLIST_KEY = os.getenv("UPSTASH_WATCHLIST_KEY", "stockpulse:watchlist_v1").strip()

DEFAULT_WATCHLIST_GROUPS: list[dict[str, Any]] = [
    {
        "id": "semi",
        "name": "權值半導體",
        "symbols": ["2330.TW", "2454.TW", "2317.TW", "2308.TW", "3711.TW", "2303.TW"],
    },
    {
        "id": "etf",
        "name": "高股息 / ETF",
        "symbols": ["0050.TW", "0056.TW", "00878.TW", "00919.TW", "006208.TW"],
    },
    {
        "id": "fin",
        "name": "金融 / 航運",
        "symbols": ["2881.TW", "2882.TW", "2891.TW", "2603.TW"],
    },
]

# In-memory TTL caches
_cache: dict[str, tuple[float, Any]] = {}
QUOTE_TTL = 10  # 10s for real-time TWSE MIS quotes
INDICES_TTL = 10
INTRADAY_TTL = 15  # 15s for 1D intraday 1-min chart
HISTORY_TTL = 180
CHIPS_TTL = 7200  # 2 hours (updated once daily after market close)
TDCC_TTL = 21600  # 6 hours (updated weekly on Fridays)
SCREENER_TTL = 3600  # 1 hour (daily post-close full-market TWSE screener)
LIVE_SCREENER_TTL = 25  # 25s cache for intraday live screener (gentle on TWSE MIS)
_last_live_screener_snapshot: dict[str, Any] | None = None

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


class WatchlistGroupModel(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=64)
    symbols: list[str] = Field(default_factory=list)


class WatchlistPayload(BaseModel):
    groups: list[WatchlistGroupModel] = Field(..., min_length=1)


def _read_watchlist_storage() -> tuple[list[dict[str, Any]] | None, str]:
    import json

    if UPSTASH_URL and UPSTASH_TOKEN:
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.get(
                    f"{UPSTASH_URL}/get/{UPSTASH_WATCHLIST_KEY}",
                    headers={"Authorization": f"Bearer {UPSTASH_TOKEN}"},
                )
                if resp.status_code == 200:
                    raw = resp.json().get("result")
                    if raw:
                        parsed = json.loads(raw)
                        if isinstance(parsed, list) and parsed:
                            return parsed, "upstash"
        except Exception:
            pass
        return None, "upstash"

    if WATCHLIST_FILE.exists():
        try:
            parsed = json.loads(WATCHLIST_FILE.read_text(encoding="utf-8"))
            if isinstance(parsed, dict) and isinstance(parsed.get("groups"), list) and parsed["groups"]:
                return parsed["groups"], "file"
            if isinstance(parsed, list) and parsed:
                return parsed, "file"
        except Exception:
            pass
    return None, "file"


def _write_watchlist_storage(groups: list[dict[str, Any]]) -> str:
    import json

    if UPSTASH_URL and UPSTASH_TOKEN:
        with httpx.Client(timeout=5.0) as client:
            resp = client.post(
                f"{UPSTASH_URL}/set/{UPSTASH_WATCHLIST_KEY}",
                headers={"Authorization": f"Bearer {UPSTASH_TOKEN}"},
                content=json.dumps(groups, ensure_ascii=False),
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail="雲端自選股寫入失敗")
        return "upstash"

    WATCHLIST_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = WATCHLIST_FILE.with_suffix(".json.tmp")
    payload = {"updatedAt": int(time.time() * 1000), "groups": groups}
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(WATCHLIST_FILE)
    return "file"


@app.get("/api/watchlist")
def get_watchlist() -> dict[str, Any]:
    stored, storage = _read_watchlist_storage()
    if stored is not None:
        return {"groups": stored, "exists": True, "storage": storage}
    return {"groups": DEFAULT_WATCHLIST_GROUPS, "exists": False, "storage": storage}


@app.put("/api/watchlist")
def save_watchlist(body: WatchlistPayload) -> dict[str, Any]:
    cleaned: list[dict[str, Any]] = []
    for g in body.groups:
        seen: set[str] = set()
        syms: list[str] = []
        for s in g.symbols:
            u = s.strip().upper()
            if u and u not in seen:
                seen.add(u)
                syms.append(u)
        cleaned.append({"id": g.id.strip(), "name": g.name.strip(), "symbols": syms})

    storage = _write_watchlist_storage(cleaned)
    return {"groups": cleaned, "exists": True, "storage": storage, "updatedAt": int(time.time() * 1000)}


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


RANGE_INITIAL_BARS: dict[str, int] = {
    "1mo": 23,
    "3mo": 66,
    "6mo": 130,
    "1y": 255,
    "2y": 505,
}


def _compute_rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0, float("nan"))
    return 100 - (100 / (1 + rs))


def _build_intraday_history(sym: str) -> dict[str, Any]:
    """Fetch 09:00-13:30 1-minute intraday bars + VWAP + previous close, merged with latest TWSE MIS quote."""
    cache_key = f"tw_history:{sym}:1d"
    cached = _get_cache(cache_key, INTRADAY_TTL)
    if cached is not None:
        return cached

    def _fetch_1m(ticker_sym: str) -> tuple[pd.DataFrame, yf.Ticker]:
        tk = yf.Ticker(ticker_sym)
        frame = tk.history(period="1d", interval="1m", auto_adjust=False)
        if frame is None or frame.empty:
            frame = tk.history(period="5d", interval="1m", auto_adjust=False)
        return frame, tk

    df, tk = _fetch_1m(sym)
    if (df is None or df.empty) and sym.endswith(".TW"):
        alt = f"{sym[:-3]}.TWO"
        df, tk = _fetch_1m(alt)

    if df is None or df.empty:
        raise HTTPException(status_code=404, detail=f"找不到 {sym} 的當日分時資料")

    df = df.dropna(subset=["Open", "High", "Low", "Close"]).copy()
    if df.empty:
        raise HTTPException(status_code=404, detail=f"找不到 {sym} 的有效分時資料")

    # Convert timestamps to Taiwan time (UTC+8) and keep the latest trading session
    if df.index.tz is None:
        df.index = df.index.tz_localize(TW_TZ)
    else:
        df.index = df.index.tz_convert(TW_TZ)

    latest_date = df.index[-1].date()
    df = df[df.index.date == latest_date].copy()
    session_date = latest_date.strftime("%Y-%m-%d")

    session_start_dt = datetime(latest_date.year, latest_date.month, latest_date.day, 9, 0, 0, tzinfo=TW_TZ)
    session_end_dt = datetime(latest_date.year, latest_date.month, latest_date.day, 13, 30, 0, tzinfo=TW_TZ)
    session_start = int(session_start_dt.timestamp())
    session_end = int(session_end_dt.timestamp())

    # Fetch TWSE MIS quote for accurate previousClose and latest intraday/closing print
    mis_quote = _fetch_twse_mis_batch([sym]).get(sym)
    prev_close: float | None = mis_quote.get("previousClose") if mis_quote else None
    if prev_close is None:
        try:
            fi = tk.fast_info
            prev_close = _safe_float(fi.get("previous_close") if hasattr(fi, "get") else getattr(fi, "previous_close", None))
        except Exception:
            prev_close = None
    if prev_close is None:
        try:
            daily_df = tk.history(period="5d", interval="1d", auto_adjust=False)
            if daily_df is not None and len(daily_df) >= 2:
                prev_close = _safe_float(daily_df.iloc[-2].get("Close"))
        except Exception:
            prev_close = None

    is_index = sym.startswith("^")

    # Build normalized minute bars keyed by epoch seconds
    bars_by_ts: dict[int, dict[str, Any]] = {}
    for idx, row in df.iterrows():
        dt = idx.to_pydatetime().replace(second=0, microsecond=0)
        ts = int(dt.timestamp())
        if ts < session_start or ts > session_end:
            continue
        o = _safe_float(row["Open"])
        h = _safe_float(row["High"])
        l = _safe_float(row["Low"])
        c = _safe_float(row["Close"])
        v = _safe_int(row.get("Volume")) or 0
        if None in (o, h, l, c):
            continue
        bars_by_ts[ts] = {"open": o, "high": h, "low": l, "close": c, "vol_raw": max(0, v)}

    # Merge latest TWSE MIS print if it belongs to the same trading date (captures live tick & 13:30 close auction)
    if mis_quote and mis_quote.get("lastDate") == session_date and mis_quote.get("price") is not None and bars_by_ts:
        mis_price = float(mis_quote["price"])
        trade_time_str = mis_quote.get("tradeTime") or ""
        parts = trade_time_str.split(":")
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            hh, mm = int(parts[0]), int(parts[1])
            mis_dt = datetime(latest_date.year, latest_date.month, latest_date.day, hh, mm, 0, tzinfo=TW_TZ)
            mis_ts = max(session_start, min(session_end, int(mis_dt.timestamp())))
            last_ts = max(bars_by_ts.keys())
            if mis_ts > last_ts:
                last_close = bars_by_ts[last_ts]["close"]
                bars_by_ts[mis_ts] = {
                    "open": last_close,
                    "high": max(last_close, mis_price),
                    "low": min(last_close, mis_price),
                    "close": mis_price,
                    "vol_raw": 0,
                }
            elif mis_ts == last_ts:
                cur = bars_by_ts[last_ts]
                cur["close"] = mis_price
                cur["high"] = max(cur["high"], mis_price)
                cur["low"] = min(cur["low"], mis_price)

    sorted_ts = sorted(bars_by_ts.keys())
    if not sorted_ts:
        raise HTTPException(status_code=404, detail=f"找不到 {sym} 盤中時段 (09:00–13:30) 資料")

    close_series = pd.Series([bars_by_ts[t]["close"] for t in sorted_ts], index=sorted_ts, dtype="float64")
    ma5_s = close_series.rolling(window=5).mean()
    ma20_s = close_series.rolling(window=20).mean()
    ma60_s = close_series.rolling(window=60).mean()
    bb_std = close_series.rolling(window=20).std()
    bb_u_s = ma20_s + 2 * bb_std
    bb_l_s = ma20_s - 2 * bb_std
    rsi14_s = _compute_rsi(close_series, 14)
    ema12 = close_series.ewm(span=12, adjust=False).mean()
    ema26 = close_series.ewm(span=26, adjust=False).mean()
    macd_dif_s = ema12 - ema26
    macd_dea_s = macd_dif_s.ewm(span=9, adjust=False).mean()
    macd_hist_s = macd_dif_s - macd_dea_s

    candles: list[dict[str, Any]] = []
    volumes: list[dict[str, Any]] = []
    vwap: list[dict[str, Any]] = []
    ma5: list[dict[str, Any]] = []
    ma20: list[dict[str, Any]] = []
    ma60: list[dict[str, Any]] = []
    bb_upper: list[dict[str, Any]] = []
    bb_lower: list[dict[str, Any]] = []
    rsi14: list[dict[str, Any]] = []
    macd_dif: list[dict[str, Any]] = []
    macd_dea: list[dict[str, Any]] = []
    macd_hist: list[dict[str, Any]] = []

    cum_pv = 0.0
    cum_vol = 0.0
    prev_bar_close = prev_close

    for ts in sorted_ts:
        b = bars_by_ts[ts]
        o, h, l, c, v_raw = b["open"], b["high"], b["low"], b["close"], b["vol_raw"]
        candles.append(
            {"time": ts, "open": round(o, 2), "high": round(h, 2), "low": round(l, 2), "close": round(c, 2)}
        )
        bar_is_up = (c >= prev_bar_close) if prev_bar_close is not None else (c >= o)
        prev_bar_close = c
        volumes.append(
            {"time": ts, "value": v_raw if is_index else round(v_raw / 1000), "isUp": bar_is_up}
        )

        if v_raw > 0:
            typical = (h + l + c) / 3.0
            cum_pv += typical * v_raw
            cum_vol += v_raw
        if cum_vol > 0:
            vwap.append({"time": ts, "value": round(cum_pv / cum_vol, 2)})

        for series, target in (
            (ma5_s, ma5),
            (ma20_s, ma20),
            (ma60_s, ma60),
            (bb_u_s, bb_upper),
            (bb_l_s, bb_lower),
            (rsi14_s, rsi14),
            (macd_dif_s, macd_dif),
            (macd_dea_s, macd_dea),
            (macd_hist_s, macd_hist),
        ):
            val = _safe_float(series.loc[ts])
            if val is not None:
                target.append({"time": ts, "value": round(val, 2)})

    payload = {
        "symbol": sym,
        "range": "1d",
        "isIntraday": True,
        "sessionDate": session_date,
        "sessionStart": session_start,
        "sessionEnd": session_end,
        "previousClose": round(prev_close, 2) if prev_close is not None else None,
        "candles": candles,
        "volumes": volumes,
        "vwap": vwap,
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


@app.get("/api/history/{symbol}")
def get_history(
    symbol: str,
    range: str = Query("3mo", pattern="^(1d|1mo|3mo|6mo|1y|2y)$"),
) -> dict[str, Any]:
    sym = symbol.strip().upper()
    if range == "1d":
        return _build_intraday_history(sym)

    initial_bars = RANGE_INITIAL_BARS.get(range, 66)
    base_cache_key = f"tw_daily_5y:{sym}"
    base = _get_cache(base_cache_key, HISTORY_TTL)
    if base is not None:
        return {**base, "range": range, "initialBars": initial_bars}

    # Fetch up to 5 years of daily history so zooming out / panning left reveals older bars seamlessly
    df = yf.Ticker(sym).history(period="5y", interval="1d", auto_adjust=False)
    if (df is None or df.empty) and sym.endswith(".TW"):
        alt = f"{sym[:-3]}.TWO"
        df = yf.Ticker(alt).history(period="5y", interval="1d", auto_adjust=False)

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

    df_view = df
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

    base_payload = {
        "symbol": sym,
        "isIntraday": False,
        "sessionDate": None,
        "sessionStart": None,
        "sessionEnd": None,
        "previousClose": None,
        "candles": candles,
        "volumes": volumes,
        "vwap": [],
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
    _set_cache(base_cache_key, base_payload)
    return {**base_payload, "range": range, "initialBars": initial_bars}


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


def _parse_twse_num(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).replace(",", "").strip()
    if not s or s in ("--", "-", "X", "除息", "除權"):
        return None
    return _safe_float(s)


def _fetch_twse_day_bundle(date_str: str) -> tuple[str, dict[str, dict[str, Any]], dict[str, dict[str, Any]]] | None:
    """Fetch both TWSE T86 (institutional) and MI_INDEX (daily OHLCV) for a single YYYYMMDD trading day."""
    headers = {"User-Agent": "Mozilla/5.0"}
    try:
        with httpx.Client(timeout=10.0, headers=headers) as client:
            r_t86 = client.get(
                "https://www.twse.com.tw/rwd/zh/fund/T86",
                params={"response": "json", "date": date_str, "selectType": "ALLBUT0999"},
            )
            if r_t86.status_code != 200:
                return None
            d_t86 = r_t86.json()
            if d_t86.get("stat") != "OK" or not d_t86.get("data"):
                return None

            r_mi = client.get(
                "https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX",
                params={"response": "json", "date": date_str, "type": "ALLBUT0999"},
            )
            if r_mi.status_code != 200:
                return None
            d_mi = r_mi.json()
            if d_mi.get("stat") != "OK":
                return None

            mi_rows: list[list[Any]] = []
            for tbl in d_mi.get("tables", []):
                title = str(tbl.get("title", ""))
                fields = tbl.get("fields", [])
                if "每日收盤行情" in title and "收盤價" in fields:
                    mi_rows = tbl.get("data", [])
                    break
            if not mi_rows:
                return None

            t86_map: dict[str, dict[str, Any]] = {}
            for row in d_t86.get("data", []):
                if len(row) < 19:
                    continue
                code = str(row[0]).strip()
                if not code:
                    continue
                f1 = _parse_twse_num(row[4]) or 0.0
                f2 = _parse_twse_num(row[7]) or 0.0
                trust = _parse_twse_num(row[10]) or 0.0
                dealer = _parse_twse_num(row[11]) or 0.0
                total = _parse_twse_num(row[18]) or 0.0
                t86_map[code] = {
                    "name": str(row[1]).strip(),
                    "foreign": round((f1 + f2) / 1000.0),
                    "trust": round(trust / 1000.0),
                    "dealer": round(dealer / 1000.0),
                    "total": round(total / 1000.0),
                }

            mi_map: dict[str, dict[str, Any]] = {}
            for row in mi_rows:
                if len(row) < 11:
                    continue
                code = str(row[0]).strip()
                if not code:
                    continue
                vol_shares = _parse_twse_num(row[2]) or 0.0
                trade_value_ntd = _parse_twse_num(row[4]) or 0.0
                close_p = _parse_twse_num(row[8])
                sign_raw = str(row[9])
                diff_abs = _parse_twse_num(row[10]) or 0.0
                if "-" in sign_raw:
                    signed_change = -diff_abs
                elif "+" in sign_raw:
                    signed_change = diff_abs
                else:
                    signed_change = 0.0

                change_pct = None
                if close_p is not None:
                    prev_c = close_p - signed_change
                    if prev_c > 0:
                        change_pct = round((signed_change / prev_c) * 100.0, 2)

                mi_map[code] = {
                    "name": str(row[1]).strip(),
                    "volume": round(vol_shares / 1000.0),  # lots (張)
                    "tradeValue": round(trade_value_ntd / 1e8, 2),  # 億元
                    "close": round(close_p, 2) if close_p is not None else None,
                    "change": round(signed_change, 2),
                    "changePercent": change_pct,
                }

            formatted = f"{date_str[:4]}-{date_str[4:6]}-{date_str[6:8]}"
            return formatted, t86_map, mi_map
    except Exception:
        return None


def _load_bwibbu_map() -> dict[str, dict[str, float | None]]:
    """Fetch official TWSE daily PE ratio, Dividend Yield %, and PB ratio for all listed stocks."""
    cached = _get_cache("tw_bwibbu_all", SCREENER_TTL)
    if cached is not None:
        return cached

    result: dict[str, dict[str, float | None]] = {}
    try:
        with httpx.Client(timeout=10.0, headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = client.get("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL")
            if resp.status_code == 200:
                for row in resp.json():
                    code = str(row.get("Code", "")).strip()
                    if not code:
                        continue
                    result[code] = {
                        "pe": _parse_twse_num(row.get("PEratio")),
                        "dividendYield": _parse_twse_num(row.get("DividendYield")),
                        "pb": _parse_twse_num(row.get("PBratio")),
                    }
        if result:
            _set_cache("tw_bwibbu_all", result)
    except Exception:
        pass
    return result


def _load_tdcc_over400_map() -> dict[str, float]:
    """Compute >=400 lots whale shareholding % for all stocks from cached TDCC open data."""
    cached = _get_cache("tdcc_over400_map", TDCC_TTL)
    if cached is not None:
        return cached

    tdcc = _load_tdcc_index()
    over400_map: dict[str, float] = {}
    for code, rows in tdcc.items():
        pct_sum = 0.0
        for r in rows:
            lvl = _safe_int(r.get("持股分級"))
            if lvl is not None and 12 <= lvl <= 15:
                pct_sum += _safe_float(r.get("占集保庫存數比例%")) or 0.0
        if pct_sum > 0:
            over400_map[code] = round(pct_sum, 1)

    if over400_map:
        _set_cache("tdcc_over400_map", over400_map)
    return over400_map


def _fetch_taiex_5d_return() -> float | None:
    """Compute TAIEX (^TWII) 5-trading-day return % for Relative Strength (RS) comparison."""
    try:
        df = yf.Ticker("^TWII").history(period="1mo", interval="1d", auto_adjust=False)
        if df is not None and len(df) >= 6:
            c_now = _safe_float(df.iloc[-1].get("Close"))
            c_prev = _safe_float(df.iloc[-6].get("Close"))
            if c_now is not None and c_prev is not None and c_prev > 0:
                return round(((c_now - c_prev) / c_prev) * 100.0, 2)
    except Exception:
        pass
    return None


def _load_screener_universe(force_refresh: bool = False) -> dict[str, Any]:
    """Fetch last 6 TWSE trading days + BWIBBU valuation + TDCC whale % for full-market screening."""
    if not force_refresh:
        cached = _get_cache("tw_screener_universe", SCREENER_TTL)
        if cached is not None:
            return cached

    today = datetime.now(TW_TZ).date()
    candidates: list[str] = []
    cur = today
    while len(candidates) < 12:
        if cur.weekday() < 5:
            candidates.append(cur.strftime("%Y%m%d"))
        cur -= timedelta(days=1)

    valid_days: list[tuple[str, dict[str, dict[str, Any]], dict[str, dict[str, Any]]]] = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_bwibbu = pool.submit(_load_bwibbu_map)
        f_whale = pool.submit(_load_tdcc_over400_map)
        f_mkt = pool.submit(_fetch_taiex_5d_return)

        for res in pool.map(_fetch_twse_day_bundle, candidates[:8]):
            if res is not None:
                valid_days.append(res)
        if len(valid_days) < 6:
            for res in pool.map(_fetch_twse_day_bundle, candidates[8:]):
                if res is not None:
                    valid_days.append(res)

        bwibbu_map = f_bwibbu.result()
        whale_map = f_whale.result()
        market_ret_5d = f_mkt.result()

    valid_days.sort(key=lambda x: x[0], reverse=True)
    valid_days = valid_days[:6]

    if not valid_days:
        raise HTTPException(status_code=503, detail="目前無法取得證交所全市場法人與價量資料，請稍後再試")

    trading_dates = [d[0] for d in valid_days]
    as_of_date = trading_dates[0]
    latest_t86 = valid_days[0][1]
    latest_mi = valid_days[0][2]
    oldest_mi = valid_days[-1][2] if len(valid_days) >= 2 else {}

    items: list[dict[str, Any]] = []
    for code, mi in latest_mi.items():
        if mi["close"] is None:
            continue
        symbol = f"{code}.TW"
        name = TW_STOCK_NAMES.get(symbol) or mi["name"] or code
        is_etf = code.startswith("00")
        close_p = mi["close"]

        vol_today = mi["volume"]
        prior_vols = [day_mi[code]["volume"] for _, _, day_mi in valid_days[1:] if code in day_mi]
        avg_vol_5 = round(sum(prior_vols) / len(prior_vols)) if prior_vols else 0
        vol_ratio = round(vol_today / avg_vol_5, 2) if avg_vol_5 > 0 else 0.0

        def _calc_streak(field: str) -> int:
            streak = 0
            for _, day_t86, _ in valid_days:
                rec = day_t86.get(code)
                if rec and rec[field] > 0:
                    streak += 1
                else:
                    break
            return streak

        foreign_streak = _calc_streak("foreign")
        trust_streak = _calc_streak("trust")
        total_streak = _calc_streak("total")

        days_for_sum = valid_days[:5]
        foreign_5d = sum((d[1].get(code) or {}).get("foreign", 0) for d in days_for_sum)
        trust_5d = sum((d[1].get(code) or {}).get("trust", 0) for d in days_for_sum)
        dealer_5d = sum((d[1].get(code) or {}).get("dealer", 0) for d in days_for_sum)
        total_5d = sum((d[1].get(code) or {}).get("total", 0) for d in days_for_sum)

        today_inst = latest_t86.get(code) or {"foreign": 0, "trust": 0, "dealer": 0, "total": 0}
        inst_buy_pct = round((today_inst["total"] / vol_today) * 100.0, 1) if vol_today > 0 else 0.0
        trust_buy_pct = round((today_inst["trust"] / vol_today) * 100.0, 1) if vol_today > 0 else 0.0
        trust_today_val_wan = round((today_inst["trust"] * close_p * 1000.0) / 1e4)

        # Trust First-Buy: yesterday <= 0 and prior 4-day sum <= 0, today turns meaningfully positive
        yest_trust = (valid_days[1][1].get(code) or {}).get("trust", 0) if len(valid_days) >= 2 else 0
        prior_trust_sum = sum((d[1].get(code) or {}).get("trust", 0) for d in valid_days[1:5])
        is_trust_first_buy = bool(
            today_inst["trust"] > 0
            and yest_trust <= 0
            and prior_trust_sum <= 0
            and (today_inst["trust"] >= 200 or trust_today_val_wan >= 2000)
        )

        # 5-day return & Relative Strength (RS) vs TAIEX
        old_close = (oldest_mi.get(code) or {}).get("close")
        ret_5d = (
            round(((close_p - old_close) / old_close) * 100.0, 2)
            if old_close is not None and old_close > 0
            else None
        )
        rs_5d = (
            round(ret_5d - market_ret_5d, 2)
            if ret_5d is not None and market_ret_5d is not None
            else None
        )

        val_info = bwibbu_map.get(code) or {}

        items.append(
            {
                "symbol": symbol,
                "code": code,
                "name": name,
                "exchange": "上市",
                "isEtf": is_etf,
                "price": close_p,
                "change": mi["change"],
                "changePercent": mi["changePercent"],
                "volume": vol_today,
                "tradeValue": mi["tradeValue"],
                "avgVolume5d": avg_vol_5,
                "volumeRatio": vol_ratio,
                "foreignToday": today_inst["foreign"],
                "trustToday": today_inst["trust"],
                "dealerToday": today_inst["dealer"],
                "totalToday": today_inst["total"],
                "foreign5d": foreign_5d,
                "trust5d": trust_5d,
                "dealer5d": dealer_5d,
                "total5d": total_5d,
                "foreignStreak": foreign_streak,
                "trustStreak": trust_streak,
                "totalStreak": total_streak,
                "instBuyPct": inst_buy_pct,
                "trustBuyPct": trust_buy_pct,
                "trustTodayValueWan": trust_today_val_wan,
                "isTrustFirstBuy": is_trust_first_buy,
                "return5d": ret_5d,
                "rs5d": rs_5d,
                "pe": val_info.get("pe"),
                "dividendYield": val_info.get("dividendYield"),
                "pb": val_info.get("pb"),
                "whaleOver400Pct": whale_map.get(code),
            }
        )

    universe = {
        "asOfDate": as_of_date,
        "tradingDays": trading_dates,
        "totalScanned": len(items),
        "marketReturn5d": market_ret_5d,
        "items": items,
    }
    _set_cache("tw_screener_universe", universe)
    return universe


@app.get("/api/screener")
def get_screener(
    strategy: str = Query(
        "turnover",
        pattern="^(turnover|institutional|trust_first|volume|co_buy|resonance|rs_leader|value_div)$",
    ),
    investor: str = Query("total", pattern="^(total|foreign|trust)$"),
    min_streak: int = Query(3, ge=1, le=6),
    min_vol_ratio: float = Query(2.0, ge=1.2, le=10.0),
    min_volume: int = Query(1000, ge=0, le=50000),
    exclude_etf: bool = Query(True),
    only_up: bool = Query(False),
    limit: int = Query(60, ge=10, le=150),
    refresh: bool = Query(False),
) -> dict[str, Any]:
    universe = _load_screener_universe(force_refresh=refresh)
    base_items: list[dict[str, Any]] = [
        it
        for it in universe["items"]
        if (not exclude_etf or not it["isEtf"])
        and it["volume"] >= min_volume
        and (not only_up or (it["change"] or 0) > 0)
    ]

    streak_field = f"{investor}Streak"
    sum_field = f"{investor}5d"

    turnover_matches = [it for it in base_items if it["tradeValue"] > 0]
    inst_matches = [it for it in base_items if it[streak_field] >= min_streak]
    trust_first_matches = [it for it in base_items if it["isTrustFirstBuy"]]
    vol_matches = [it for it in base_items if it["volumeRatio"] >= min_vol_ratio]
    co_buy_matches = [it for it in base_items if it["foreignToday"] > 0 and it["trustToday"] > 0]
    resonance_matches = [
        it
        for it in base_items
        if it["volumeRatio"] >= max(1.5, min_vol_ratio - 0.2) and it["totalToday"] > 0
    ]
    rs_matches = [it for it in base_items if it["rs5d"] is not None and it["rs5d"] >= 3.0]
    value_div_matches = [
        it
        for it in base_items
        if it["pe"] is not None
        and 0 < it["pe"] <= 15.0
        and it["dividendYield"] is not None
        and it["dividendYield"] >= 4.0
        and it["total5d"] > 0
    ]

    if strategy == "turnover":
        filtered = sorted(turnover_matches, key=lambda x: x["tradeValue"], reverse=True)
    elif strategy == "institutional":
        filtered = sorted(inst_matches, key=lambda x: (x[streak_field], x[sum_field]), reverse=True)
    elif strategy == "trust_first":
        filtered = sorted(
            trust_first_matches,
            key=lambda x: (x["trustTodayValueWan"], x["trustToday"]),
            reverse=True,
        )
    elif strategy == "volume":
        filtered = sorted(vol_matches, key=lambda x: (x["volumeRatio"], x["volume"]), reverse=True)
    elif strategy == "co_buy":
        filtered = sorted(
            co_buy_matches,
            key=lambda x: (x["foreignToday"] + x["trustToday"], x["total5d"]),
            reverse=True,
        )
    elif strategy == "rs_leader":
        filtered = sorted(
            rs_matches,
            key=lambda x: (x["rs5d"] or -999, x["volumeRatio"]),
            reverse=True,
        )
    elif strategy == "value_div":
        filtered = sorted(
            value_div_matches,
            key=lambda x: (x["dividendYield"] or 0, x["total5d"]),
            reverse=True,
        )
    else:
        filtered = sorted(
            resonance_matches,
            key=lambda x: (x["volumeRatio"], x["instBuyPct"]),
            reverse=True,
        )

    return {
        "asOfDate": universe["asOfDate"],
        "tradingDays": universe["tradingDays"],
        "totalScanned": universe["totalScanned"],
        "marketReturn5d": universe["marketReturn5d"],
        "strategy": strategy,
        "counts": {
            "turnover": min(len(turnover_matches), limit),
            "institutional": len(inst_matches),
            "trust_first": len(trust_first_matches),
            "volume": len(vol_matches),
            "co_buy": len(co_buy_matches),
            "resonance": len(resonance_matches),
            "rs_leader": len(rs_matches),
            "value_div": len(value_div_matches),
        },
        "results": filtered[:limit],
    }


def _tw_market_status() -> tuple[bool, str]:
    now = datetime.now(TW_TZ)
    if now.weekday() >= 5:
        return False, "假日休市"
    mins = now.hour * 60 + now.minute
    if 8 * 60 + 30 <= mins < 9 * 60:
        return True, "盤前試撮"
    if 9 * 60 <= mins <= 13 * 60 + 35:
        return True, "盤中即時"
    return False, "已收盤"


def _fetch_twse_mis_listed_codes(codes: list[str]) -> dict[str, dict[str, Any]]:
    """Gentle batched TWSE MIS fetch for known TWSE-listed codes only (40 per request, 0.35s spacing)."""
    if not codes:
        return {}
    result: dict[str, dict[str, Any]] = {}
    url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp"
    try:
        with httpx.Client(timeout=6.0, verify=True, headers={"User-Agent": "Mozilla/5.0"}) as client:
            for i in range(0, len(codes), 40):
                if i > 0:
                    time.sleep(0.35)
                chunk = codes[i : i + 40]
                ex_ch = "|".join(f"tse_{c}.tw" for c in chunk)
                resp = client.get(url, params={"ex_ch": ex_ch, "json": "1", "delay": "0"})
                if resp.status_code != 200:
                    continue
                for item in resp.json().get("msgArray", []):
                    code = str(item.get("c", "")).strip()
                    if not code:
                        continue
                    prev_close = _safe_float(item.get("y"))
                    price = _safe_float(item.get("z"))
                    bids = _parse_five_levels(item.get("b"), item.get("g"))
                    asks = _parse_five_levels(item.get("a"), item.get("f"))
                    if price is None:
                        if bids:
                            price = bids[0]["price"]
                        elif asks:
                            price = asks[0]["price"]
                        else:
                            price = prev_close
                    if price is None:
                        continue

                    open_p = _safe_float(item.get("o"))
                    high_p = _safe_float(item.get("h"))
                    low_p = _safe_float(item.get("l"))
                    vol_lots = _safe_int(item.get("v")) or 0
                    up_limit = _safe_float(item.get("u"))
                    down_limit = _safe_float(item.get("w"))

                    change = None
                    change_pct = None
                    if prev_close is not None and prev_close != 0:
                        change = round(price - prev_close, 2)
                        change_pct = round(((price - prev_close) / prev_close) * 100.0, 2)

                    raw_date = item.get("d", "")
                    formatted_date = (
                        f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}" if len(raw_date) == 8 else None
                    )
                    result[code] = {
                        "code": code,
                        "name": TW_STOCK_NAMES.get(f"{code}.TW") or item.get("n") or code,
                        "price": round(price, 2),
                        "previousClose": round(prev_close, 2) if prev_close is not None else None,
                        "open": round(open_p, 2) if open_p is not None else None,
                        "dayHigh": round(high_p, 2) if high_p is not None else None,
                        "dayLow": round(low_p, 2) if low_p is not None else None,
                        "upLimit": round(up_limit, 2) if up_limit is not None else None,
                        "downLimit": round(down_limit, 2) if down_limit is not None else None,
                        "change": change,
                        "changePercent": change_pct,
                        "volume": vol_lots,
                        "lastDate": formatted_date,
                        "tradeTime": item.get("t") or None,
                    }
    except Exception:
        pass
    return result


def _load_live_screener_pool(force_refresh: bool = False) -> dict[str, Any]:
    global _last_live_screener_snapshot
    if not force_refresh:
        cached = _get_cache("tw_live_screener_pool", LIVE_SCREENER_TTL)
        if cached is not None:
            return cached

    universe = _load_screener_universe(force_refresh=False)
    sorted_by_val = sorted(universe["items"], key=lambda x: x["tradeValue"], reverse=True)
    pool_meta = {it["code"]: it for it in sorted_by_val[:120]}
    codes = list(pool_meta.keys())

    mis_map = _fetch_twse_mis_listed_codes(codes)
    is_open, status_label = _tw_market_status()

    if not mis_map and _last_live_screener_snapshot is not None:
        return _last_live_screener_snapshot

    items: list[dict[str, Any]] = []
    for code in codes:
        meta = pool_meta[code]
        live = mis_map.get(code)
        if not live:
            continue

        price = live["price"]
        vol_lots = live["volume"]
        avg_vol_5 = meta["avgVolume5d"]

        elapsed_mins = 270
        t_str = live.get("tradeTime") or ""
        parts = t_str.split(":")
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            hh, mm = int(parts[0]), int(parts[1])
            mins_since_open = (hh * 60 + mm) - (9 * 60)
            if 0 < mins_since_open < 270:
                elapsed_mins = max(5, mins_since_open)
            elif mins_since_open <= 0:
                elapsed_mins = 5

        est_vol = round(vol_lots * (270.0 / elapsed_mins)) if vol_lots > 0 else 0
        est_vol_ratio = round(est_vol / avg_vol_5, 2) if avg_vol_5 > 0 else 0.0
        est_trade_val = round((price * vol_lots * 1000.0) / 1e8, 2)

        up_limit = live.get("upLimit")
        change_pct = live.get("changePercent")
        is_limit_up = bool(
            (up_limit is not None and price >= up_limit)
            or (change_pct is not None and change_pct >= 9.5)
        )
        day_high = live.get("dayHigh")
        near_high_pct = (
            round(((day_high - price) / day_high) * 100.0, 2)
            if day_high is not None and day_high > 0
            else None
        )

        items.append(
            {
                "symbol": f"{code}.TW",
                "code": code,
                "name": live["name"],
                "exchange": "上市",
                "isEtf": meta["isEtf"],
                "price": price,
                "previousClose": live["previousClose"],
                "open": live["open"],
                "dayHigh": day_high,
                "dayLow": live["dayLow"],
                "change": live["change"],
                "changePercent": change_pct,
                "volume": vol_lots,
                "estVolume": est_vol,
                "avgVolume5d": avg_vol_5,
                "estVolumeRatio": est_vol_ratio,
                "estTradeValue": est_trade_val,
                "isLimitUp": is_limit_up,
                "nearHighPct": near_high_pct,
                "lastDate": live["lastDate"],
                "tradeTime": live["tradeTime"],
            }
        )

    payload = {
        "isMarketOpen": is_open,
        "marketStatus": status_label,
        "poolSize": len(codes),
        "updatedAt": int(time.time() * 1000),
        "items": items,
    }
    _set_cache("tw_live_screener_pool", payload)
    _last_live_screener_snapshot = payload
    return payload


@app.get("/api/live-screener")
def get_live_screener(
    strategy: str = Query("gainers", pattern="^(gainers|turnover|est_volume|near_high)$"),
    min_volume: int = Query(500, ge=0, le=50000),
    exclude_etf: bool = Query(True),
    limit: int = Query(60, ge=10, le=120),
    refresh: bool = Query(False),
) -> dict[str, Any]:
    pool = _load_live_screener_pool(force_refresh=refresh)
    base_items: list[dict[str, Any]] = [
        it
        for it in pool["items"]
        if (not exclude_etf or not it["isEtf"]) and it["volume"] >= min_volume
    ]

    gainers = [it for it in base_items if (it["changePercent"] or 0) > 0]
    turnover = [it for it in base_items if it["estTradeValue"] > 0]
    est_vol = [it for it in base_items if it["estVolumeRatio"] >= 1.5]
    near_high = [
        it
        for it in base_items
        if (it["changePercent"] or 0) >= 1.0
        and it["nearHighPct"] is not None
        and it["nearHighPct"] <= 1.2
    ]

    if strategy == "gainers":
        filtered = sorted(gainers, key=lambda x: (x["changePercent"] or -999, x["estTradeValue"]), reverse=True)
    elif strategy == "turnover":
        filtered = sorted(turnover, key=lambda x: x["estTradeValue"], reverse=True)
    elif strategy == "est_volume":
        filtered = sorted(est_vol, key=lambda x: (x["estVolumeRatio"], x["volume"]), reverse=True)
    else:
        filtered = sorted(near_high, key=lambda x: (x["changePercent"] or -999, x["estVolumeRatio"]), reverse=True)

    return {
        "isMarketOpen": pool["isMarketOpen"],
        "marketStatus": pool["marketStatus"],
        "poolSize": pool["poolSize"],
        "updatedAt": pool["updatedAt"],
        "strategy": strategy,
        "counts": {
            "gainers": len(gainers),
            "turnover": min(len(turnover), limit),
            "est_volume": len(est_vol),
            "near_high": len(near_high),
        },
        "results": filtered[:limit],
    }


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
