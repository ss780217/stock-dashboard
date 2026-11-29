from __future__ import annotations

import asyncio
import json
import math
import os
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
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

try:
    from dotenv import load_dotenv

    _base_dir = Path(__file__).resolve().parent
    load_dotenv(_base_dir.parent / ".env", override=False)
    load_dotenv(_base_dir / ".env", override=False)
except Exception:
    pass

TW_TZ = timezone(timedelta(hours=8))

@asynccontextmanager
async def _lifespan(_app: FastAPI):
    task = asyncio.create_task(_background_alert_monitor())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="StockPulse TW API", version="2.0.0", lifespan=_lifespan)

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
ALERTS_CONFIG_FILE = Path(
    os.getenv(
        "ALERTS_CONFIG_FILE",
        str(Path(__file__).resolve().parent / "data" / "alerts.json"),
    )
)
GEMINI_CONFIG_FILE = Path(
    os.getenv(
        "GEMINI_CONFIG_FILE",
        str(Path(__file__).resolve().parent / "data" / "gemini_config.json"),
    )
)
GEMINI_CACHE_TTL = 900  # 15 minutes per (symbol, model)
GEMINI_ALLOWED_MODELS = [
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash（快速均衡・推薦）"},
    {"id": "gemini-2.5-pro", "label": "Gemini 2.5 Pro（深度推理）"},
    {"id": "gemini-2.0-flash", "label": "Gemini 2.0 Flash（輕量高速）"},
]
UPSTASH_URL = os.getenv("UPSTASH_REDIS_REST_URL", "").strip().rstrip("/")
UPSTASH_TOKEN = os.getenv("UPSTASH_REDIS_REST_TOKEN", "").strip()
UPSTASH_WATCHLIST_KEY = os.getenv("UPSTASH_WATCHLIST_KEY", "stockpulse:watchlist_v1").strip()

DEFAULT_WATCHLIST_GROUPS: list[dict[str, Any]] = [
    {
        "id": "default",
        "name": "default",
        "symbols": ["2330.TW", "2454.TW"],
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


def _load_twse_turnover_5ma(exclude_ymd: str | None = None) -> float | None:
    """Fetch official TWSE daily market turnover (FMTQIK) and compute prior 5-day average (5MA) in 億元."""
    cache_key = f"twse_turnover_5ma:{exclude_ymd or 'latest'}"
    cached = _get_cache(cache_key, SCREENER_TTL)
    if cached is not None:
        return cached

    now_tw = datetime.now(TW_TZ).date()
    cur_month = now_tw.replace(day=1)
    prev_month = (cur_month - timedelta(days=1)).replace(day=1)
    query_dates = [prev_month.strftime("%Y%m%d"), cur_month.strftime("%Y%m%d")]

    daily_vals: dict[str, float] = {}
    try:
        with httpx.Client(timeout=8.0, headers={"User-Agent": "Mozilla/5.0"}) as client:
            for qd in query_dates:
                resp = client.get(
                    "https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK",
                    params={"date": qd, "response": "json"},
                )
                if resp.status_code != 200:
                    continue
                j = resp.json()
                if j.get("stat") != "OK" or not j.get("data"):
                    continue
                for row in j["data"]:
                    if len(row) < 3:
                        continue
                    parts = str(row[0]).strip().split("/")
                    if len(parts) != 3:
                        continue
                    try:
                        ymd = f"{int(parts[0]) + 1911:04d}{int(parts[1]):02d}{int(parts[2]):02d}"
                    except ValueError:
                        continue
                    amt_ntd = _parse_twse_num(row[2])
                    if amt_ntd is not None and amt_ntd > 0:
                        daily_vals[ymd] = amt_ntd / 1e8  # 億元
    except Exception:
        pass

    sorted_days = sorted(d for d in daily_vals if not exclude_ymd or d < exclude_ymd)
    if len(sorted_days) >= 3:
        last5 = [daily_vals[d] for d in sorted_days[-5:]]
        ma5 = round(sum(last5) / len(last5), 1)
        _set_cache(cache_key, ma5)
        return ma5
    return None


def _estimate_twse_turnover(cur_yi: float, trade_time: str | None) -> tuple[float, bool]:
    """Project full-day TWSE market turnover (億元) using a realistic U-shaped intraday volume curve."""
    if not trade_time:
        return cur_yi, True
    parts = trade_time.split(":")
    if len(parts) < 2 or not parts[0].isdigit() or not parts[1].isdigit():
        return cur_yi, True
    hh, mm = int(parts[0]), int(parts[1])
    elapsed = (hh * 60 + mm) - (9 * 60)
    if elapsed >= 270:
        return cur_yi, True
    if elapsed <= 0:
        return cur_yi, False

    curve = [
        (0, 0.0),
        (5, 0.06),
        (15, 0.14),
        (30, 0.23),
        (60, 0.36),
        (90, 0.46),
        (120, 0.55),
        (150, 0.63),
        (180, 0.71),
        (210, 0.80),
        (240, 0.89),
        (265, 0.96),
        (270, 1.0),
    ]
    weight = 1.0
    for (t0, w0), (t1, w1) in zip(curve, curve[1:]):
        if t0 <= elapsed <= t1:
            frac = (elapsed - t0) / (t1 - t0) if t1 > t0 else 0.0
            weight = w0 + frac * (w1 - w0)
            break
    est_yi = round(cur_yi / max(0.05, weight), 1)
    return est_yi, False


def _fetch_twse_turnover_cards() -> list[dict[str, Any]]:
    """Fetch real-time TWSE cumulative turnover & projected full-day turnover vs 5MA."""
    try:
        with httpx.Client(timeout=6.0, headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = client.get(
                "https://mis.twse.com.tw/stock/api/getChartOhlc.jsp",
                params={"ex": "tse", "ch": "t00.tw", "fqy": "1"},
            )
            if resp.status_code != 200:
                return []
            info_arr = resp.json().get("infoArray") or []
            if not info_arr:
                return []
            info = info_arr[0]
            v_mil = _safe_float(info.get("v"))
            if v_mil is None or v_mil <= 0:
                return []
            cur_yi = round(v_mil / 100.0, 1)  # 百萬元 -> 億元
            t_str = str(info.get("t") or "")
            d_ymd = str(info.get("d") or "")

            est_yi, is_closed = _estimate_twse_turnover(cur_yi, t_str)
            ma5_yi = _load_twse_turnover_5ma(exclude_ymd=d_ymd or None)

            cur_diff = round(cur_yi - ma5_yi, 1) if ma5_yi else None
            cur_pct = round(((cur_yi - ma5_yi) / ma5_yi) * 100.0, 1) if ma5_yi and ma5_yi > 0 else None
            est_diff = round(est_yi - ma5_yi, 1) if ma5_yi else None
            est_pct = round(((est_yi - ma5_yi) / ma5_yi) * 100.0, 1) if ma5_yi and ma5_yi > 0 else None
            sub_ma5 = f"5MA {ma5_yi:,.0f}億" if ma5_yi else None

            return [
                {
                    "symbol": "TWSE_TURNOVER",
                    "code": "TURNOVER",
                    "name": "大盤成交值",
                    "fullName": "上市大盤累積與全天預估成交金額（對比 5MA）",
                    "exchange": "上市",
                    "price": cur_yi,
                    "previousClose": ma5_yi,
                    "open": None,
                    "dayHigh": None,
                    "dayLow": None,
                    "upLimit": None,
                    "downLimit": None,
                    "change": cur_diff,
                    "changePercent": cur_pct,
                    "estPrice": est_yi,
                    "estChange": est_diff,
                    "estChangePercent": est_pct,
                    "volume": None,
                    "lastDate": None,
                    "tradeTime": "已收盤" if is_closed else (t_str[:5] if t_str else "盤中"),
                    "source": "TWSE即時",
                    "isMetricOnly": True,
                    "metricType": "turnover",
                    "displayUnit": "億",
                    "subLabel": sub_ma5,
                },
            ]
    except Exception:
        return []


def _fetch_usdtwd_card() -> dict[str, Any] | None:
    """Fetch USD/TWD exchange rate via yfinance (cached 60s)."""
    cached = _get_cache("fx_usdtwd_card", 60)
    if cached is not None:
        return cached
    try:
        hist = yf.Ticker("TWD=X").history(period="5d", interval="1d", auto_adjust=False)
        if hist is None or hist.empty:
            return None
        closes = hist["Close"].dropna()
        if len(closes) == 0:
            return None
        cur = round(float(closes.iloc[-1]), 3)
        prev = round(float(closes.iloc[-2]), 3) if len(closes) >= 2 else cur
        chg = round(cur - prev, 3)
        chg_pct = round((chg / prev) * 100.0, 2) if prev > 0 else 0.0
        sub = "升值偏多" if chg < -0.002 else ("貶值偏空" if chg > 0.002 else "平盤")
        card = {
            "symbol": "FX_USDTWD",
            "code": "USDTWD",
            "name": "台幣匯率",
            "fullName": "USD/TWD 美元兌新台幣匯率（下跌=台幣升值偏多）",
            "exchange": "外匯",
            "price": cur,
            "previousClose": prev,
            "open": None,
            "dayHigh": None,
            "dayLow": None,
            "upLimit": None,
            "downLimit": None,
            "change": chg,
            "changePercent": chg_pct,
            "volume": None,
            "lastDate": None,
            "tradeTime": None,
            "source": "Yahoo外匯",
            "isMetricOnly": True,
            "metricType": "fx",
            "subLabel": sub,
        }
        _set_cache("fx_usdtwd_card", card)
        return card
    except Exception:
        return None


def _fetch_adv_dec_card() -> dict[str, Any] | None:
    """Compute real-time advancing vs declining stock counts across top 120 mainstream TWSE stocks."""
    cached = _get_cache("twse_adv_dec_card", 30)
    if cached is not None:
        return cached
    try:
        pool = _load_live_screener_pool(force_refresh=False)
        items = pool.get("items") or []
        if not items:
            return None
        up_cnt = sum(1 for it in items if (it.get("change") or 0) > 0)
        down_cnt = sum(1 for it in items if (it.get("change") or 0) < 0)
        flat_cnt = len(items) - up_cnt - down_cnt
        total = len(items)
        up_pct = round((up_cnt / total) * 100.0, 1) if total > 0 else 0.0
        card = {
            "symbol": "TWSE_ADV_DEC",
            "code": "ADV_DEC",
            "name": "即時漲跌家數",
            "fullName": f"上市前 {total} 大主流股即時上漲／下跌家數（防拉積盤失真）",
            "exchange": "上市",
            "price": up_pct,
            "previousClose": 50.0,
            "open": None,
            "dayHigh": None,
            "dayLow": None,
            "upLimit": None,
            "downLimit": None,
            "change": round(up_pct - 50.0, 1),
            "changePercent": up_pct,
            "volume": None,
            "lastDate": None,
            "tradeTime": None,
            "source": "TWSE即時",
            "isMetricOnly": True,
            "metricType": "breadth",
            "upCount": up_cnt,
            "downCount": down_cnt,
            "flatCount": flat_cnt,
            "subLabel": f"漲比 {up_pct:.0f}%",
        }
        _set_cache("twse_adv_dec_card", card)
        return card
    except Exception:
        return None


@app.get("/api/market-indices")
def get_market_indices() -> dict[str, Any]:
    cached = _get_cache("tw_indices", INDICES_TTL)
    if cached is not None:
        return cached

    symbols = [m["symbol"] for m in MAJOR_INDICES]
    with ThreadPoolExecutor(max_workers=4) as pool:
        f_mis = pool.submit(_fetch_twse_mis_batch, symbols)
        f_turn = pool.submit(_fetch_twse_turnover_cards)
        f_fx = pool.submit(_fetch_usdtwd_card)
        f_adv = pool.submit(_fetch_adv_dec_card)
        mis_data = f_mis.result()
        turnover_cards = f_turn.result()
        fx_card = f_fx.result()
        adv_card = f_adv.result()

    indices: list[dict[str, Any]] = []
    for meta in MAJOR_INDICES:
        sym = meta["symbol"]
        q = mis_data.get(sym)
        if not q or q.get("price") is None:
            q = _fetch_yf_fallback_quote(sym, custom_name=meta["shortName"])
        q["name"] = meta["shortName"]
        q["fullName"] = meta["name"]
        indices.append(q)

    indices.extend(turnover_cards)
    if fx_card:
        indices.append(fx_card)
    if adv_card:
        indices.append(adv_card)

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


def _load_twse_conf_announcements() -> dict[str, list[dict[str, str]]]:
    """Fetch recent TWSE material announcements (t187ap04_L) filtered for investor conferences (cached 1h)."""
    cached = _get_cache("twse_conf_ann", SCREENER_TTL)
    if cached is not None:
        return cached
    out: dict[str, list[dict[str, str]]] = {}
    try:
        with httpx.Client(timeout=8.0, headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = client.get("https://openapi.twse.com.tw/v1/opendata/t187ap04_L")
            if resp.status_code == 200:
                for row in resp.json():
                    code = str(row.get("公司代號", "")).strip()
                    subj = str(row.get("主旨 ", row.get("主旨", ""))).strip()
                    raw_d = str(row.get("發言日期", "")).strip()
                    if not code or not subj or len(raw_d) != 8:
                        continue
                    if "法說" not in subj and "法人說明會" not in subj:
                        continue
                    d_fmt = f"{raw_d[:4]}-{raw_d[4:6]}-{raw_d[6:8]}"
                    out.setdefault(code, []).append({"date": d_fmt, "title": subj[:40]})
        if out:
            _set_cache("twse_conf_ann", out)
    except Exception:
        pass
    return out


def _snap_to_trading_date(target_date: str, sorted_dates: list[str]) -> str | None:
    """Snap an event date to the same or next available trading day (within 5 calendar days)."""
    if not sorted_dates:
        return None
    for d in sorted_dates:
        if d >= target_date:
            try:
                dt_e = datetime.strptime(target_date, "%Y-%m-%d").date()
                dt_c = datetime.strptime(d, "%Y-%m-%d").date()
                if (dt_c - dt_e).days <= 5:
                    return d
            except ValueError:
                pass
            return None
    return None


def _fetch_stock_events(sym: str, trading_dates: list[str], ticker_obj: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Collect historical & upcoming stock calendar events (monthly revenue, ex-dividend, earnings/conference)."""
    if sym.startswith("^") or not trading_dates:
        return [], []

    code = _bare_code(sym)
    cache_key = f"tw_stock_events:{code}"
    cached = _get_cache(cache_key, CHIPS_TTL)
    if cached is not None:
        return cached

    last_candle_date = trading_dates[-1]
    first_candle_date = trading_dates[0]
    hist_events: list[dict[str, Any]] = []
    upcoming_events: list[dict[str, Any]] = []

    # 1. Monthly Revenue via FinMind (skip ETFs starting with 00)
    if not code.startswith("00"):
        try:
            start_d = (datetime.now(TW_TZ) - timedelta(days=900)).strftime("%Y-%m-%d")
            params: dict[str, Any] = {
                "dataset": "TaiwanStockMonthRevenue",
                "data_id": code,
                "start_date": start_d,
            }
            if FINMIND_TOKEN:
                params["token"] = FINMIND_TOKEN
            resp = httpx.get("https://api.finmindtrade.com/api/v4/data", params=params, timeout=6.0)
            if resp.status_code == 200:
                rows = resp.json().get("data") or []
                rev_by_ym: dict[tuple[int, int], float] = {}
                for r in rows:
                    y = _safe_int(r.get("revenue_year"))
                    m = _safe_int(r.get("revenue_month"))
                    rv = _safe_float(r.get("revenue"))
                    if y and m and rv is not None:
                        rev_by_ym[(y, m)] = rv
                for r in rows:
                    y = _safe_int(r.get("revenue_year"))
                    m = _safe_int(r.get("revenue_month"))
                    rv = _safe_float(r.get("revenue"))
                    ann_date = str(r.get("create_time") or "").strip()[:10]
                    if not (y and m and rv is not None and len(ann_date) == 10):
                        continue
                    if ann_date < first_candle_date:
                        continue
                    snapped = _snap_to_trading_date(ann_date, trading_dates)
                    if not snapped:
                        continue
                    rev_yi = rv / 1e8
                    prev_m = (y - 1, 12) if m == 1 else (y, m - 1)
                    prev_y = (y - 1, m)
                    mom = ((rv - rev_by_ym[prev_m]) / rev_by_ym[prev_m] * 100.0) if prev_m in rev_by_ym and rev_by_ym[prev_m] > 0 else None
                    yoy = ((rv - rev_by_ym[prev_y]) / rev_by_ym[prev_y] * 100.0) if prev_y in rev_by_ym and rev_by_ym[prev_y] > 0 else None
                    parts = [f"{m}月營收 {rev_yi:,.1f}億"]
                    if mom is not None:
                        parts.append(f"月{mom:+.1f}%")
                    if yoy is not None:
                        parts.append(f"年{yoy:+.1f}%")
                    hist_events.append(
                        {
                            "time": snapped,
                            "date": ann_date,
                            "type": "revenue",
                            "short": "營",
                            "title": f"{m}月營收公告",
                            "detail": " · ".join(parts),
                        }
                    )
        except Exception:
            pass

    # 2. Ex-Dividend dates (historical & upcoming via yfinance)
    try:
        divs = ticker_obj.dividends
        if divs is not None and not divs.empty:
            for dt_idx, val in divs.items():
                d_str = dt_idx.strftime("%Y-%m-%d")
                if d_str < first_candle_date:
                    continue
                amt = _safe_float(val)
                if amt is None or amt <= 0:
                    continue
                if d_str > last_candle_date:
                    upcoming_events.append(
                        {
                            "date": d_str,
                            "type": "dividend",
                            "short": "息",
                            "title": "除息日",
                            "detail": f"現金股利 {amt:.2f} 元",
                        }
                    )
                else:
                    snapped = _snap_to_trading_date(d_str, trading_dates)
                    if snapped:
                        hist_events.append(
                            {
                                "time": snapped,
                                "date": d_str,
                                "type": "dividend",
                                "short": f"息{amt:.1f}" if amt >= 1 else "息",
                                "title": "除息日",
                                "detail": f"除息 {amt:.2f} 元",
                            }
                        )
    except Exception:
        pass

    # 3. Upcoming Calendar (Ex-Dividend & Earnings/Conference via yfinance)
    try:
        cal = ticker_obj.calendar
        if isinstance(cal, dict):
            ex_d = cal.get("Ex-Dividend Date")
            if ex_d is not None:
                ex_str = ex_d.strftime("%Y-%m-%d") if hasattr(ex_d, "strftime") else str(ex_d)[:10]
                if ex_str > last_candle_date and not any(u["type"] == "dividend" and u["date"] == ex_str for u in upcoming_events):
                    upcoming_events.append(
                        {
                            "date": ex_str,
                            "type": "dividend",
                            "short": "息",
                            "title": "預告除息",
                            "detail": f"{ex_str} 除息日",
                        }
                    )
            earn_dates = cal.get("Earnings Date")
            if earn_dates:
                e_list = earn_dates if isinstance(earn_dates, list) else [earn_dates]
                for ed in e_list[:1]:
                    ed_str = ed.strftime("%Y-%m-%d") if hasattr(ed, "strftime") else str(ed)[:10]
                    if ed_str > last_candle_date:
                        upcoming_events.append(
                            {
                                "date": ed_str,
                                "type": "earnings",
                                "short": "法",
                                "title": "預估法說/財報",
                                "detail": f"{ed_str} 法說會/財報公告",
                            }
                        )
    except Exception:
        pass

    # 4. Recent TWSE Investor Conference material announcements
    try:
        conf_map = _load_twse_conf_announcements()
        for c_ev in conf_map.get(code, []):
            d_str = c_ev["date"]
            snapped = _snap_to_trading_date(d_str, trading_dates)
            if snapped:
                hist_events.append(
                    {
                        "time": snapped,
                        "date": d_str,
                        "type": "conference",
                        "short": "法",
                        "title": "法說會公告",
                        "detail": c_ev["title"],
                    }
                )
    except Exception:
        pass

    hist_events.sort(key=lambda x: x["time"])
    upcoming_events.sort(key=lambda x: x["date"])
    res = (hist_events, upcoming_events)
    _set_cache(cache_key, res)
    return res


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
    ticker_obj = yf.Ticker(sym)
    df = ticker_obj.history(period="5y", interval="1d", auto_adjust=False)
    if (df is None or df.empty) and sym.endswith(".TW"):
        alt = f"{sym[:-3]}.TWO"
        ticker_obj = yf.Ticker(alt)
        df = ticker_obj.history(period="5y", interval="1d", auto_adjust=False)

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

    # KD (9, 3, 3)
    low9 = df["Low"].rolling(window=9).min()
    high9 = df["High"].rolling(window=9).max()
    rsv = ((close - low9) / (high9 - low9).replace(0, float("nan"))) * 100.0
    df["KD_K"] = rsv.ewm(alpha=1 / 3, adjust=False).mean()
    df["KD_D"] = df["KD_K"].ewm(alpha=1 / 3, adjust=False).mean()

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
    kd_k: list[dict[str, Any]] = []
    kd_d: list[dict[str, Any]] = []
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
            ("KD_K", kd_k),
            ("KD_D", kd_d),
            ("MACD_DIF", macd_dif),
            ("MACD_DEA", macd_dea),
            ("MACD_HIST", macd_hist),
        ):
            val = _safe_float(row[col])
            if val is not None:
                target.append({"time": d, "value": round(val, 2)})

    # Compute Key Levels (BIAS20, 20D range position %, volRatio, latest KD)
    key_levels: dict[str, Any] | None = None
    if len(candles) >= 5:
        last_c = candles[-1]["close"]
        last_ma20 = ma20[-1]["value"] if ma20 else None
        bias20_pct = (
            round(((last_c - last_ma20) / last_ma20) * 100.0, 2)
            if last_ma20 is not None and last_ma20 > 0
            else None
        )
        recent20 = candles[-20:]
        high20 = max(x["high"] for x in recent20)
        low20 = min(x["low"] for x in recent20)
        pos20_pct = (
            round(((last_c - low20) / (high20 - low20)) * 100.0, 1)
            if high20 > low20
            else 50.0
        )
        vol_now = volumes[-1]["value"] if volumes else 0
        prior_v5 = [x["value"] for x in volumes[-6:-1] if x["value"] > 0]
        vol_ratio = round(vol_now / (sum(prior_v5) / len(prior_v5)), 2) if prior_v5 else None
        key_levels = {
            "ma20": last_ma20,
            "bias20Pct": bias20_pct,
            "high20": round(high20, 2),
            "low20": round(low20, 2),
            "pos20Pct": pos20_pct,
            "volRatio": vol_ratio,
            "kVal": kd_k[-1]["value"] if kd_k else None,
            "dVal": kd_d[-1]["value"] if kd_d else None,
        }

    # Build Stock Quant Meta (Sector + v1.0 Certified Signals from cached screener universe & daily df)
    quant_meta: dict[str, Any] | None = None
    if not is_index:
        code = _bare_code(sym)
        sector_name = _load_sector_map().get(code, "")
        is_hot_sec = False
        is_weak_sec = False
        signals: list[dict[str, str]] = []

        uni_cached = _get_cache("tw_screener_universe:latest", SCREENER_TTL)
        matched_it = None
        if uni_cached:
            for it in uni_cached.get("items", []):
                if it.get("code") == code:
                    matched_it = it
                    break

        if matched_it:
            sector_name = matched_it.get("sector") or sector_name
            is_hot_sec = bool(matched_it.get("isHotSector", False))
            is_weak_sec = bool(matched_it.get("isWeakSector", False))
            if matched_it.get("isMarginTripleBuy"):
                signals.append({"key": "margin_triple_buy", "label": "三維極致抄底", "side": "bull", "detail": "v1.0 5日淨勝 73.3%：融資急減＋法人近2日買超＋KD超賣"})
            elif matched_it.get("isMarginInstBuy"):
                signals.append({"key": "margin_inst_buy", "label": "資減法人低接", "side": "bull", "detail": "v1.0 5日淨勝 68.4%：融資連減3日＋法人近5日買超＋KD超賣"})
            elif matched_it.get("isMarginFlushOversold"):
                signals.append({"key": "margin_flush_oversold", "label": "融資斷頭超賣", "side": "bull", "detail": "v1.0 5日淨勝 66.5%：融資急減＋KD超賣"})
            if matched_it.get("isHighMarginSurge"):
                signals.append({"key": "high_margin_surge", "label": "高融資急漲避雷", "side": "bear", "detail": "v1.0 5日跌率 63.2%：融資使用率≥40%且5日急漲≥8%"})
            if matched_it.get("isBearMktUp3"):
                signals.append({"key": "bear_mkt_up3", "label": "弱勢盤連漲誘多", "side": "bear", "detail": "v1.0 5日跌率 61.1%：大盤修正期間個股逆勢連漲≥3日"})
            if matched_it.get("isDivOverbought"):
                signals.append({"key": "div_overbought", "label": "高檔量價背離", "side": "bear", "detail": "v1.0 5日跌率 59.2%：KD(K>80)超買但OBV跌破10日線"})
        else:
            # Fallback local technical check for div_overbought even if screener cache isn't warm yet
            try:
                v_s = df["Volume"].astype(float)
                obv_dir = close.diff().fillna(0.0).apply(lambda x: 1.0 if x > 0 else (-1.0 if x < 0 else 0.0))
                obv_s = (obv_dir * v_s).cumsum()
                obv_ma10_s = obv_s.rolling(10).mean()
                k_now = kd_k[-1]["value"] if kd_k else None
                obv_now = _safe_float(obv_s.iloc[-1])
                obv_ma_now = _safe_float(obv_ma10_s.iloc[-1])
                if k_now is not None and k_now > 80.0 and obv_now is not None and obv_ma_now is not None and obv_now < obv_ma_now:
                    signals.append({"key": "div_overbought", "label": "高檔量價背離", "side": "bear", "detail": "v1.0 5日跌率 59.2%：KD(K>80)超買但OBV跌破10日線"})
            except Exception:
                pass

        # Macro & local technical factors for EXP-008 calibrated scoring engine
        mkt_above_ma20 = uni_cached.get("marketAboveMa20") if uni_cached else None
        mkt_breadth_pct = uni_cached.get("marketBreadthPct") if uni_cached else None
        if mkt_above_ma20 is None:
            _, mkt_above_ma20 = _fetch_taiex_regime(None)

        is_up3_local = bool(
            len(candles) >= 4
            and candles[-1]["close"] > candles[-2]["close"]
            and candles[-2]["close"] > candles[-3]["close"]
            and candles[-3]["close"] > candles[-4]["close"]
        )
        is_surge5d_local = bool(
            len(candles) >= 6
            and candles[-6]["close"] > 0
            and ((candles[-1]["close"] - candles[-6]["close"]) / candles[-6]["close"]) * 100.0 >= 8.0
        )
        is_margin_flush = bool(
            matched_it
            and (matched_it.get("marginChgPct") or 0) <= -5.0
            and (matched_it.get("marginChg") or 0) <= -200
        )
        is_high_margin_util = bool(matched_it and (matched_it.get("marginUtilPct") or 0) >= 40.0)

        quant_meta = {
            "sector": sector_name,
            "isHotSector": is_hot_sec,
            "isWeakSector": is_weak_sec,
            "marketAboveMa20": mkt_above_ma20,
            "marketBreadthPct": mkt_breadth_pct,
            "isMarginFlush": is_margin_flush,
            "isHighMarginUtil": is_high_margin_util,
            "isUp3": is_up3_local,
            "isSurge5d": is_surge5d_local,
            "signals": signals,
        }

    trading_date_list = [str(c["time"]) for c in candles]
    events, upcoming_events = _fetch_stock_events(sym, trading_date_list, ticker_obj)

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
        "kdK": kd_k,
        "kdD": kd_d,
        "macdDif": macd_dif,
        "macdDea": macd_dea,
        "macdHist": macd_hist,
        "events": events,
        "upcomingEvents": upcoming_events,
        "keyLevels": key_levels,
        "quantMeta": quant_meta,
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

            margin_map: dict[str, dict[str, Any]] = {}
            try:
                mg_resp = client.get(
                    "https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN",
                    params={"date": date_str, "selectType": "ALL", "response": "json"},
                )
                if mg_resp.status_code == 200:
                    mg_json = mg_resp.json()
                    if mg_json.get("stat") == "OK":
                        tables = mg_json.get("tables") or []
                        mg_tbl = tables[1] if len(tables) > 1 else (tables[0] if tables else None)
                        if mg_tbl and mg_tbl.get("data"):
                            for row in mg_tbl["data"]:
                                if len(row) < 14:
                                    continue
                                code = str(row[0]).strip()
                                if not code:
                                    continue
                                m_prev = round(_parse_twse_num(row[5]) or 0.0)
                                m_bal = round(_parse_twse_num(row[6]) or 0.0)
                                m_lim = round(_parse_twse_num(row[7]) or 0.0)
                                m_chg = m_bal - m_prev
                                m_chg_pct = round((m_chg / m_prev) * 100.0, 2) if m_prev >= 200 else 0.0
                                m_util_pct = round((m_bal / m_lim) * 100.0, 1) if m_lim > 0 else 0.0
                                margin_map[code] = {
                                    "marginPrev": m_prev,
                                    "marginBal": m_bal,
                                    "marginChg": m_chg,
                                    "marginChgPct": m_chg_pct,
                                    "marginUtilPct": m_util_pct,
                                }
            except Exception:
                pass

            formatted = f"{date_str[:4]}-{date_str[4:6]}-{date_str[6:8]}"
            return formatted, t86_map, mi_map, margin_map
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


TWSE_SECTOR_NAMES: dict[str, str] = {
    "01": "水泥", "02": "食品", "03": "塑膠", "04": "紡織", "05": "電機機械",
    "06": "電器電纜", "08": "玻璃陶瓷", "09": "造紙", "10": "鋼鐵", "11": "橡膠",
    "12": "汽車", "14": "建材營造", "15": "航運", "16": "觀光餐旅", "17": "金融保險",
    "18": "貿易百貨", "19": "綜合", "20": "其他", "21": "化學", "22": "生技醫療",
    "23": "油電燃氣", "24": "半導體", "25": "電腦週邊", "26": "光電", "27": "通信網路",
    "28": "電子零組件", "29": "電子通路", "30": "資訊服務", "31": "其他電子",
    "32": "文化創意", "33": "農業科技", "34": "電子商務", "35": "綠能環保",
    "36": "數位雲端", "37": "運動休閒", "38": "居家生活",
}


def _load_sector_map() -> dict[str, str]:
    """Fetch official TWSE listed company industry classification (cached 6h)."""
    cached = _get_cache("twse_sector_map", TDCC_TTL)
    if cached is not None:
        return cached
    result: dict[str, str] = {}
    try:
        with httpx.Client(timeout=10.0, headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = client.get("https://openapi.twse.com.tw/v1/opendata/t187ap03_L")
            if resp.status_code == 200:
                for row in resp.json():
                    code = str(row.get("公司代號", "")).strip()
                    sec_id = str(row.get("產業別", "")).strip()
                    if code and sec_id:
                        result[code] = TWSE_SECTOR_NAMES.get(sec_id, f"產業{sec_id}")
        if result:
            _set_cache("twse_sector_map", result)
    except Exception:
        pass
    return result


def _fetch_sox_regime(as_of: str | None = None) -> tuple[float | None, bool | None]:
    """Compute Philadelphia Semiconductor Index (^SOX) 5D return % and above-MA20 regime."""
    try:
        df = yf.Ticker("^SOX").history(period="6mo", interval="1d", auto_adjust=False)
        if df is not None and not df.empty:
            if as_of:
                # Strictly prior US session to avoid lookahead relative to TW as_of close
                df = df[df.index.strftime("%Y-%m-%d") < as_of]
            closes = df["Close"].dropna()
            if len(closes) >= 20:
                c_now = _safe_float(closes.iloc[-1])
                c_5d = _safe_float(closes.iloc[-6]) if len(closes) >= 6 else None
                ma20 = _safe_float(closes.tail(20).mean())
                ret5 = (
                    round(((c_now - c_5d) / c_5d) * 100.0, 2)
                    if c_now is not None and c_5d is not None and c_5d > 0
                    else None
                )
                above_ma20 = (c_now >= ma20) if (c_now is not None and ma20 is not None) else None
                return ret5, above_ma20
    except Exception:
        pass
    return None, None


def _fetch_taiex_regime(as_of: str | None = None) -> tuple[float | None, bool | None]:
    """Compute TAIEX (^TWII) 5-day return % and whether TAIEX is above MA20 (up to as_of date)."""
    try:
        df = yf.Ticker("^TWII").history(period="6mo", interval="1d", auto_adjust=False)
        if df is not None and not df.empty:
            if as_of:
                df = df[df.index.strftime("%Y-%m-%d") <= as_of]
            closes = df["Close"].dropna()
            if len(closes) >= 20:
                c_now = _safe_float(closes.iloc[-1])
                c_5d = _safe_float(closes.iloc[-6]) if len(closes) >= 6 else None
                ma20 = _safe_float(closes.tail(20).mean())
                ret5 = (
                    round(((c_now - c_5d) / c_5d) * 100.0, 2)
                    if c_now is not None and c_5d is not None and c_5d > 0
                    else None
                )
                above_ma20 = (c_now >= ma20) if (c_now is not None and ma20 is not None) else None
                return ret5, above_ma20
    except Exception:
        pass
    return None, None


def _load_screener_technicals(
    codes: list[str],
    as_of: str | None = None,
    force_refresh: bool = False,
) -> dict[str, dict[str, Any]]:
    """Bulk-compute BB(20,2), RSI(14), KD(9,3,3) & 20D high breakout up to as_of date (cached 1h)."""
    cache_key = f"tw_screener_technicals:{as_of or 'latest'}"
    if not force_refresh:
        cached = _get_cache(cache_key, SCREENER_TTL)
        if cached is not None:
            return cached

    if not codes:
        return {}

    symbols = [f"{c}.TW" for c in codes]
    result: dict[str, dict[str, Any]] = {}
    try:
        raw = yf.download(
            symbols,
            period="6mo" if as_of else "3mo",
            interval="1d",
            group_by="ticker",
            auto_adjust=False,
            progress=False,
            threads=True,
        )
        if raw is None or raw.empty:
            return {}

        multi = isinstance(raw.columns, pd.MultiIndex)
        top_level = set(raw.columns.get_level_values(0)) if multi else set()

        for code in codes:
            sym = f"{code}.TW"
            if multi:
                if sym not in top_level:
                    continue
                df = raw[sym]
            else:
                df = raw
            df = df.dropna(subset=["Open", "High", "Low", "Close", "Volume"])
            if as_of:
                df = df[df.index.strftime("%Y-%m-%d") <= as_of]
            if len(df) < 25:
                continue

            o = df["Open"].astype(float)
            h = df["High"].astype(float)
            l = df["Low"].astype(float)
            c = df["Close"].astype(float)
            v = df["Volume"].astype(float)

            ma20 = c.rolling(20).mean()
            bb_std = c.rolling(20).std()
            bb_up = ma20 + 2.0 * bb_std
            bb_lo = ma20 - 2.0 * bb_std
            bb_width = ((bb_up - bb_lo) / ma20) * 100.0

            rsi14_s = _compute_rsi(c, 14)

            low9 = l.rolling(9).min()
            high9 = h.rolling(9).max()
            rsv = ((c - low9) / (high9 - low9).replace(0, float("nan"))) * 100.0
            k_s = rsv.ewm(alpha=1 / 3, adjust=False).mean()

            v_ma5 = v.shift(1).rolling(5).mean()
            vol_ratio_s = v / v_ma5.replace(0, float("nan"))
            high20_prev = h.shift(1).rolling(20).max()

            obv_dir = c.diff().fillna(0.0).apply(lambda x: 1.0 if x > 0 else (-1.0 if x < 0 else 0.0))
            obv_s = (obv_dir * v).cumsum()
            obv_ma10_s = obv_s.rolling(10).mean()

            o_now = _safe_float(o.iloc[-1])
            h_now = _safe_float(h.iloc[-1])
            c_now = _safe_float(c.iloc[-1])
            ma20_now = _safe_float(ma20.iloc[-1])
            bb_lo_now = _safe_float(bb_lo.iloc[-1])
            bb_up_now = _safe_float(bb_up.iloc[-1])
            bb_w_prev = _safe_float(bb_width.iloc[-2]) if len(bb_width) >= 2 else None
            bb_w_now = _safe_float(bb_width.iloc[-1])
            rsi_now = _safe_float(rsi14_s.iloc[-1])
            k_now = _safe_float(k_s.iloc[-1])
            vr_now = _safe_float(vol_ratio_s.iloc[-1])
            h20_now = _safe_float(high20_prev.iloc[-1])
            obv_now = _safe_float(obv_s.iloc[-1])
            obv_ma10_now = _safe_float(obv_ma10_s.iloc[-1])

            obv_weak = bool(obv_now is not None and obv_ma10_now is not None and obv_now < obv_ma10_now)
            upper_shadow_pct = (
                round(((h_now - max(o_now, c_now)) / c_now) * 100.0, 2)
                if h_now is not None and o_now is not None and c_now is not None and c_now > 0
                else None
            )

            is_triple_oversold = bool(
                c_now is not None
                and bb_lo_now is not None
                and rsi_now is not None
                and k_now is not None
                and c_now <= bb_lo_now * 1.01
                and rsi_now < 35.0
                and k_now < 20.0
            )
            is_squeeze_breakout = bool(
                c_now is not None
                and bb_up_now is not None
                and bb_w_prev is not None
                and vr_now is not None
                and h20_now is not None
                and bb_w_prev < 12.0
                and c_now > bb_up_now
                and vr_now >= 1.5
                and c_now > h20_now
            )
            is_div_overbought = bool(k_now is not None and k_now > 80.0 and obv_weak)
            is_upper_shadow_spike = bool(
                vr_now is not None and vr_now >= 1.8 and upper_shadow_pct is not None and upper_shadow_pct > 2.0
            )

            result[code] = {
                "rsi14": round(rsi_now, 1) if rsi_now is not None else None,
                "kVal": round(k_now, 1) if k_now is not None else None,
                "bbWidth": round(bb_w_now, 1) if bb_w_now is not None else None,
                "aboveMa20": bool(c_now >= ma20_now) if (c_now is not None and ma20_now is not None) else None,
                "obvWeak": obv_weak,
                "upperShadowPct": upper_shadow_pct,
                "isTripleOversold": is_triple_oversold,
                "isSqueezeBreakout": is_squeeze_breakout,
                "isDivOverbought": is_div_overbought,
                "isUpperShadowSpike": is_upper_shadow_spike,
            }

        if result:
            _set_cache(cache_key, result)
    except Exception:
        pass
    return result


def _attach_forward_outcomes(items: list[dict[str, Any]], as_of_date: str) -> dict[str, Any]:
    """For historical base dates, fetch actual next-day & 5-day (or latest) forward returns for displayed stocks."""
    if not items:
        return {
            "nextDayDate": None,
            "nextDayCount": 0,
            "nextDayWinRate": None,
            "nextDayAvgPct": None,
            "after5dCount": 0,
            "after5dWinRate": None,
            "after5dAvgPct": None,
            "after5dLabel": "5日表現",
        }

    symbols = [it["symbol"] for it in items]
    cache_key = f"tw_forward:{as_of_date}:{','.join(sorted(symbols))}"
    cached = _get_cache(cache_key, SCREENER_TTL)
    if cached is not None:
        fwd_map, summary = cached
        for it in items:
            f = fwd_map.get(it["symbol"])
            if f:
                it.update(f)
        return summary

    fwd_map: dict[str, dict[str, Any]] = {}
    next_day_rets: list[float] = []
    after5_rets: list[float] = []
    next_day_date_found: str | None = None
    max_horizon_days = 0

    try:
        raw = yf.download(
            symbols,
            start=as_of_date,
            interval="1d",
            group_by="ticker",
            auto_adjust=False,
            progress=False,
            threads=True,
        )
        if raw is not None and not raw.empty:
            multi = isinstance(raw.columns, pd.MultiIndex)
            top_level = set(raw.columns.get_level_values(0)) if multi else set()

            for it in items:
                sym = it["symbol"]
                if multi:
                    if sym not in top_level:
                        continue
                    df = raw[sym]
                else:
                    df = raw
                df = df.dropna(subset=["Open", "Close"])
                future = df[df.index.strftime("%Y-%m-%d") > as_of_date]
                if future.empty:
                    continue

                base_close = float(it["price"])
                t1_row = future.iloc[0]
                t1_date = future.index[0].strftime("%Y-%m-%d")
                if next_day_date_found is None:
                    next_day_date_found = t1_date

                t1_open = _safe_float(t1_row["Open"])
                t1_close = _safe_float(t1_row["Close"])
                next_ret = (
                    round(((t1_close - base_close) / base_close) * 100.0, 2)
                    if t1_close is not None and base_close > 0
                    else None
                )

                after5_ret = None
                horizon_d = None
                if len(future) >= 2 and t1_open is not None and t1_open > 0:
                    target_idx = min(4, len(future) - 1)  # 5th future trading day or latest available
                    exit_close = _safe_float(future.iloc[target_idx]["Close"])
                    if exit_close is not None:
                        after5_ret = round(((exit_close - t1_open) / t1_open) * 100.0, 2)
                        horizon_d = target_idx + 1
                        if horizon_d > max_horizon_days:
                            max_horizon_days = horizon_d

                rec = {
                    "nextDayDate": t1_date,
                    "nextDayReturnPct": next_ret,
                    "after5dReturnPct": after5_ret,
                    "after5dDays": horizon_d,
                }
                fwd_map[sym] = rec
                it.update(rec)
                if next_ret is not None:
                    next_day_rets.append(next_ret)
                if after5_ret is not None:
                    after5_rets.append(after5_ret)
    except Exception:
        pass

    summary = {
        "nextDayDate": next_day_date_found,
        "nextDayCount": len(next_day_rets),
        "nextDayWinRate": round((sum(1 for x in next_day_rets if x > 0) / len(next_day_rets)) * 100.0, 1)
        if next_day_rets
        else None,
        "nextDayDropRate": round((sum(1 for x in next_day_rets if x < 0) / len(next_day_rets)) * 100.0, 1)
        if next_day_rets
        else None,
        "nextDayAvgPct": round(sum(next_day_rets) / len(next_day_rets), 2) if next_day_rets else None,
        "after5dCount": len(after5_rets),
        "after5dWinRate": round((sum(1 for x in after5_rets if x > 0) / len(after5_rets)) * 100.0, 1)
        if after5_rets
        else None,
        "after5dDropRate": round((sum(1 for x in after5_rets if x < 0) / len(after5_rets)) * 100.0, 1)
        if after5_rets
        else None,
        "after5dAvgPct": round(sum(after5_rets) / len(after5_rets), 2) if after5_rets else None,
        "after5dLabel": f"{max_horizon_days}日表現(隔日開買)" if max_horizon_days > 0 else "5日表現",
    }
    _set_cache(cache_key, (fwd_map, summary))
    return summary


def _fetch_mops_month_rev(ym: tuple[int, int]) -> tuple[str, dict[str, dict[str, float | None]]]:
    """Fetch a single month's official TWSE listed revenue table from MOPS (all ~1,000 stocks in 1 request)."""
    import io as _io

    y, m = ym
    roc_y = y - 1911
    key = f"{y:04d}-{m:02d}"
    cache_key = f"mops_month_rev:{key}"
    cached = _get_cache(cache_key, 43200)
    if cached is not None:
        return key, cached

    url = f"https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_{roc_y}_{m}_0.html"
    try:
        r = httpx.get(url, timeout=12.0, headers={"User-Agent": "Mozilla/5.0"})
        if r.status_code != 200:
            return key, {}
        r.encoding = "big5"
        dfs = pd.read_html(_io.StringIO(r.text))
        out: dict[str, dict[str, float | None]] = {}
        for df in dfs:
            if df.shape[1] < 10 or len(df) < 2:
                continue
            for _, row in df.iterrows():
                code = str(row.iloc[0]).strip()
                if not (code.isdigit() and len(code) == 4):
                    continue

                def _pf(v: Any) -> float | None:
                    if v is None or (isinstance(v, float) and math.isnan(v)):
                        return None
                    s = str(v).strip().replace(",", "").replace("%", "")
                    if not s or s in ("-", "--", "不適用", "nan", "None"):
                        return None
                    try:
                        return float(s)
                    except ValueError:
                        return None

                rev = _pf(row.iloc[2])
                mom = _pf(row.iloc[5])
                yoy = _pf(row.iloc[6])
                if rev is not None and rev > 0:
                    out[code] = {"rev": rev, "mom": mom, "yoy": yoy}
        if out:
            _set_cache(cache_key, out)
        return key, out
    except Exception:
        return key, {}


def _load_monthly_revenue_map(as_of: str | None = None) -> dict[str, dict[str, Any]]:
    """
    Build zero-lookahead monthly revenue features for all TWSE listed stocks up to as_of.
    Taiwan statutory announcement deadline is the 10th of M+1, so Month M revenue is only
    considered publicly known starting on the 11th of Month M+1.
    """
    if as_of:
        try:
            ref_dt = datetime.strptime(as_of, "%Y-%m-%d").date()
        except ValueError:
            ref_dt = datetime.now(TW_TZ).date()
    else:
        ref_dt = datetime.now(TW_TZ).date()

    # Determine latest publicly announced revenue month (zero-lookahead)
    y, m = ref_dt.year, ref_dt.month
    shift = 1 if ref_dt.day >= 11 else 2
    for _ in range(shift):
        m -= 1
        if m == 0:
            m = 12
            y -= 1

    latest_ym = f"{y:04d}-{m:02d}"
    map_cache_key = f"mops_rev_features:{latest_ym}"
    cached_map = _get_cache(map_cache_key, 43200)
    if cached_map is not None:
        return cached_map

    # Fetch 13 months ending at latest_ym (latest month + 12 prior months for 12M high check)
    months: list[tuple[int, int]] = []
    cy, cm = y, m
    for _ in range(13):
        months.append((cy, cm))
        cm -= 1
        if cm == 0:
            cm = 12
            cy -= 1
    months.reverse()

    # Load/update lightweight disk cache so restarts are instant
    disk_file = Path(__file__).resolve().parent / "data" / "mops_rev_cache.json"
    disk_data: dict[str, dict[str, dict[str, float | None]]] = {}
    if disk_file.exists():
        try:
            disk_data = json.loads(disk_file.read_text(encoding="utf-8"))
        except Exception:
            disk_data = {}

    missing = [ym for ym in months if f"{ym[0]:04d}-{ym[1]:02d}" not in disk_data]
    if missing:
        with ThreadPoolExecutor(max_workers=6) as pool:
            for key, data in pool.map(_fetch_mops_month_rev, missing):
                if data:
                    disk_data[key] = data
        try:
            disk_file.parent.mkdir(parents=True, exist_ok=True)
            disk_file.write_text(json.dumps(disk_data, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    month_keys = [f"{yy:04d}-{mm:02d}" for yy, mm in months]
    latest_data = disk_data.get(latest_ym) or {}
    if not latest_data:
        return {}

    features: dict[str, dict[str, Any]] = {}
    prior_keys = month_keys[:-1]
    for code, rec in latest_data.items():
        rev = rec.get("rev")
        yoy = rec.get("yoy")
        mom = rec.get("mom")
        prior_revs = [
            float(disk_data[pk][code]["rev"])
            for pk in prior_keys
            if pk in disk_data and code in disk_data[pk] and disk_data[pk][code].get("rev") is not None
        ]
        is_12m_high = bool(len(prior_revs) >= 10 and rev is not None and float(rev) > max(prior_revs))
        is_rev_high_yoy20 = bool(is_12m_high and yoy is not None and float(yoy) >= 20.0)
        features[code] = {
            "revYm": latest_ym,
            "revYoyPct": round(float(yoy), 1) if yoy is not None else None,
            "revMomPct": round(float(mom), 1) if mom is not None else None,
            "isRev12mHigh": is_12m_high,
            "isRevHighYoy20": is_rev_high_yoy20,
        }

    _set_cache(map_cache_key, features)
    return features


def _fetch_one_tdcc_weekly(code: str) -> tuple[str, list[dict[str, Any]]]:
    """Fetch weekly >=400 lots TDCC history for one stock (used for 4-week whale accumulation delta)."""
    import io as _io
    import re as _re

    url = f"https://norway.twsthr.info/StockHolders.aspx?stock={code}"
    try:
        r = httpx.get(url, timeout=10.0, headers={"User-Agent": "Mozilla/5.0"})
        if r.status_code != 200:
            return code, []
        dfs = pd.read_html(_io.StringIO(r.text))
        target = next((df for df in dfs if len(df) > 20 and df.shape[1] >= 14), None)
        if target is None:
            return code, []
        rows: list[dict[str, Any]] = []
        for _, row in target.iterrows():
            ds = str(row.iloc[2]).strip()
            if not _re.match(r"^\d{8}$", ds):
                continue
            date_fmt = f"{ds[:4]}-{ds[4:6]}-{ds[6:8]}"
            if date_fmt < "2024-09-01":
                continue
            raw_w = str(row.iloc[7]).strip().replace(",", "").replace("%", "")
            try:
                w400 = float(raw_w)
            except ValueError:
                continue
            rows.append({"date": date_fmt, "w400": w400})
        rows.sort(key=lambda x: x["date"])
        return code, rows
    except Exception:
        return code, []


def _load_whale_4w_delta_map(codes: list[str], as_of: str | None = None) -> dict[str, float]:
    """
    Compute 4-week >=400 lots whale shareholding change (percentage points) for candidate codes
    using zero-lookahead weekly TDCC history (cached on disk in backend/data/tdcc_weekly_cache.json).
    """
    if not codes:
        return {}
    ref_date = as_of or datetime.now(TW_TZ).strftime("%Y-%m-%d")
    disk_file = Path(__file__).resolve().parent / "data" / "tdcc_weekly_cache.json"
    disk_data: dict[str, list[dict[str, Any]]] = {}
    if disk_file.exists():
        try:
            disk_data = json.loads(disk_file.read_text(encoding="utf-8"))
        except Exception:
            disk_data = {}

    # Refresh any candidate missing or older than 8 days from ref_date
    ref_dt = datetime.strptime(ref_date, "%Y-%m-%d")
    to_fetch: list[str] = []
    for c in codes:
        wlist = disk_data.get(c)
        if not wlist or len(wlist) < 5:
            to_fetch.append(c)
        else:
            last_dt = datetime.strptime(wlist[-1]["date"], "%Y-%m-%d")
            if (ref_dt - last_dt).days > 8 and not as_of:
                to_fetch.append(c)

    if to_fetch:
        updated = False
        with ThreadPoolExecutor(max_workers=5) as pool:
            for code, rows in pool.map(_fetch_one_tdcc_weekly, to_fetch):
                if rows:
                    disk_data[code] = rows
                    updated = True
        if updated:
            try:
                disk_file.parent.mkdir(parents=True, exist_ok=True)
                disk_file.write_text(json.dumps(disk_data, ensure_ascii=False), encoding="utf-8")
            except Exception:
                pass

    deltas: dict[str, float] = {}
    for c in codes:
        wlist = disk_data.get(c)
        if not wlist or len(wlist) < 5:
            continue
        # Latest weekly report strictly <= ref_date (zero lookahead)
        valid = [w for w in wlist if w["date"] <= ref_date]
        if len(valid) < 5:
            continue
        delta_4w = float(valid[-1]["w400"]) - float(valid[-5]["w400"])
        deltas[c] = round(delta_4w, 2)
    return deltas


def _load_screener_universe(force_refresh: bool = False, as_of: str | None = None) -> dict[str, Any]:
    """Fetch last 6 TWSE trading days up to as_of + BWIBBU valuation + TDCC whale % for full-market screening."""
    cache_key = f"tw_screener_universe:{as_of or 'latest'}"
    if not force_refresh:
        cached = _get_cache(cache_key, SCREENER_TTL)
        if cached is not None:
            return cached

    if as_of:
        try:
            anchor_date = datetime.strptime(as_of, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(status_code=400, detail="基準日格式錯誤，請使用 YYYY-MM-DD")
        today = min(anchor_date, datetime.now(TW_TZ).date())
    else:
        today = datetime.now(TW_TZ).date()

    candidates: list[str] = []
    cur = today
    while len(candidates) < 12:
        if cur.weekday() < 5:
            candidates.append(cur.strftime("%Y%m%d"))
        cur -= timedelta(days=1)

    valid_days: list[tuple[str, dict[str, dict[str, Any]], dict[str, dict[str, Any]], dict[str, dict[str, Any]]]] = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        f_bwibbu = pool.submit(_load_bwibbu_map)
        f_whale = pool.submit(_load_tdcc_over400_map)
        f_sector = pool.submit(_load_sector_map)
        f_rev = pool.submit(_load_monthly_revenue_map, as_of)
        f_mkt = pool.submit(_fetch_taiex_regime, as_of)
        f_sox = pool.submit(_fetch_sox_regime, as_of)

        for res in pool.map(_fetch_twse_day_bundle, candidates[:8]):
            if res is not None:
                valid_days.append(res)
        if len(valid_days) < 6:
            for res in pool.map(_fetch_twse_day_bundle, candidates[8:]):
                if res is not None:
                    valid_days.append(res)

        bwibbu_map = f_bwibbu.result()
        whale_map = f_whale.result()
        sector_map = f_sector.result()
        rev_map = f_rev.result()
        market_ret_5d, market_above_ma20 = f_mkt.result()
        sox_ret_5d, sox_above_ma20 = f_sox.result()

    valid_days.sort(key=lambda x: x[0], reverse=True)
    valid_days = valid_days[:6]

    if not valid_days:
        raise HTTPException(status_code=503, detail="目前無法取得該基準日前後的證交所全市場資料，請換一個交易日再試")

    trading_dates = [d[0] for d in valid_days]
    as_of_date = trading_dates[0]
    latest_t86 = valid_days[0][1]
    latest_mi = valid_days[0][2]
    latest_margin = valid_days[0][3]
    oldest_mi = valid_days[-1][2] if len(valid_days) >= 2 else {}

    # Bulk-compute BB/RSI14/KD/20D-High technicals up to as_of_date for top 180 liquid non-ETF stocks
    top_liquid_codes = [
        c
        for c, m in sorted(
            [(code, mi) for code, mi in latest_mi.items() if not code.startswith("00") and mi["volume"] >= 500],
            key=lambda x: x[1]["tradeValue"],
            reverse=True,
        )[:180]
    ]
    tech_map = _load_screener_technicals(top_liquid_codes, as_of=as_of_date, force_refresh=force_refresh)

    # Compute 4-week >=400 lots whale delta for revenue-12M-high + above-MA20 candidates (EXP-011)
    rev_whale_candidates = [
        c
        for c in top_liquid_codes
        if (rev_map.get(c) or {}).get("isRev12mHigh") and (tech_map.get(c) or {}).get("aboveMa20") is True
    ]
    whale_4w_map = _load_whale_4w_delta_map(rev_whale_candidates, as_of=as_of_date)

    items: list[dict[str, Any]] = []
    for code, mi in latest_mi.items():
        if mi["close"] is None:
            continue
        symbol = f"{code}.TW"
        name = TW_STOCK_NAMES.get(symbol) or mi["name"] or code
        is_etf = code.startswith("00")
        close_p = mi["close"]

        vol_today = mi["volume"]
        prior_vols = [day_mi[code]["volume"] for _, _, day_mi, _ in valid_days[1:] if code in day_mi]
        avg_vol_5 = round(sum(prior_vols) / len(prior_vols)) if prior_vols else 0
        vol_ratio = round(vol_today / avg_vol_5, 2) if avg_vol_5 > 0 else 0.0

        def _calc_streak(field: str) -> int:
            streak = 0
            for _, day_t86, _, _ in valid_days:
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
        total_2d = sum((d[1].get(code) or {}).get("total", 0) for d in valid_days[:2])

        # Consecutive down / up days
        down_streak = 0
        for _, _, day_mi, _ in valid_days:
            rec_m = day_mi.get(code)
            if rec_m and (rec_m.get("change") or 0) < 0:
                down_streak += 1
            else:
                break

        up_streak = 0
        for _, _, day_mi, _ in valid_days:
            rec_m = day_mi.get(code)
            if rec_m and (rec_m.get("change") or 0) > 0:
                up_streak += 1
            else:
                break

        # Consecutive margin decrease days
        margin_down_streak = 0
        for _, _, _, day_mg in valid_days:
            rec_mg = day_mg.get(code)
            if rec_mg and (rec_mg.get("marginChg") or 0) < 0:
                margin_down_streak += 1
            else:
                break

        mg_info = latest_margin.get(code) or {}
        margin_bal = int(mg_info.get("marginBal", 0))
        margin_chg = int(mg_info.get("marginChg", 0))
        margin_chg_pct = float(mg_info.get("marginChgPct", 0.0))
        margin_util_pct = float(mg_info.get("marginUtilPct", 0.0))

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
        tech_info = tech_map.get(code) or {}
        k_val_cur = tech_info.get("kVal")
        is_oversold_inst = bool(
            down_streak >= 3 and ret_5d is not None and ret_5d <= -5.0 and total_2d > 0
        )
        is_div_overbought = bool(tech_info.get("isDivOverbought", False))
        is_up3_upper_shadow = bool(up_streak >= 3 and bool(tech_info.get("isUpperShadowSpike", False)))
        is_bear_mkt_up3 = bool(market_above_ma20 is False and up_streak >= 3)

        # Backtest Standard v1.0 certified margin strategies (EXP-006)
        is_margin_flush = (margin_chg_pct <= -5.0) and (margin_chg <= -200)
        is_kd_oversold = (k_val_cur is not None) and (k_val_cur < 25.0)
        is_margin_triple_buy = bool(is_margin_flush and total_2d > 0 and is_kd_oversold)
        is_margin_inst_buy = bool(margin_down_streak >= 3 and margin_bal >= 300 and total_5d > 0 and is_kd_oversold)
        is_margin_flush_oversold = bool(is_margin_flush and is_kd_oversold)
        is_high_margin_surge = bool(margin_util_pct >= 40.0 and ret_5d is not None and ret_5d >= 8.0)

        items.append(
            {
                "symbol": symbol,
                "code": code,
                "name": name,
                "sector": sector_map.get(code, ""),
                "aboveMa20": tech_info.get("aboveMa20"),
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
                "total2d": total_2d,
                "foreignStreak": foreign_streak,
                "trustStreak": trust_streak,
                "totalStreak": total_streak,
                "downStreak": down_streak,
                "upStreak": up_streak,
                "marginChg": margin_chg,
                "marginChgPct": margin_chg_pct,
                "marginUtilPct": margin_util_pct,
                "marginDownStreak": margin_down_streak,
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
                "rsi14": tech_info.get("rsi14"),
                "kVal": k_val_cur,
                "bbWidth": tech_info.get("bbWidth"),
                "obvWeak": bool(tech_info.get("obvWeak", False)),
                "upperShadowPct": tech_info.get("upperShadowPct"),
                "isTripleOversold": bool(tech_info.get("isTripleOversold", False)),
                "isOversoldInst": is_oversold_inst,
                "isSqueezeBreakout": bool(tech_info.get("isSqueezeBreakout", False)),
                "isDivOverbought": is_div_overbought,
                "isUp3UpperShadow": is_up3_upper_shadow,
                "isBearMktUp3": is_bear_mkt_up3,
                "isMarginTripleBuy": is_margin_triple_buy,
                "isMarginInstBuy": is_margin_inst_buy,
                "isMarginFlushOversold": is_margin_flush_oversold,
                "isHighMarginSurge": is_high_margin_surge,
                "revYm": (rev_map.get(code) or {}).get("revYm"),
                "revYoyPct": (rev_map.get(code) or {}).get("revYoyPct"),
                "revMomPct": (rev_map.get(code) or {}).get("revMomPct"),
                "isRev12mHigh": bool((rev_map.get(code) or {}).get("isRev12mHigh", False)),
                "isRevHighYoy20": bool((rev_map.get(code) or {}).get("isRevHighYoy20", False)),
                "whale4wDelta": whale_4w_map.get(code),
                "isRevWhaleBreakout": bool(
                    (rev_map.get(code) or {}).get("isRev12mHigh")
                    and tech_info.get("aboveMa20") is True
                    and whale_4w_map.get(code) is not None
                    and whale_4w_map[code] >= 2.0
                ),
            }
        )

    # Top-Down Market Breadth (% of top liquid stocks above MA20) & Sector Momentum Rankings
    breadth_vals = [it["aboveMa20"] for it in items if it.get("aboveMa20") is not None]
    market_breadth_pct = (
        round((sum(1 for b in breadth_vals if b) / len(breadth_vals)) * 100.0, 1)
        if breadth_vals
        else None
    )

    sec_buckets: dict[str, list[dict[str, Any]]] = {}
    for it in items:
        sec = it.get("sector") or ""
        if sec and not it["isEtf"] and it["volume"] >= 500 and it["return5d"] is not None:
            sec_buckets.setdefault(sec, []).append(it)

    sector_stats: list[dict[str, Any]] = []
    for sec, bucket in sec_buckets.items():
        if len(bucket) < 3:
            continue
        avg_r5 = round(sum(float(x["return5d"]) for x in bucket) / len(bucket), 2)
        b_list = [x["aboveMa20"] for x in bucket if x.get("aboveMa20") is not None]
        sec_br = round((sum(1 for b in b_list if b) / len(b_list)) * 100.0, 1) if b_list else None
        sector_stats.append(
            {
                "sector": sec,
                "count": len(bucket),
                "avgReturn5d": avg_r5,
                "breadthPct": sec_br,
            }
        )
    sector_stats.sort(key=lambda x: x["avgReturn5d"], reverse=True)
    top_sectors = [s for s in sector_stats[:4] if s["avgReturn5d"] > 0]
    weak_sectors = [s for s in reversed(sector_stats[-3:]) if s["avgReturn5d"] < 0]
    hot_sector_names = {s["sector"] for s in top_sectors[:3]}
    weak_sector_names = {s["sector"] for s in weak_sectors[:3]}

    for it in items:
        sec = it.get("sector") or ""
        is_hot = sec in hot_sector_names
        is_weak = sec in weak_sector_names
        it["isHotSector"] = is_hot
        it["isWeakSector"] = is_weak

        # EXP-008 Calibrated Multi-Factor AI Score (Backtest Standard v1.0, exact parity with quantEngine.ts)
        ai_score = 0
        ai_factors: list[str] = []
        k_val = it.get("kVal")
        is_kd_ov = k_val is not None and k_val < 25.0
        is_kd_ob = k_val is not None and k_val > 80.0
        is_mg_flush = (it.get("marginChgPct") or 0.0) <= -5.0 and (it.get("marginChg") or 0) <= -200
        mg_down3 = (it.get("marginDownStreak") or 0) >= 3
        has_bull = bool(it["isMarginTripleBuy"] or it["isMarginInstBuy"] or it["isMarginFlushOversold"])
        has_bear = bool(it["isHighMarginSurge"] or it["isBearMktUp3"] or it["isDivOverbought"])
        is_up3 = (it.get("upStreak") or 0) >= 3
        is_surge5d = it.get("return5d") is not None and float(it["return5d"]) >= 8.0
        is_high_mg_util = (it.get("marginUtilPct") or 0.0) >= 40.0

        if has_bull:
            ai_score += 3
            bull_names: list[str] = []
            if it["isMarginTripleBuy"]:
                bull_names.append("三維極致抄底")
            if it["isMarginInstBuy"]:
                bull_names.append("資減法人低接")
            if it["isMarginFlushOversold"]:
                bull_names.append("融資斷頭超賣")
            ai_factors.append(f"+3 v1.0多方({'、'.join(bull_names)})")
        if is_mg_flush or mg_down3:
            ai_score += 1
            if is_mg_flush:
                ai_factors.append(f"+1 融資急減({it.get('marginChgPct', 0):.1f}%)")
            else:
                ai_factors.append(f"+1 融資連{it.get('marginDownStreak', 3)}日減")
        if is_kd_ov:
            ai_score += 1
            ai_factors.append(f"+1 KD超賣(K{k_val:.0f})")
        if market_above_ma20 is True and (market_breadth_pct is None or (45.0 <= market_breadth_pct <= 75.0)):
            ai_score += 1
            ai_factors.append(
                f"+1 大盤廣度健康({market_breadth_pct:.0f}%)"
                if market_breadth_pct is not None
                else "+1 大盤站上月線"
            )
        if is_hot and not is_kd_ob:
            ai_score += 1
            ai_factors.append(f"+1 風口族群({sec})")

        if has_bear:
            ai_score -= 3
            bear_names: list[str] = []
            if it["isHighMarginSurge"]:
                bear_names.append("高融資急漲避雷")
            if it["isBearMktUp3"]:
                bear_names.append("弱勢盤連漲誘多")
            if it["isDivOverbought"]:
                bear_names.append("高檔量價背離")
            ai_factors.append(f"-3 v1.0避雷({'、'.join(bear_names)})")
        if market_breadth_pct is not None and market_breadth_pct < 40.0 and is_up3:
            ai_score -= 2
            ai_factors.append(f"-2 弱盤逆漲{it.get('upStreak', 3)}日")
        if market_breadth_pct is not None and (market_breadth_pct < 40.0 or market_breadth_pct > 75.0):
            ai_score -= 1
            ai_factors.append(
                f"-1 市場廣度偏弱({market_breadth_pct:.0f}%)"
                if market_breadth_pct < 40.0
                else f"-1 市場廣度過熱({market_breadth_pct:.0f}%)"
            )
        elif market_above_ma20 is False and market_breadth_pct is None:
            ai_score -= 1
            ai_factors.append("-1 大盤跌破月線")
        if is_high_mg_util or (is_kd_ob and is_surge5d):
            ai_score -= 1
            ai_factors.append(
                f"-1 高融資使用率({it.get('marginUtilPct', 0):.0f}%)"
                if is_high_mg_util
                else f"-1 高檔急漲過熱(5日+{it.get('return5d', 0):.1f}%)"
            )
        if is_weak:
            ai_score -= 1
            ai_factors.append(f"-1 弱勢族群({sec})")

        if ai_score >= 4:
            ai_badge = "強烈偏多"
        elif ai_score >= 2:
            ai_badge = "偏多觀察"
        elif ai_score >= 0:
            ai_badge = "中性觀望"
        elif ai_score >= -2:
            ai_badge = "偏弱保守"
        else:
            ai_badge = "高檔警戒"

        it["aiScore"] = ai_score
        it["aiBadge"] = ai_badge
        it["aiFactors"] = ai_factors

    universe = {
        "asOfDate": as_of_date,
        "tradingDays": trading_dates,
        "totalScanned": len(items),
        "marketReturn5d": market_ret_5d,
        "marketAboveMa20": market_above_ma20,
        "marketBreadthPct": market_breadth_pct,
        "soxReturn5d": sox_ret_5d,
        "soxAboveMa20": sox_above_ma20,
        "topSectors": top_sectors,
        "weakSectors": weak_sectors,
        "items": items,
    }
    _set_cache(cache_key, universe)
    return universe


@app.get("/api/screener")
def get_screener(
    strategy: str = Query(
        "ai_bull",
        pattern="^(ai_bull|ai_bear|rev_12m_high|margin_triple_buy|margin_inst_buy|margin_flush_oversold|high_margin_surge|triple_oversold|oversold_inst|squeeze_breakout|div_overbought|up3_upper_shadow|bear_mkt_up3|turnover|institutional|trust_first|volume|co_buy|resonance|rs_leader|value_div)$",
    ),
    investor: str = Query("total", pattern="^(total|foreign|trust)$"),
    min_streak: int = Query(3, ge=1, le=6),
    min_vol_ratio: float = Query(2.0, ge=1.2, le=10.0),
    min_volume: int = Query(1000, ge=0, le=50000),
    exclude_etf: bool = Query(True),
    only_up: bool = Query(False),
    as_of: str | None = Query(None, pattern="^\\d{4}-\\d{2}-\\d{2}$"),
    limit: int = Query(60, ge=10, le=150),
    refresh: bool = Query(False),
) -> dict[str, Any]:
    universe = _load_screener_universe(force_refresh=refresh, as_of=as_of)
    base_items: list[dict[str, Any]] = [
        it
        for it in universe["items"]
        if (not exclude_etf or not it["isEtf"])
        and it["volume"] >= min_volume
        and (not only_up or (it["change"] or 0) > 0)
    ]

    streak_field = f"{investor}Streak"
    sum_field = f"{investor}5d"

    ai_bull_matches = [it for it in base_items if (it.get("aiScore") or 0) >= 4]
    ai_bear_matches = [it for it in base_items if (it.get("aiScore") or 0) <= -3]
    rev_12m_high_matches = [it for it in base_items if it.get("isRevWhaleBreakout")]
    margin_triple_buy_matches = [it for it in base_items if it["isMarginTripleBuy"]]
    margin_inst_buy_matches = [it for it in base_items if it["isMarginInstBuy"]]
    margin_flush_oversold_matches = [it for it in base_items if it["isMarginFlushOversold"]]
    high_margin_surge_matches = [it for it in base_items if it["isHighMarginSurge"]]
    triple_oversold_matches = [it for it in base_items if it["isTripleOversold"]]
    oversold_inst_matches = [it for it in base_items if it["isOversoldInst"]]
    squeeze_breakout_matches = [it for it in base_items if it["isSqueezeBreakout"]]
    div_overbought_matches = [it for it in base_items if it["isDivOverbought"]]
    up3_upper_shadow_matches = [it for it in base_items if it["isUp3UpperShadow"]]
    bear_mkt_up3_matches = [it for it in base_items if it["isBearMktUp3"]]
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

    if strategy == "ai_bull":
        filtered = sorted(
            ai_bull_matches,
            key=lambda x: (x.get("aiScore") or 0, x["total5d"], x["tradeValue"]),
            reverse=True,
        )
    elif strategy == "ai_bear":
        filtered = sorted(
            ai_bear_matches,
            key=lambda x: (-(x.get("aiScore") or 0), x["marginUtilPct"] or 0, x["return5d"] or 0),
            reverse=True,
        )
    elif strategy == "rev_12m_high":
        filtered = sorted(
            rev_12m_high_matches,
            key=lambda x: (x.get("whale4wDelta") or -999, x.get("revYoyPct") or -999, x["tradeValue"]),
            reverse=True,
        )
    elif strategy == "margin_triple_buy":
        filtered = sorted(
            margin_triple_buy_matches,
            key=lambda x: (x["total2d"], -(x["marginChgPct"] or 0)),
            reverse=True,
        )
    elif strategy == "margin_inst_buy":
        filtered = sorted(
            margin_inst_buy_matches,
            key=lambda x: (x["marginDownStreak"], x["total5d"]),
            reverse=True,
        )
    elif strategy == "margin_flush_oversold":
        filtered = sorted(
            margin_flush_oversold_matches,
            key=lambda x: (x["marginChgPct"] if x["marginChgPct"] is not None else 0, x["kVal"] if x["kVal"] is not None else 999),
        )
    elif strategy == "high_margin_surge":
        filtered = sorted(
            high_margin_surge_matches,
            key=lambda x: (x["marginUtilPct"] or 0, x["return5d"] or 0),
            reverse=True,
        )
    elif strategy == "triple_oversold":
        filtered = sorted(
            triple_oversold_matches,
            key=lambda x: (x["rsi14"] if x["rsi14"] is not None else 999, x["kVal"] if x["kVal"] is not None else 999),
        )
    elif strategy == "oversold_inst":
        filtered = sorted(
            oversold_inst_matches,
            key=lambda x: (x["total2d"], -(x["return5d"] or 0)),
            reverse=True,
        )
    elif strategy == "squeeze_breakout":
        filtered = sorted(
            squeeze_breakout_matches,
            key=lambda x: (x["volumeRatio"], x["tradeValue"]),
            reverse=True,
        )
    elif strategy == "div_overbought":
        filtered = sorted(
            div_overbought_matches,
            key=lambda x: (x["kVal"] if x["kVal"] is not None else -1, x["tradeValue"]),
            reverse=True,
        )
    elif strategy == "up3_upper_shadow":
        filtered = sorted(
            up3_upper_shadow_matches,
            key=lambda x: (x["upperShadowPct"] or 0, x["volumeRatio"]),
            reverse=True,
        )
    elif strategy == "bear_mkt_up3":
        filtered = sorted(
            bear_mkt_up3_matches,
            key=lambda x: (x["return5d"] or 0, x["upStreak"]),
            reverse=True,
        )
    elif strategy == "turnover":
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

    sliced = [dict(x) for x in filtered[:limit]]
    is_historical = bool(as_of)
    forward_summary = None
    if is_historical:
        forward_summary = _attach_forward_outcomes(sliced, universe["asOfDate"])
        if forward_summary["nextDayCount"] == 0:
            is_historical = False
            forward_summary = None

    return {
        "asOfDate": universe["asOfDate"],
        "requestedDate": as_of,
        "isHistorical": is_historical,
        "tradingDays": universe["tradingDays"],
        "totalScanned": universe["totalScanned"],
        "marketReturn5d": universe["marketReturn5d"],
        "marketAboveMa20": universe["marketAboveMa20"],
        "marketBreadthPct": universe.get("marketBreadthPct"),
        "soxReturn5d": universe.get("soxReturn5d"),
        "soxAboveMa20": universe.get("soxAboveMa20"),
        "topSectors": universe.get("topSectors", []),
        "weakSectors": universe.get("weakSectors", []),
        "strategy": strategy,
        "counts": {
            "ai_bull": len(ai_bull_matches),
            "ai_bear": len(ai_bear_matches),
            "rev_12m_high": len(rev_12m_high_matches),
            "margin_triple_buy": len(margin_triple_buy_matches),
            "margin_inst_buy": len(margin_inst_buy_matches),
            "margin_flush_oversold": len(margin_flush_oversold_matches),
            "high_margin_surge": len(high_margin_surge_matches),
            "triple_oversold": len(triple_oversold_matches),
            "oversold_inst": len(oversold_inst_matches),
            "squeeze_breakout": len(squeeze_breakout_matches),
            "div_overbought": len(div_overbought_matches),
            "up3_upper_shadow": len(up3_upper_shadow_matches),
            "bear_mkt_up3": len(bear_mkt_up3_matches),
            "turnover": min(len(turnover_matches), limit),
            "institutional": len(inst_matches),
            "trust_first": len(trust_first_matches),
            "volume": len(vol_matches),
            "co_buy": len(co_buy_matches),
            "resonance": len(resonance_matches),
            "rs_leader": len(rs_matches),
            "value_div": len(value_div_matches),
        },
        "forwardSummary": forward_summary,
        "results": sliced,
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
                        "bestBid": bids[0]["price"] if bids else None,
                        "bestAsk": asks[0]["price"] if asks else None,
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
                "bestBid": live.get("bestBid"),
                "bestAsk": live.get("bestAsk"),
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


# --- Proactive Intraday Alert Monitor ---
DEFAULT_ALERT_CONFIG: dict[str, Any] = {
    "enabled": True,
    "intervalSeconds": 60,
    "cooldownMinutes": 30,
    "rules": {
        "watchlistChangePct": 4.0,
        "watchlistSwingPct": 2.0,
        "watchlistLimitAlert": True,
        "mainstreamVolRatio": 2.5,
        "mainstreamMinGainPct": 2.5,
        "mainstreamLimitUp": True,
        "largeBuyAlert": True,
        "largeSellAlert": True,
        "largeOrderMinWan": 3000,
    },
    "priceTargets": [],
}

_alert_events: list[dict[str, Any]] = []
_alert_cooldowns: dict[tuple[str, str], float] = {}
_recent_price_history: dict[str, deque[tuple[float, float]]] = {}
_prev_volume_snapshot: dict[str, tuple[float, int, float]] = {}
_alert_monitor_status: dict[str, Any] = {
    "lastScanAt": None,
    "scanCount": 0,
}


class PriceTargetModel(BaseModel):
    id: str
    symbol: str
    name: str
    direction: str = Field(..., pattern="^(above|below)$")
    targetPrice: float = Field(..., gt=0)
    enabled: bool = True


class AlertRulesModel(BaseModel):
    watchlistChangePct: float = Field(4.0, ge=0, le=10)
    watchlistSwingPct: float = Field(2.0, ge=0, le=10)
    watchlistLimitAlert: bool = True
    mainstreamVolRatio: float = Field(2.5, ge=0, le=10)
    mainstreamMinGainPct: float = Field(2.5, ge=0, le=10)
    mainstreamLimitUp: bool = True
    largeBuyAlert: bool = True
    largeSellAlert: bool = True
    largeOrderMinWan: int = Field(3000, ge=500, le=100000)


class AlertConfigModel(BaseModel):
    enabled: bool = True
    intervalSeconds: int = Field(60, ge=30, le=300)
    cooldownMinutes: int = Field(30, ge=1, le=240)
    rules: AlertRulesModel
    priceTargets: list[PriceTargetModel] = Field(default_factory=list)


def _read_alert_config() -> dict[str, Any]:
    if ALERTS_CONFIG_FILE.exists():
        try:
            parsed = json.loads(ALERTS_CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(parsed, dict) and "rules" in parsed:
                merged = {**DEFAULT_ALERT_CONFIG, **parsed}
                merged["rules"] = {**DEFAULT_ALERT_CONFIG["rules"], **(parsed.get("rules") or {})}
                return merged
        except Exception:
            pass
    return json.loads(json.dumps(DEFAULT_ALERT_CONFIG))


def _write_alert_config(cfg: dict[str, Any]) -> None:
    ALERTS_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = ALERTS_CONFIG_FILE.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(ALERTS_CONFIG_FILE)


def _emit_alert(
    *,
    symbol: str,
    code: str,
    name: str,
    category: str,
    badge: str,
    title: str,
    detail: str,
    price: float | None,
    change_pct: float | None,
    severity: str,
    cooldown_sec: float,
    ignore_cooldown: bool,
) -> bool:
    now_ts = time.time()
    key = (symbol, f"{category}:{badge}")
    if not ignore_cooldown:
        last_ts = _alert_cooldowns.get(key)
        if last_ts is not None and (now_ts - last_ts) < cooldown_sec:
            return False

    _alert_cooldowns[key] = now_ts
    now_tw = datetime.now(TW_TZ)
    ev = {
        "id": f"al_{int(now_ts * 1000)}_{code}_{category}_{len(_alert_events)}",
        "timestamp": int(now_ts * 1000),
        "timeText": now_tw.strftime("%H:%M:%S"),
        "symbol": symbol,
        "code": code,
        "name": name,
        "category": category,
        "badge": badge,
        "title": title,
        "detail": detail,
        "price": price,
        "changePercent": change_pct,
        "severity": severity,
    }
    _alert_events.insert(0, ev)
    if len(_alert_events) > 100:
        del _alert_events[100:]
    return True


def _run_alert_scan(ignore_cooldown: bool = False) -> int:
    cfg = _read_alert_config()
    rules = cfg["rules"]
    cooldown_sec = max(60, int(cfg.get("cooldownMinutes", 30)) * 60)
    now_ts = time.time()
    created = 0

    stored_groups, _ = _read_watchlist_storage()
    groups = stored_groups if stored_groups is not None else DEFAULT_WATCHLIST_GROUPS
    watch_syms: list[str] = []
    seen_s: set[str] = set()
    for g in groups:
        for s in g.get("symbols", []):
            u = str(s).strip().upper()
            if u and u not in seen_s:
                seen_s.add(u)
                watch_syms.append(u)
    for pt in cfg.get("priceTargets", []):
        u = str(pt.get("symbol", "")).strip().upper()
        if u and u not in seen_s:
            seen_s.add(u)
            watch_syms.append(u)

    watch_quotes = _fetch_twse_mis_batch(watch_syms) if watch_syms else {}

    # 1. Custom price targets
    for pt in cfg.get("priceTargets", []):
        if not pt.get("enabled", True):
            continue
        sym = str(pt["symbol"]).upper()
        q = watch_quotes.get(sym)
        if not q or q.get("price") is None:
            continue
        p = float(q["price"])
        tp = float(pt["targetPrice"])
        direction = pt["direction"]
        hit = (direction == "above" and p >= tp) or (direction == "below" and p <= tp)
        if hit:
            dir_text = "突破目標價" if direction == "above" else "跌破目標價"
            if _emit_alert(
                symbol=sym,
                code=q["code"],
                name=q["name"],
                category="price_target",
                badge="到價提醒",
                title=f"{dir_text} {tp:.2f}",
                detail=f"目前報價 {p:.2f}（{q.get('changePercent', 0):+.2f}%）",
                price=p,
                change_pct=q.get("changePercent"),
                severity="high",
                cooldown_sec=cooldown_sec,
                ignore_cooldown=ignore_cooldown,
            ):
                created += 1

    def _check_large_order(
        *,
        sym: str,
        code: str,
        name: str,
        price: float,
        vol_lots: int,
        avg_vol_5d: int,
        change_pct: float | None,
        best_bid: float | None,
        best_ask: float | None,
        is_watchlist: bool,
    ) -> int:
        prev = _prev_volume_snapshot.get(sym)
        _prev_volume_snapshot[sym] = (now_ts, vol_lots, price)
        if not prev:
            return 0
        prev_ts, prev_vol, prev_price = prev
        dt = now_ts - prev_ts
        if dt < 15 or dt > 180:
            return 0
        delta_vol = vol_lots - prev_vol
        if delta_vol < 50:
            return 0

        delta_wan = round((delta_vol * price * 1000.0) / 1e4)
        avg_per_min = max(1.0, (avg_vol_5d / 270.0) if avg_vol_5d > 0 else 20.0)
        vol_mult = round((delta_vol * (60.0 / dt)) / avg_per_min, 1)
        min_wan = int(rules.get("largeOrderMinWan", 3000) or 3000)
        meets_size = (delta_wan >= min_wan) or (is_watchlist and delta_vol >= 200)
        if not (meets_size and vol_mult >= 5.0):
            return 0

        is_buy = (price > prev_price) or (best_ask is not None and price >= best_ask and price >= prev_price)
        is_sell = (price < prev_price) or (best_bid is not None and price <= best_bid and price <= prev_price)

        val_text = f"{delta_wan / 10000:.2f}億" if delta_wan >= 10000 else f"{delta_wan:,}萬"
        if is_buy and rules.get("largeBuyAlert", True):
            if _emit_alert(
                symbol=sym,
                code=code,
                name=name,
                category="large_buy",
                badge="大單買進",
                title=f"1分鐘突發大量買進 +{delta_vol:,} 張（約 {val_text}）",
                detail=f"瞬間量能為平常每分鐘均量 {vol_mult:.1f} 倍 · 價 {prev_price:.2f} → {price:.2f}",
                price=price,
                change_pct=change_pct,
                severity="high",
                cooldown_sec=cooldown_sec,
                ignore_cooldown=ignore_cooldown,
            ):
                return 1
        elif is_sell and rules.get("largeSellAlert", True):
            if _emit_alert(
                symbol=sym,
                code=code,
                name=name,
                category="large_sell",
                badge="大單賣出",
                title=f"1分鐘突發大量賣出 {delta_vol:,} 張（約 {val_text}）",
                detail=f"瞬間量能為平常每分鐘均量 {vol_mult:.1f} 倍 · 價 {prev_price:.2f} → {price:.2f}",
                price=price,
                change_pct=change_pct,
                severity="high",
                cooldown_sec=cooldown_sec,
                ignore_cooldown=ignore_cooldown,
            ):
                return 1
        return 0

    # 2. Watchlist surge / 5-min swing / limit-up-down / sudden large buy-sell
    change_threshold = float(rules.get("watchlistChangePct", 0) or 0)
    swing_threshold = float(rules.get("watchlistSwingPct", 0) or 0)
    checked_large_syms: set[str] = set()
    for sym, q in watch_quotes.items():
        p = q.get("price")
        pct = q.get("changePercent")
        if p is None:
            continue

        checked_large_syms.add(sym)
        bids = q.get("bids") or []
        asks = q.get("asks") or []
        created += _check_large_order(
            sym=sym,
            code=q["code"],
            name=q["name"],
            price=float(p),
            vol_lots=int(q.get("volume") or 0),
            avg_vol_5d=0,
            change_pct=pct,
            best_bid=bids[0]["price"] if bids else None,
            best_ask=asks[0]["price"] if asks else None,
            is_watchlist=True,
        )

        hist = _recent_price_history.setdefault(sym, deque(maxlen=10))
        hist.append((now_ts, float(p)))
        if swing_threshold > 0 and len(hist) >= 2:
            old_ts, old_p = hist[0]
            if (now_ts - old_ts) <= 360 and old_p > 0:
                swing_pct = round(((float(p) - old_p) / old_p) * 100.0, 2)
                if abs(swing_pct) >= swing_threshold:
                    tag = "5分急拉" if swing_pct > 0 else "5分急殺"
                    if _emit_alert(
                        symbol=sym,
                        code=q["code"],
                        name=q["name"],
                        category="swing",
                        badge=tag,
                        title=f"短線 5 分鐘內異動 {swing_pct:+.2f}%",
                        detail=f"由 {old_p:.2f} 快速變動至 {float(p):.2f}",
                        price=float(p),
                        change_pct=pct,
                        severity="high",
                        cooldown_sec=cooldown_sec,
                        ignore_cooldown=ignore_cooldown,
                    ):
                        created += 1

        if rules.get("watchlistLimitAlert", True) and pct is not None and abs(pct) >= 9.5:
            tag = "自選漲停" if pct > 0 else "自選跌停"
            if _emit_alert(
                symbol=sym,
                code=q["code"],
                name=q["name"],
                category="limit",
                badge=tag,
                title=f"逼近或觸及{'漲停' if pct > 0 else '跌停'}（{pct:+.2f}%）",
                detail=f"目前報價 {float(p):.2f} · 成交量 {q.get('volume') or 0:,} 張",
                price=float(p),
                change_pct=pct,
                severity="high",
                cooldown_sec=cooldown_sec,
                ignore_cooldown=ignore_cooldown,
            ):
                created += 1
        elif change_threshold > 0 and pct is not None and abs(pct) >= change_threshold:
            tag = "自選大漲" if pct > 0 else "自選大跌"
            if _emit_alert(
                symbol=sym,
                code=q["code"],
                name=q["name"],
                category="change_pct",
                badge=tag,
                title=f"當日漲跌幅突破 {pct:+.2f}%",
                detail=f"報價 {float(p):.2f} · 成交量 {q.get('volume') or 0:,} 張",
                price=float(p),
                change_pct=pct,
                severity="medium",
                cooldown_sec=cooldown_sec,
                ignore_cooldown=ignore_cooldown,
            ):
                created += 1

    # 3. Mainstream 120-stock live pool radar (volume surge, limit-up & sudden large buy/sell)
    vol_ratio_th = float(rules.get("mainstreamVolRatio", 0) or 0)
    min_gain_th = float(rules.get("mainstreamMinGainPct", 2.5) or 0)
    if (
        vol_ratio_th > 0
        or rules.get("mainstreamLimitUp", True)
        or rules.get("largeBuyAlert", True)
        or rules.get("largeSellAlert", True)
    ):
        try:
            pool = _load_live_screener_pool(force_refresh=False)
            now_tw = datetime.now(TW_TZ)
            after_930 = (now_tw.hour > 9) or (now_tw.hour == 9 and now_tw.minute >= 30) or ignore_cooldown
            surge_added = 0
            limit_added = 0
            for it in pool["items"]:
                if it.get("isEtf") or (it.get("volume") or 0) < 500:
                    continue
                if it["symbol"] not in checked_large_syms:
                    created += _check_large_order(
                        sym=it["symbol"],
                        code=it["code"],
                        name=it["name"],
                        price=float(it["price"]),
                        vol_lots=int(it.get("volume") or 0),
                        avg_vol_5d=int(it.get("avgVolume5d") or 0),
                        change_pct=it.get("changePercent"),
                        best_bid=it.get("bestBid"),
                        best_ask=it.get("bestAsk"),
                        is_watchlist=False,
                    )
                if rules.get("mainstreamLimitUp", True) and it.get("isLimitUp") and limit_added < 5:
                    if _emit_alert(
                        symbol=it["symbol"],
                        code=it["code"],
                        name=it["name"],
                        category="limit",
                        badge="主流漲停",
                        title=f"主流股強勢觸及漲停（{it.get('changePercent', 0):+.2f}%）",
                        detail=f"即時成交值 {it['estTradeValue']:.1f}億 · 預估量比 {it['estVolumeRatio']:.1f}x",
                        price=it["price"],
                        change_pct=it.get("changePercent"),
                        severity="high",
                        cooldown_sec=cooldown_sec,
                        ignore_cooldown=ignore_cooldown,
                    ):
                        created += 1
                        limit_added += 1
                elif (
                    vol_ratio_th > 0
                    and after_930
                    and it["estVolumeRatio"] >= vol_ratio_th
                    and (it.get("changePercent") or 0) >= min_gain_th
                    and surge_added < 5
                ):
                    if _emit_alert(
                        symbol=it["symbol"],
                        code=it["code"],
                        name=it["name"],
                        category="volume_surge",
                        badge="爆量點火",
                        title=f"預估量比 {it['estVolumeRatio']:.1f}x ＋ 漲幅 {it.get('changePercent', 0):+.2f}%",
                        detail=f"即時成交值 {it['estTradeValue']:.1f}億 · 累積 {it['volume']:,} 張",
                        price=it["price"],
                        change_pct=it.get("changePercent"),
                        severity="medium",
                        cooldown_sec=cooldown_sec,
                        ignore_cooldown=ignore_cooldown,
                    ):
                        created += 1
                        surge_added += 1
        except Exception:
            pass

    _alert_monitor_status["lastScanAt"] = int(time.time() * 1000)
    _alert_monitor_status["scanCount"] += 1
    return created


async def _background_alert_monitor() -> None:
    await asyncio.sleep(5)
    while True:
        cfg = _read_alert_config()
        interval = max(30, int(cfg.get("intervalSeconds", 60)))
        try:
            is_open, _ = _tw_market_status()
            if cfg.get("enabled", True) and is_open:
                await asyncio.to_thread(_run_alert_scan, False)
        except Exception:
            pass
        await asyncio.sleep(interval)


def _alerts_payload() -> dict[str, Any]:
    is_open, status_label = _tw_market_status()
    return {
        "config": _read_alert_config(),
        "alerts": _alert_events,
        "status": {
            "isMarketOpen": is_open,
            "marketStatus": status_label,
            "lastScanAt": _alert_monitor_status["lastScanAt"],
            "scanCount": _alert_monitor_status["scanCount"],
        },
    }


@app.get("/api/alerts")
def get_alerts() -> dict[str, Any]:
    return _alerts_payload()


@app.put("/api/alerts/config")
def update_alert_config(body: AlertConfigModel) -> dict[str, Any]:
    cfg = body.model_dump()
    _write_alert_config(cfg)
    return _alerts_payload()


@app.post("/api/alerts/scan")
def scan_alerts_now(ignore_cooldown: bool = Query(True)) -> dict[str, Any]:
    new_count = _run_alert_scan(ignore_cooldown=ignore_cooldown)
    return {**_alerts_payload(), "newCount": new_count}


@app.post("/api/alerts/test")
def send_test_alert() -> dict[str, Any]:
    _emit_alert(
        symbol="2330.TW",
        code="2330",
        name="台積電",
        category="test",
        badge="測試推播",
        title="主動監控時間軸推播測試成功！",
        detail="盤中觸發到價、急拉急殺或主流股爆量點火時，新訊息會持續疊加在最上方，點擊下方個股標籤即可看 K 線。",
        price=None,
        change_pct=None,
        severity="info",
        cooldown_sec=0,
        ignore_cooldown=True,
    )
    return _alerts_payload()


@app.delete("/api/alerts")
def clear_alerts() -> dict[str, Any]:
    _alert_events.clear()
    _alert_cooldowns.clear()
    return _alerts_payload()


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


# ---------------------------------------------------------------------------
# Gemini LLM Deep Analysis Endpoints
# ---------------------------------------------------------------------------

def _mask_api_key(key: str) -> str:
    k = key.strip()
    if len(k) <= 8:
        return "*" * len(k) if k else ""
    return f"{k[:4]}...{k[-4:]}"


def _load_gemini_settings() -> dict[str, Any]:
    file_cfg: dict[str, Any] = {}
    if GEMINI_CONFIG_FILE.exists():
        try:
            file_cfg = json.loads(GEMINI_CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            file_cfg = {}

    file_key = str(file_cfg.get("apiKey", "") or "").strip()
    env_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    api_key = file_key or env_key
    source = "file" if file_key else ("env" if env_key else "none")
    model = str(file_cfg.get("model") or os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip()
    use_search = bool(file_cfg.get("useSearch", True))
    return {
        "apiKey": api_key,
        "source": source,
        "model": model,
        "useSearch": use_search,
    }


def _save_gemini_settings(
    api_key: str | None = None,
    model: str | None = None,
    use_search: bool | None = None,
    clear_key: bool = False,
) -> dict[str, Any]:
    existing: dict[str, Any] = {}
    if GEMINI_CONFIG_FILE.exists():
        try:
            existing = json.loads(GEMINI_CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    if clear_key:
        existing["apiKey"] = ""
    elif api_key is not None and api_key.strip():
        existing["apiKey"] = api_key.strip()

    if model is not None and model.strip():
        existing["model"] = model.strip()
    if use_search is not None:
        existing["useSearch"] = bool(use_search)

    GEMINI_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    GEMINI_CONFIG_FILE.write_text(json.dumps(existing, ensure_ascii=False, indent=2), encoding="utf-8")
    return _load_gemini_settings()


class GeminiConfigPayload(BaseModel):
    apiKey: str | None = None
    model: str | None = None
    useSearch: bool | None = None
    clearKey: bool = False


class GeminiAnalyzePayload(BaseModel):
    symbol: str
    name: str
    code: str
    quote: dict[str, Any] = Field(default_factory=dict)
    quantVerdict: dict[str, Any] = Field(default_factory=dict)
    keyLevels: dict[str, Any] | None = None
    quantMeta: dict[str, Any] | None = None
    chips: dict[str, Any] | None = None
    events: list[dict[str, Any]] = Field(default_factory=list)
    force: bool = False


@app.get("/api/ai/config")
async def get_ai_config():
    cfg = _load_gemini_settings()
    return {
        "configured": bool(cfg["apiKey"]),
        "maskedKey": _mask_api_key(cfg["apiKey"]),
        "source": cfg["source"],
        "model": cfg["model"],
        "useSearch": cfg["useSearch"],
        "availableModels": GEMINI_ALLOWED_MODELS,
    }


@app.put("/api/ai/config")
async def update_ai_config(payload: GeminiConfigPayload):
    cfg = _save_gemini_settings(
        api_key=payload.apiKey,
        model=payload.model,
        use_search=payload.useSearch,
        clear_key=payload.clearKey,
    )
    return {
        "configured": bool(cfg["apiKey"]),
        "maskedKey": _mask_api_key(cfg["apiKey"]),
        "source": cfg["source"],
        "model": cfg["model"],
        "useSearch": cfg["useSearch"],
        "availableModels": GEMINI_ALLOWED_MODELS,
    }


def _build_gemini_prompt(p: GeminiAnalyzePayload, use_search: bool = True) -> str:
    now_dt = datetime.now(TW_TZ)
    now_str = now_dt.strftime("%Y-%m-%d %H:%M (台北時間)")
    today_str = now_dt.strftime("%Y-%m-%d")
    cutoff_str = (now_dt - timedelta(days=45)).strftime("%Y-%m-%d")
    q = p.quote or {}
    kl = p.keyLevels or {}
    qm = p.quantMeta or {}
    qv = p.quantVerdict or {}
    chips = p.chips or {}
    inst = chips.get("institutionalSummary") or {}
    margin = chips.get("latestMargin") or {}
    tdcc = chips.get("tdccSummary") or {}

    factors = qv.get("factors") or []
    factor_str = (
        "、".join(
            f"{'+' if f.get('delta', 0) > 0 else ''}{f.get('delta', 0)}分 {f.get('label', '')}"
            for f in factors
        )
        if factors
        else "無顯著觸發因子"
    )

    recent_events = sorted(
        [e for e in (p.events or []) if str(e.get("date", "")) >= cutoff_str],
        key=lambda e: str(e.get("date", "")),
        reverse=True,
    )[:4]
    events_str = (
        "、".join(
            f"{e.get('date', '')} {e.get('label', '')}({e.get('detail', '')})"
            for e in recent_events
        )
        if recent_events
        else "近 45 日系統無額外標記（請以 Google 搜尋最新公告為準）"
    )

    search_instruction = (
        f"請務必先使用 Google 搜尋工具查詢「{p.name} ({p.code})」截至 {today_str} 最近 30 天內的最新月營收公告（請確認為最新已公布月份，切勿引用過期舊月份營收）、法說會或重大產業新聞，再結合下方即時量化數據撰寫分析。"
        if use_search
        else "請根據以下即時量化數據撰寫精簡、具體、可直接輔助決策的繁體中文深度分析報告。"
    )

    return f"""你是一位資深台股機構級量化與基本面分析師。{search_instruction}

【分析時間】{now_str}（今天是 {today_str}）
【標的】{p.name} ({p.code} / {p.symbol})｜交易所：{q.get('exchange', '台股')}｜所屬族群：{qm.get('sector') or '未分類'}（{'🔥近5日前3強勢風口族群' if qm.get('isHotSector') else ('🧊弱勢族群' if qm.get('isWeakSector') else '一般族群')}）

【即時行情】
- 現價：{q.get('price')}｜漲跌：{q.get('change')} ({q.get('changePercent')}%)
- 開盤：{q.get('open')}｜最高：{q.get('dayHigh')}｜最低：{q.get('dayLow')}｜成交量：{q.get('volume')} 股

【技術面與關鍵位階】
- 月線(20MA)：{kl.get('ma20')}｜月線乖離：{kl.get('bias20Pct')}%
- 20日區間位階：{kl.get('pos20Pct')}%（20日高 {kl.get('high20')} / 20日低 {kl.get('low20')}）
- 日量比(vs 5日均量)：{kl.get('volRatio')}x｜KD(9,3)：K={kl.get('kVal')} / D={kl.get('dVal')}
- 技術標籤：{qv.get('techTag')}｜大盤環境：{'加權在20MA之上' if qm.get('marketAboveMa20') else '加權在20MA之下'}（市場廣度 {qm.get('marketBreadthPct')}%）

【籌碼面（官方 TWSE / 集保）】
- 近5日三大法人（張）：外資 {inst.get('foreign5d')}｜投信 {inst.get('trust5d')}｜自營 {inst.get('dealer5d')}｜合計 {inst.get('total5d')}
- 融資融券：融資餘額 {margin.get('marginBalance')}（日變動 {margin.get('marginChange')}，使用率 {margin.get('marginUtilization')}%）｜融券餘額 {margin.get('shortBalance')}｜券資比 {margin.get('shortMarginRatio')}%
- 集保大戶(>=400張)：持股比 {tdcc.get('latestBigHolderPct')}%（週變動 {tdcc.get('bigHolderChangePct')}%）
- 籌碼標籤：{qv.get('chipsTag')}

【本機 EXP-008 量化實證評分（Backtest Standard v1.0 校準）】
- 綜合評級：{qv.get('badge')}（{qv.get('score')} 分）
- 歷史參考：{qv.get('histRef')}
- 觸發因子：{factor_str}
- 系統初判：{qv.get('summaryText')}

【近期行事曆事件】{events_str}

請嚴格遵守以下輸出格式（繁體中文、總字數控制在 350~500 字內、語氣專業客觀、不要重複抄寫原始表格數字，直接給出洞察與結論）：

### 1. 核心結論與操作建議
（1~2 句點出多空定位與具體策略：偏多布局 / 拉回觀察 / 觀望 / 逢高減碼）

### 2. 技術與籌碼交叉驗證
（2~3 點條列：指出「技術面 vs 籌碼面 vs 族群風口」是共振還是背離，以及背後主力意圖）

### 3. 最新消息與關鍵催化劑
（2~3 點條列：請優先引用截至 {today_str} 最近 30 天內搜尋到的最新月營收（註明月份與年增率）、近期法說會、財報或產業題材新聞並標註日期；切勿引用超過兩個月前的過期營收）

### 4. 關鍵價位與風險控管
（給出具體的觀察支撐位、壓力位，以及會推翻上述觀點的失效/停損條件）"""


async def _call_gemini_rest(
    api_key: str,
    model: str,
    prompt: str,
    use_search: bool,
) -> tuple[str, list[dict[str, str]], bool]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    gen_cfg: dict[str, Any] = {
        "temperature": 0.35,
        "maxOutputTokens": 4096,
    }
    if "2.5" in model:
        gen_cfg["thinkingConfig"] = {"thinkingBudget": 512}

    body: dict[str, Any] = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": gen_cfg,
    }
    if use_search:
        body["tools"] = [{"google_search": {}}]

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, params={"key": api_key}, json=body)

        # Fallback once without Google Search grounding if model/key tier rejects tools
        grounded_used = use_search
        if resp.status_code == 400 and use_search:
            body.pop("tools", None)
            grounded_used = False
            resp = await client.post(url, params={"key": api_key}, json=body)

    if resp.status_code in (401, 403):
        raise HTTPException(status_code=401, detail="Gemini API Key 無效或權限不足，請檢查金鑰設定。")
    if resp.status_code == 429:
        raise HTTPException(status_code=429, detail="Gemini API 額度已達上限或請求過快，請稍後再試。")
    if resp.status_code >= 400:
        err_msg = ""
        try:
            err_msg = resp.json().get("error", {}).get("message", "")
        except Exception:
            err_msg = resp.text[:200]
        raise HTTPException(status_code=502, detail=f"Gemini API 回傳錯誤 ({resp.status_code})：{err_msg}")

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise HTTPException(status_code=502, detail="Gemini 未回傳有效分析內容，請稍後再試。")

    cand = candidates[0]
    parts = (cand.get("content") or {}).get("parts") or []
    text = "\n".join(str(part.get("text", "")) for part in parts if part.get("text")).strip()
    if not text:
        raise HTTPException(status_code=502, detail="Gemini 回傳內容為空，請稍後再試。")

    sources: list[dict[str, str]] = []
    seen_uri: set[str] = set()
    grounding = cand.get("groundingMetadata") or {}
    for chunk in grounding.get("groundingChunks") or []:
        web = chunk.get("web") or {}
        uri = str(web.get("uri") or "").strip()
        title = str(web.get("title") or "").strip()
        if uri and uri not in seen_uri:
            seen_uri.add(uri)
            sources.append({"title": title or uri, "uri": uri})

    return text, sources[:6], bool(grounded_used and sources)


@app.post("/api/ai/analyze")
async def analyze_with_gemini(payload: GeminiAnalyzePayload):
    cfg = _load_gemini_settings()
    api_key = cfg["apiKey"]
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail="尚未設定 Gemini API Key，請點擊下方設定輸入金鑰或於 .env 設定 GEMINI_API_KEY。",
        )

    model = cfg["model"]
    use_search = cfg["useSearch"]
    sym = payload.symbol.upper()
    cache_key = f"gemini_ai:{sym}:{model}:{int(use_search)}"

    if not payload.force:
        cached = _get_cache(cache_key, GEMINI_CACHE_TTL)
        if cached is not None:
            return {**cached, "cached": True}

    prompt = _build_gemini_prompt(payload, use_search=use_search)
    text, sources, grounded = await _call_gemini_rest(api_key, model, prompt, use_search)

    result = {
        "symbol": sym,
        "model": model,
        "text": text,
        "sources": sources,
        "grounded": grounded,
        "cached": False,
        "generatedAt": datetime.now(TW_TZ).strftime("%H:%M:%S"),
    }
    _set_cache(cache_key, result)
    return result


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
