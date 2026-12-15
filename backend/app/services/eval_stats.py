"""Live evaluation telemetry and offline eval report aggregation."""
import json
import logging
import threading
from pathlib import Path
from typing import Any

from app.config import settings
from app.db import connect

logger = logging.getLogger(__name__)
_LOCK = threading.Lock()


def _db_path() -> Path:
    return settings.data_path("live_eval_stats.db")


def init_live_eval_db() -> None:
    with connect(_db_path()) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS live_eval_stats (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                total_calls INTEGER NOT NULL DEFAULT 0,
                passed_calls INTEGER NOT NULL DEFAULT 0,
                cold_calls INTEGER NOT NULL DEFAULT 0,
                cold_latency_sum_ms REAL NOT NULL DEFAULT 0.0,
                warm_calls INTEGER NOT NULL DEFAULT 0,
                warm_latency_sum_ms REAL NOT NULL DEFAULT 0.0
            )
            """
        )
        conn.execute(
            "INSERT OR IGNORE INTO live_eval_stats (id, total_calls, passed_calls) VALUES (1, 0, 0)"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS live_eval_latencies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cached INTEGER NOT NULL,
                latency_ms REAL NOT NULL
            )
            """
        )


def record_live_eval(passed: bool, latency_ms: float = 0.0, cached: bool = False) -> None:
    try:
        lat = max(0.0, float(latency_ms))
        with _LOCK:
            init_live_eval_db()
            with connect(_db_path()) as conn:
                conn.execute(
                    """
                    UPDATE live_eval_stats
                    SET total_calls = total_calls + 1,
                        passed_calls = passed_calls + ?,
                        cold_calls = cold_calls + ?,
                        cold_latency_sum_ms = cold_latency_sum_ms + ?,
                        warm_calls = warm_calls + ?,
                        warm_latency_sum_ms = warm_latency_sum_ms + ?
                    WHERE id = 1
                    """,
                    (
                        1 if passed else 0,
                        0 if cached else 1,
                        0.0 if cached else lat,
                        1 if cached else 0,
                        lat if cached else 0.0,
                    ),
                )
                conn.execute(
                    "INSERT INTO live_eval_latencies (cached, latency_ms) VALUES (?, ?)",
                    (1 if cached else 0, lat),
                )
    except Exception:
        logger.exception("Failed to record live eval stats")


def _percentile(sorted_vals: list[float], pct: float) -> float | None:
    if not sorted_vals:
        return None
    idx = (len(sorted_vals) - 1) * (pct / 100.0)
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = idx - lo
    return round(sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac, 2)


def get_live_eval_stats() -> dict[str, Any]:
    try:
        init_live_eval_db()
        with connect(_db_path()) as conn:
            row = conn.execute(
                """
                SELECT total_calls, passed_calls, cold_calls, cold_latency_sum_ms, warm_calls, warm_latency_sum_ms
                FROM live_eval_stats WHERE id = 1
                """
            ).fetchone()
            lat_rows = conn.execute(
                "SELECT cached, latency_ms FROM live_eval_latencies"
            ).fetchall()
        cold_vals = sorted(float(r[1]) for r in lat_rows if not r[0])
        warm_vals = sorted(float(r[1]) for r in lat_rows if r[0])
        total = int(row[0]) if row else 0
        passed = int(row[1]) if row else 0
        cold_calls = int(row[2]) if row else 0
        cold_sum = float(row[3]) if row else 0.0
        warm_calls = int(row[4]) if row else 0
        warm_sum = float(row[5]) if row else 0.0
        rate = round((passed / total) * 100, 1) if total > 0 else 0.0
        return {
            "live_total": total,
            "live_passed": passed,
            "live_pass_rate_pct": rate,
            "live_cold_calls": cold_calls,
            "live_cold_latency_sum_ms": cold_sum,
            "live_cold_p50_ms": _percentile(cold_vals, 50),
            "live_cold_p95_ms": _percentile(cold_vals, 95),
            "live_warm_p50_ms": _percentile(warm_vals, 50),
            "live_warm_p95_ms": _percentile(warm_vals, 95),
            "live_warm_calls": warm_calls,
            "live_warm_latency_sum_ms": warm_sum,
        }
    except Exception:
        logger.exception("Failed to read live eval stats")
        return {
            "live_total": 0,
            "live_passed": 0,
            "live_pass_rate_pct": 0.0,
            "live_cold_calls": 0,
            "live_cold_latency_sum_ms": 0.0,
            "live_cold_p50_ms": None,
            "live_cold_p95_ms": None,
            "live_warm_p50_ms": None,
            "live_warm_p95_ms": None,
            "live_warm_calls": 0,
            "live_warm_latency_sum_ms": 0.0,
        }


def _find_eval_report_path() -> Path | None:
    repo_root = Path(__file__).resolve().parents[3]
    candidates = [
        repo_root / "evals" / "results.json",
        Path("/app/evals/results.json"),
        settings.data_path("eval_report.json"),
    ]
    for path in candidates:
        if path.exists():
            return path
    return None


def build_eval_report() -> dict[str, Any]:
    live = get_live_eval_stats()
    report_path = _find_eval_report_path()

    total = 0
    passed = 0
    score_pct = 0.0
    avg_latency_ms = 0.0
    cold_avg = 0.0
    warm_avg = 0.0
    hits = 0
    hit_rate = 0
    has_offline_report = False
    avg_faithfulness: float | None = None
    grounded_rate_pct: float | None = None

    if report_path is not None:
        try:
            data = json.loads(report_path.read_text(encoding="utf-8"))
            results = data.get("results", []) or []
            total = int(data.get("total_cases") or len(results))
            passed = int(data.get("passed") or 0)
            score_pct = float(data.get("score_pct") or (round((passed / total) * 100, 1) if total else 0.0))
            avg_latency_ms = float(data.get("avg_latency_ms") or 0.0)
            cold_lats = [float(r.get("latency_ms") or 0.0) for r in results if not r.get("cached")]
            warm_lats = [float(r.get("latency_ms") or 0.0) for r in results if r.get("cached")]
            hits = len(warm_lats) if results else int(data.get("warm_cases") or 0)
            hit_rate = round((hits / total) * 100) if total else 0
            cold_avg = round(sum(cold_lats) / len(cold_lats), 2) if cold_lats else float(data.get("cold_avg_latency_ms") or 0.0)
            warm_avg = round(sum(warm_lats) / len(warm_lats), 2) if warm_lats else float(data.get("warm_avg_latency_ms") or 0.0)
            if isinstance(data.get("avg_faithfulness"), (int, float)):
                avg_faithfulness = float(data["avg_faithfulness"])
            if isinstance(data.get("grounded_rate_pct"), (int, float)):
                grounded_rate_pct = float(data["grounded_rate_pct"])
            has_offline_report = True
        except Exception:
            logger.exception("Failed to parse eval report at %s", report_path)

    live_cold_avg = (
        round(live["live_cold_latency_sum_ms"] / live["live_cold_calls"], 2)
        if live["live_cold_calls"] > 0
        else cold_avg
    )
    live_warm_avg = (
        round(live["live_warm_latency_sum_ms"] / live["live_warm_calls"], 2)
        if live["live_warm_calls"] > 0
        else warm_avg
    )
    comb_total = total + live["live_total"]
    comb_hits = hits + live["live_warm_calls"]
    comb_hit_rate = round((comb_hits / comb_total) * 100) if comb_total else 0

    return {
        "has_offline_report": has_offline_report,
        "total_cases": total,
        "passed": passed,
        "score_pct": score_pct,
        "avg_latency_ms": avg_latency_ms,
        "cold_avg_latency_ms": cold_avg,
        "warm_avg_latency_ms": warm_avg,
        "cache_hits": hits,
        "cache_hit_rate_pct": hit_rate,
        "combined_cold_avg_latency_ms": live_cold_avg,
        "combined_warm_avg_latency_ms": live_warm_avg,
        "cold_p50_latency_ms": live["live_cold_p50_ms"] if live["live_cold_p50_ms"] is not None else live_cold_avg,
        "cold_p95_latency_ms": live["live_cold_p95_ms"] if live["live_cold_p95_ms"] is not None else live_cold_avg,
        "warm_p50_latency_ms": live["live_warm_p50_ms"] if live["live_warm_p50_ms"] is not None else live_warm_avg,
        "warm_p95_latency_ms": live["live_warm_p95_ms"] if live["live_warm_p95_ms"] is not None else live_warm_avg,
        "combined_cache_hits": comb_hits,
        "combined_total_calls": comb_total,
        "combined_cache_hit_rate_pct": comb_hit_rate,
        "avg_faithfulness": avg_faithfulness,
        "grounded_rate_pct": grounded_rate_pct,
        **live,
    }
