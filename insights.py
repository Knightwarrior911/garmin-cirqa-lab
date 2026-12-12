"""Actionable health & training insights derived strictly from native Garmin data.

Every takeaway, baseline delta, period comparison and pattern is calculated from
recorded Garmin measurements. Missing readings remain missing (never zero) and
no synthetic readiness/strain scores are invented.
"""

from datetime import date, datetime, timedelta
import math
import os
from statistics import mean
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import store

RUN_TYPES = frozenset(
    (
        "running",
        "treadmill_running",
        "trail_running",
        "indoor_running",
        "track_running",
        "virtual_run",
        "ultra_run",
    )
)
STRENGTH_TYPES = frozenset(
    (
        "strength_training",
        "strength",
        "functional_strength_training",
        "crossfit",
        "hiit",
    )
)
WEEKDAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def finite(value):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def local_now():
    tz_name = os.environ.get("CIRQA_TIMEZONE", "Asia/Kolkata")
    try:
        return datetime.now(ZoneInfo(tz_name))
    except (ZoneInfoNotFoundError, ValueError):
        return datetime.now().astimezone()


def activity_day(activity):
    stamp = activity.get("start_local") or activity.get("start_iso")
    if not isinstance(stamp, str) or len(stamp) < 10:
        return None
    try:
        return date.fromisoformat(stamp[:10]).isoformat()
    except ValueError:
        return None


def sport_category(activity_type):
    t = str(activity_type or "").lower()
    if t in RUN_TYPES:
        return "Running"
    if t in STRENGTH_TYPES:
        return "Strength"
    if "walk" in t or "hik" in t:
        return "Walking"
    if "cycl" in t or "bik" in t:
        return "Cycling"
    if "swim" in t:
        return "Swimming"
    if "yoga" in t or "pilates" in t or "mobility" in t or "stretch" in t:
        return "Mobility"
    if "cardio" in t or "row" in t or "elliptical" in t or "stair" in t:
        return "Cardio"
    return t.replace("_", " ").title() if t else "Other"


def _fmt_hours(seconds):
    if not finite(seconds):
        return "—"
    mins = round(seconds / 60)
    return f"{mins // 60}h {mins % 60:02d}m"


def _avg(values, digits=1):
    clean = [v for v in values if finite(v)]
    if not clean:
        return None
    return round(mean(clean), digits)


def _metric_value(day, field, extra=False):
    if not day:
        return None
    if extra:
        for item in (day.get("watch") or {}).get("metrics") or []:
            if item.get("key") == field:
                return item.get("value")
        return None
    return day.get(field)


def _session_rpe_load(activity):
    fb = activity.get("feedback") or {}
    dur, rpe = activity.get("duration_s"), fb.get("rpe")
    if finite(dur) and dur > 0 and finite(rpe):
        return round((dur / 60.0) * rpe, 1)
    return None


def _readiness_fresh(day, today, now_dt):
    if not day or day.get("date") != today.isoformat():
        return False
    stamp = day.get("readiness_updated_at")
    if not stamp:
        return True
    try:
        measured = datetime.fromisoformat(stamp)
        measured = (
            measured.replace(tzinfo=now_dt.tzinfo)
            if measured.tzinfo is None
            else measured.astimezone(now_dt.tzinfo)
        )
        age = (now_dt - measured).total_seconds()
        return measured.date() == today and 0 <= age <= 57600
    except (ValueError, TypeError):
        return True


def _days_between(d1_iso, d2_iso):
    try:
        return (date.fromisoformat(d2_iso) - date.fromisoformat(d1_iso)).days
    except (ValueError, TypeError):
        return None


# Metric definitions used for personal baselines & overview sparklines.
# higher_is_better: True, False, or None (neutral).
BASELINE_SPECS = [
    ("readiness", "training_readiness", "/100", 1, True, 0, False),
    ("sleep", "sleep_seconds", "h", 3600, True, 2, False),
    ("sleep-score", "sleep_score", "/100", 1, True, 0, False),
    ("hrv", "hrv_weekly_avg", "ms", 1, True, 0, False),
    ("hrv-night", "hrv_last_night", "ms", 1, True, 0, False),
    ("body-battery", "body_battery_current", "/100", 1, True, 0, False),
    ("body-battery-high", "body_battery_high", "/100", 1, True, 0, False),
    ("recovery", "recovery_time_hours", "h", 1, False, 1, False),
    ("heart-rate", "resting_hr", "bpm", 1, False, 1, False),
    ("stress", "stress_avg", "/100", 1, False, 0, False),
    ("steps", "steps", "steps", 1, True, 0, False),
    ("intensity", "intensity_minutes", "min", 1, True, 0, False),
    ("calories", "active_calories", "kcal", 1, None, 0, False),
    ("acute-load", "acute_load", "load", 1, None, 0, False),
    ("load-ratio", "load_ratio", "×", 1, None, 2, False),
    ("vo2", "vo2_max", "ml/kg/min", 1, True, 1, False),
    ("respiration", "respiration_avg", "brpm", 1, None, 1, False),
    ("pulse-ox", "spo2_avg", "%", 1, True, 1, False),
    ("fitness-age", "fitness_age", "yrs", 1, False, 1, False),
    ("skin-temperature", "skin_temperature", "°C", 1, None, 2, True),
]


def compute_baselines(days, today_iso):
    """Per-metric latest reading, 7d/28d rolling baselines, deltas, and 7d sparkline."""
    today = date.fromisoformat(today_iso)
    by_date = {d["date"]: d for d in days if d.get("date")}
    d7_start = (today - timedelta(days=6)).isoformat()
    d28_start = (today - timedelta(days=27)).isoformat()
    prior_28_end = (today - timedelta(days=1)).isoformat()

    spark_dates = [(today - timedelta(days=i)).isoformat() for i in range(6, -1, -1)]
    result = {}

    for metric_id, field, unit, divisor, higher_better, digits, extra in BASELINE_SPECS:
        observed = []
        for d in days:
            v = _metric_value(d, field, extra=extra)
            if finite(v) and d.get("date", "") <= today_iso:
                observed.append((d["date"], v / divisor))

        latest_date, latest_val = observed[-1] if observed else (None, None)
        w7 = [v for dt, v in observed if dt >= d7_start]
        w28 = [v for dt, v in observed if d28_start <= dt <= prior_28_end]
        if len(w28) < 4:
            w28 = [v for dt, v in observed if dt >= d28_start]

        avg7 = _avg(w7, digits=max(1, digits))
        avg28 = _avg(w28, digits=max(1, digits))

        # Prefer comparing latest against 28d baseline (or 7d if 28d sparse)
        ref = avg28 if len(w28) >= 4 else (avg7 if len(w7) >= 3 else None)
        ref_label = "28d avg" if len(w28) >= 4 else ("7d avg" if len(w7) >= 3 else None)

        delta = round(latest_val - ref, max(1, digits)) if (latest_val is not None and ref is not None) else None
        pct = (
            round(((latest_val - ref) / abs(ref)) * 100, 1)
            if (delta is not None and ref not in (None, 0))
            else None
        )

        # Determine whether delta is favorable, caution, or neutral
        tone = "neutral"
        if delta is not None and higher_better is not None:
            # Small noise tolerance so +/-0.2 doesn't flash red/green
            threshold = 0.03 * abs(ref) if ref else 0.5
            if abs(delta) >= max(threshold, 0.25 if digits else 1):
                good = (delta > 0) if higher_better else (delta < 0)
                tone = "positive" if good else "caution"

        spark = []
        for dt in spark_dates:
            raw_v = _metric_value(by_date.get(dt), field, extra=extra)
            spark.append(round(raw_v / divisor, max(1, digits)) if finite(raw_v) else None)

        result[metric_id] = {
            "latest": round(latest_val, digits) if latest_val is not None else None,
            "latest_date": latest_date,
            "avg_7d": avg7,
            "avg_28d": avg28,
            "count_7d": len(w7),
            "count_28d": len(w28),
            "ref": ref,
            "ref_label": ref_label,
            "delta": delta,
            "pct": pct,
            "tone": tone,
            "higher_is_better": higher_better,
            "unit": unit,
            "spark_7d": spark,
            "spark_dates": spark_dates,
        }
    return result


def compute_comparisons(days, activities, today_iso, period):
    """Compare adjacent completed `period`-day windows (excluding today)."""
    today = date.fromisoformat(today_iso)
    cur_start = (today - timedelta(days=period)).isoformat()
    prev_start = (today - timedelta(days=2 * period)).isoformat()
    min_required = math.ceil(period * 0.6)

    specs = [
        ("training_readiness", "readiness", "Training readiness", "/100", 1, 0, True),
        ("sleep_seconds", "sleep", "Sleep duration", "h", 3600, 2, True),
        ("sleep_score", "sleep-score", "Sleep score", "/100", 1, 0, True),
        ("hrv_last_night", "hrv", "Overnight HRV", "ms", 1, 0, True),
        ("resting_hr", "heart-rate", "Resting heart rate", "bpm", 1, 1, False),
        ("body_battery_high", "body-battery", "Body Battery peak", "/100", 1, 0, True),
        ("stress_avg", "stress", "Daily stress", "/100", 1, 0, False),
        ("steps", "steps", "Daily steps", "steps", 1, 0, True),
        ("intensity_minutes", "intensity", "Intensity minutes", "min", 1, 0, True),
        ("acute_load", "acute-load", "Acute load", "load", 1, 0, None),
    ]

    items = []
    for field, metric_id, label, unit, divisor, digits, higher_better in specs:
        cur_vals = [
            d[field] / divisor
            for d in days
            if cur_start <= d["date"] < today_iso and finite(d.get(field))
        ]
        prev_vals = [
            d[field] / divisor
            for d in days
            if prev_start <= d["date"] < cur_start and finite(d.get(field))
        ]
        cur_mean = _avg(cur_vals, max(1, digits))
        prev_mean = _avg(prev_vals, max(1, digits))
        sufficient = len(cur_vals) >= min_required and len(prev_vals) >= min_required
        change = round(cur_mean - prev_mean, max(1, digits)) if (sufficient and cur_mean is not None and prev_mean is not None) else None
        pct = (
            round((change / abs(prev_mean)) * 100, 1)
            if (change is not None and prev_mean not in (None, 0))
            else None
        )
        tone = "neutral"
        if change is not None and higher_better is not None:
            tol = max(0.03 * abs(prev_mean) if prev_mean else 0.5, 0.2 if digits else 1)
            if abs(change) >= tol:
                good = (change > 0) if higher_better else (change < 0)
                tone = "positive" if good else "caution"

        items.append(
            {
                "key": field,
                "metric_id": metric_id,
                "label": label,
                "unit": unit,
                "current": cur_mean,
                "previous": prev_mean,
                "current_count": len(cur_vals),
                "previous_count": len(prev_vals),
                "expected": period,
                "change": change,
                "pct": pct,
                "tone": tone,
                "higher_is_better": higher_better,
            }
        )

    # Activity totals across the two windows
    cur_acts = [a for a in activities if activity_day(a) and cur_start <= activity_day(a) < today_iso]
    prev_acts = [a for a in activities if activity_day(a) and prev_start <= activity_day(a) < cur_start]

    cur_loads = [a["training_load"] for a in cur_acts if finite(a.get("training_load"))]
    prev_loads = [a["training_load"] for a in prev_acts if finite(a.get("training_load"))]
    cur_load_sum = round(sum(cur_loads), 0) if cur_loads else None
    prev_load_sum = round(sum(prev_loads), 0) if prev_loads else None
    load_change = round(cur_load_sum - prev_load_sum, 0) if (cur_load_sum is not None and prev_load_sum is not None) else None
    load_pct = round((load_change / prev_load_sum) * 100, 1) if (load_change is not None and prev_load_sum) else None

    cur_mins = round(sum(a["duration_s"] for a in cur_acts if finite(a.get("duration_s"))) / 60, 0)
    prev_mins = round(sum(a["duration_s"] for a in prev_acts if finite(a.get("duration_s"))) / 60, 0)
    mins_change = round(cur_mins - prev_mins, 0) if (cur_acts or prev_acts) else None

    items.insert(
        0,
        {
            "key": "exercise_load",
            "metric_id": "acute-load",
            "label": "Recorded exercise load",
            "unit": "load",
            "current": cur_load_sum,
            "previous": prev_load_sum,
            "current_count": len(cur_loads),
            "previous_count": len(prev_loads),
            "expected": len(cur_acts),
            "change": load_change,
            "pct": load_pct,
            "tone": "neutral",
            "higher_is_better": None,
            "note": f"{len(cur_loads)}/{len(cur_acts)} activities carry native load (prev {len(prev_loads)}/{len(prev_acts)}).",
        },
    )
    items.insert(
        1,
        {
            "key": "active_minutes",
            "metric_id": "intensity",
            "label": "Recorded workout time",
            "unit": "min",
            "current": cur_mins if cur_acts else 0,
            "previous": prev_mins if prev_acts else 0,
            "current_count": len(cur_acts),
            "previous_count": len(prev_acts),
            "expected": period,
            "change": mins_change,
            "pct": round((mins_change / prev_mins) * 100, 1) if (mins_change is not None and prev_mins) else None,
            "tone": "neutral",
            "higher_is_better": None,
            "note": f"{len(cur_acts)} sessions vs {len(prev_acts)} in prior {period}d.",
        },
    )

    return {
        "period": period,
        "current_start": cur_start,
        "current_end": (today - timedelta(days=1)).isoformat(),
        "previous_start": prev_start,
        "previous_end": (today - timedelta(days=period + 1)).isoformat(),
        "items": items,
    }


def compute_weekday_patterns(days, activities, today_iso, period):
    """Aggregate average metrics by day of week (Mon-Sun) over at least 28 days."""
    window = max(28, period)
    today = date.fromisoformat(today_iso)
    start = (today - timedelta(days=window - 1)).isoformat()

    buckets = [
        {
            "weekday": i,
            "label": WEEKDAY_NAMES[i],
            "sleep": [],
            "readiness": [],
            "recovery": [],
            "intensity": [],
            "stress": [],
            "hrv": [],
            "rhr": [],
            "bb": [],
            "steps": [],
            "load": [],
            "run_km": [],
            "sessions": 0,
            "run_sessions": 0,
            "strength_sessions": 0,
        }
        for i in range(7)
    ]

    for d in days:
        dt = d.get("date")
        if not dt or not (start <= dt <= today_iso):
            continue
        wd = date.fromisoformat(dt).weekday()
        b = buckets[wd]
        if finite(d.get("sleep_seconds")):
            b["sleep"].append(d["sleep_seconds"] / 3600.0)
        if finite(d.get("training_readiness")):
            b["readiness"].append(d["training_readiness"])
        if finite(d.get("recovery_time_hours")):
            b["recovery"].append(d["recovery_time_hours"])
        if finite(d.get("intensity_minutes")):
            b["intensity"].append(d["intensity_minutes"])
        if finite(d.get("stress_avg")):
            b["stress"].append(d["stress_avg"])
        if finite(d.get("hrv_last_night")):
            b["hrv"].append(d["hrv_last_night"])
        if finite(d.get("resting_hr")):
            b["rhr"].append(d["resting_hr"])
        if finite(d.get("body_battery_high")):
            b["bb"].append(d["body_battery_high"])
        if finite(d.get("steps")):
            b["steps"].append(d["steps"])

    act_load_by_day = {}
    run_km_by_day = {}
    for a in activities:
        dt = activity_day(a)
        if not dt or not (start <= dt <= today_iso):
            continue
        wd = date.fromisoformat(dt).weekday()
        buckets[wd]["sessions"] += 1
        cat = sport_category(a.get("type"))
        if cat == "Running":
            buckets[wd]["run_sessions"] += 1
            if finite(a.get("distance_m")) and a["distance_m"] > 0:
                run_km_by_day[dt] = run_km_by_day.get(dt, 0.0) + (a["distance_m"] / 1000.0)
        elif cat == "Strength":
            buckets[wd]["strength_sessions"] += 1
        if finite(a.get("training_load")):
            act_load_by_day[dt] = act_load_by_day.get(dt, 0.0) + a["training_load"]

    for dt, load_val in act_load_by_day.items():
        wd = date.fromisoformat(dt).weekday()
        buckets[wd]["load"].append(load_val)
    for dt, km_val in run_km_by_day.items():
        wd = date.fromisoformat(dt).weekday()
        buckets[wd]["run_km"].append(km_val)

    rows = []
    for i, b in enumerate(buckets):
        rows.append(
            {
                "weekday": i,
                "label": b["label"],
                "sleep_h": _avg(b["sleep"], 2),
                "sleep_n": len(b["sleep"]),
                "readiness": _avg(b["readiness"], 0),
                "readiness_n": len(b["readiness"]),
                "recovery_h": _avg(b["recovery"], 1),
                "recovery_n": len(b["recovery"]),
                "intensity": _avg(b["intensity"], 0),
                "intensity_n": len(b["intensity"]),
                "stress": _avg(b["stress"], 0),
                "stress_n": len(b["stress"]),
                "hrv": _avg(b["hrv"], 0),
                "hrv_n": len(b["hrv"]),
                "resting_hr": _avg(b["rhr"], 1),
                "resting_hr_n": len(b["rhr"]),
                "body_battery": _avg(b["bb"], 0),
                "body_battery_n": len(b["bb"]),
                "steps": _avg(b["steps"], 0),
                "steps_n": len(b["steps"]),
                "load_avg": _avg(b["load"], 0),
                "run_km": _avg(b["run_km"], 1),
                "run_sessions": b["run_sessions"],
                "strength_sessions": b["strength_sessions"],
                "sessions": b["sessions"],
            }
        )
    return {"window_days": window, "days": rows}


def _monday_of(iso_str):
    d = date.fromisoformat(iso_str)
    return (d - timedelta(days=d.weekday())).isoformat()


def compute_running_insights(activities, today_iso, period):
    """Weekly running volume in kilometres (Mon-Sun), pace & HR efficiency insights."""
    today = date.fromisoformat(today_iso)
    this_monday = today - timedelta(days=today.weekday())
    start_period = (today - timedelta(days=period - 1)).isoformat()

    all_runs = [
        a
        for a in activities
        if a.get("type") in RUN_TYPES
        and activity_day(a)
        and activity_day(a) <= today_iso
        and finite(a.get("duration_s"))
        and a["duration_s"] > 0
    ]

    # Build exact 8-week Monday-Sunday running volume series (in kilometres)
    week_starts = [
        (this_monday - timedelta(days=7 * w)).isoformat() for w in range(7, -1, -1)
    ]
    by_week = {ws: [] for ws in week_starts}
    for r in all_runs:
        ws = _monday_of(activity_day(r))
        if ws in by_week:
            by_week[ws].append(r)

    weekly_series = []
    for ws in week_starts:
        items = by_week[ws]
        known_km = [a["distance_m"] / 1000.0 for a in items if finite(a.get("distance_m")) and a["distance_m"] > 0]
        loads = [a["training_load"] for a in items if finite(a.get("training_load"))]
        mins = sum(a["duration_s"] for a in items) / 60.0
        weekly_series.append(
            {
                "week_start": ws,
                "is_current": ws == this_monday.isoformat(),
                "km": round(sum(known_km), 2) if known_km else (0.0 if not items else None),
                "runs": len(items),
                "known_distance_runs": len(known_km),
                "minutes": round(mins, 0),
                "load": round(sum(loads), 0) if loads else None,
            }
        )

    completed_4w = [w["km"] for w in weekly_series[-5:-1] if finite(w["km"])]
    avg_4w_km = round(mean(completed_4w), 1) if completed_4w else None
    cur_week = weekly_series[-1]

    # Period-scoped running metrics
    period_runs = [a for a in all_runs if activity_day(a) >= start_period]
    known_dist_runs = [a for a in period_runs if finite(a.get("distance_m")) and a["distance_m"] > 0]
    total_km = round(sum(a["distance_m"] for a in known_dist_runs) / 1000.0, 2) if known_dist_runs else 0.0
    total_min = round(sum(a["duration_s"] for a in period_runs) / 60.0, 0)
    longest_km = round(max((a["distance_m"] / 1000.0 for a in known_dist_runs), default=0.0), 2) if known_dist_runs else None

    # Weighted average pace across runs with valid distance
    sum_dur = sum(a["duration_s"] for a in known_dist_runs)
    sum_dist_km = sum(a["distance_m"] for a in known_dist_runs) / 1000.0
    avg_pace = round(sum_dur / sum_dist_km, 1) if sum_dist_km > 0 else None
    avg_hr = _avg([a.get("avg_hr") for a in period_runs], 0)
    avg_ae = _avg([a.get("aerobic_effect") for a in period_runs], 1)
    loads_p = [a["training_load"] for a in period_runs if finite(a.get("training_load"))]

    # Pace & HR trend: compare recent half vs earlier half of distance-bearing runs
    efficiency_note = None
    chron = list(reversed(known_dist_runs))
    if len(chron) >= 4:
        mid = len(chron) // 2
        early, late = chron[:mid], chron[mid:]
        e_pace = sum(a["duration_s"] for a in early) / (sum(a["distance_m"] for a in early) / 1000.0)
        l_pace = sum(a["duration_s"] for a in late) / (sum(a["distance_m"] for a in late) / 1000.0)
        e_hr = _avg([a.get("avg_hr") for a in early], 1)
        l_hr = _avg([a.get("avg_hr") for a in late], 1)
        pace_diff = round(l_pace - e_pace)
        hr_diff = round(l_hr - e_hr, 1) if (e_hr is not None and l_hr is not None) else None
        if pace_diff <= -5 and (hr_diff is None or hr_diff <= 2):
            efficiency_note = f"Recent runs averaged {abs(pace_diff)}s/km faster" + (f" with similar heart rate ({hr_diff:+.0f} bpm)" if hr_diff is not None else "") + f" compared with earlier runs in this {period}-day window."
        elif hr_diff is not None and hr_diff <= -3 and abs(pace_diff) <= 10:
            efficiency_note = f"Heart rate averaged {abs(hr_diff):.0f} bpm lower at similar pace across your recent runs."
        elif hr_diff is not None and hr_diff >= 4 and pace_diff >= 5:
            efficiency_note = f"Recent runs ran {pace_diff}s/km slower with +{hr_diff:.0f} bpm higher heart rate—can signal heat, terrain, or accumulated fatigue."

    recent_rows = []
    for a in period_runs[:12]:
        dist_km = round(a["distance_m"] / 1000.0, 2) if (finite(a.get("distance_m")) and a["distance_m"] > 0) else None
        p_sec = round(a["duration_s"] / dist_km, 1) if dist_km else None
        recent_rows.append(
            {
                "activity_id": a["activity_id"],
                "date": activity_day(a),
                "name": a.get("name") or "Run",
                "type": a.get("type"),
                "distance_km": dist_km,
                "duration_min": round(a["duration_s"] / 60.0, 1),
                "pace_s_per_km": p_sec,
                "avg_hr": a.get("avg_hr"),
                "training_load": a.get("training_load"),
                "aerobic_effect": a.get("aerobic_effect"),
                "rpe": (a.get("feedback") or {}).get("rpe"),
            }
        )

    return {
        "period": period,
        "current_week": {
            **cur_week,
            "avg_4w_km": avg_4w_km,
            "delta_vs_4w": round(cur_week["km"] - avg_4w_km, 1) if (finite(cur_week["km"]) and finite(avg_4w_km)) else None,
        },
        "weekly_km": weekly_series,
        "avg_4w_km": avg_4w_km,
        "period_totals": {
            "runs": len(period_runs),
            "known_distance_runs": len(known_dist_runs),
            "total_km": total_km,
            "total_minutes": total_min,
            "longest_km": longest_km,
            "avg_pace_s_per_km": avg_pace,
            "avg_hr": avg_hr,
            "avg_aerobic_effect": avg_ae,
            "total_load": round(sum(loads_p), 0) if loads_p else None,
        },
        "efficiency_note": efficiency_note,
        "recent_runs": recent_rows,
    }


def compute_fitness_age_summary(days, today_iso):
    """Extract latest Garmin Fitness Age & contributing components."""
    latest = next(
        (
            d
            for d in reversed(days)
            if d.get("date", "") <= today_iso
            and (finite(d.get("fitness_age")) or (d.get("watch") or {}).get("fitness_age"))
        ),
        None,
    )
    if not latest:
        return {"available": False}
    w = (latest.get("watch") or {}).get("fitness_age") or {}
    fa = latest.get("fitness_age") if finite(latest.get("fitness_age")) else w.get("fitness_age")
    ca = latest.get("chronological_age") if finite(latest.get("chronological_age")) else w.get("chronological_age")
    ach = latest.get("achievable_fitness_age") if finite(latest.get("achievable_fitness_age")) else w.get("achievable_fitness_age")
    diff = round(fa - ca, 1) if (finite(fa) and finite(ca)) else None
    gap_to_ach = round(fa - ach, 1) if (finite(fa) and finite(ach)) else None
    components = w.get("components") or []
    return {
        "available": finite(fa),
        "date": latest["date"],
        "fitness_age": round(fa, 1) if finite(fa) else None,
        "chronological_age": round(ca, 1) if finite(ca) else None,
        "achievable_fitness_age": round(ach, 1) if finite(ach) else None,
        "previous_fitness_age": w.get("previous_fitness_age"),
        "diff_from_chronological": diff,
        "gap_to_achievable": gap_to_ach,
        "components": components,
    }


def compute_activity_summary(days, activities, today_iso, period):
    """Sport-agnostic activity & load review over the selected period."""
    today = date.fromisoformat(today_iso)
    start = (today - timedelta(days=period - 1)).isoformat()

    by_day = {}
    for a in activities:
        dt = activity_day(a)
        if dt and start <= dt <= today_iso:
            by_day.setdefault(dt, []).append(a)

    day_map = {d["date"]: d for d in days if d.get("date")}
    daily = []
    for offset in range(period - 1, -1, -1):
        dt = (today - timedelta(days=offset)).isoformat()
        acts = by_day.get(dt, [])
        loads = [a["training_load"] for a in acts if finite(a.get("training_load"))]
        rpes = [a["rpe_load"] for a in acts if finite(a.get("rpe_load"))]
        mins = sum(a["duration_s"] for a in acts if finite(a.get("duration_s"))) / 60.0
        day_row = day_map.get(dt) or {}
        daily.append(
            {
                "date": dt,
                "load": round(sum(loads), 1) if loads else None,
                "known": len(loads),
                "total": len(acts),
                "minutes": round(mins, 1) if acts else 0,
                "rpe_load": round(sum(rpes), 1) if rpes else None,
                "rated": len(rpes),
                "acute_load": day_row.get("acute_load"),
            }
        )

    period_acts = [a for a in activities if activity_day(a) and start <= activity_day(a) <= today_iso]
    sports = {}
    for a in period_acts:
        cat = sport_category(a.get("type"))
        s = sports.setdefault(
            cat,
            {
                "sport": cat,
                "sessions": 0,
                "minutes": 0.0,
                "distance_km": 0.0,
                "load": 0.0,
                "load_count": 0,
                "hrs": [],
                "rpes": [],
            },
        )
        s["sessions"] += 1
        if finite(a.get("duration_s")):
            s["minutes"] += a["duration_s"] / 60.0
        if finite(a.get("distance_m")) and a["distance_m"] > 0:
            s["distance_km"] += a["distance_m"] / 1000.0
        if finite(a.get("training_load")):
            s["load"] += a["training_load"]
            s["load_count"] += 1
        if finite(a.get("avg_hr")):
            s["hrs"].append(a["avg_hr"])
        fb = a.get("feedback") or {}
        if finite(fb.get("rpe")):
            s["rpes"].append(fb["rpe"])

    breakdown = []
    for s in sorted(sports.values(), key=lambda x: (-x["sessions"], -x["minutes"])):
        breakdown.append(
            {
                "sport": s["sport"],
                "sessions": s["sessions"],
                "minutes": round(s["minutes"], 0),
                "distance_km": round(s["distance_km"], 1) if s["distance_km"] > 0 else None,
                "load": round(s["load"], 0) if s["load_count"] else None,
                "avg_hr": _avg(s["hrs"], 0),
                "avg_rpe": _avg(s["rpes"], 1),
            }
        )

    active_days = len(by_day)
    total_minutes = round(sum(a["duration_s"] for a in period_acts if finite(a.get("duration_s"))) / 60.0, 0)
    known_loads = [a["training_load"] for a in period_acts if finite(a.get("training_load"))]
    rated_count = sum(1 for a in period_acts if finite((a.get("feedback") or {}).get("rpe")))

    latest_focus_day = next(
        (d for d in reversed(days) if (d.get("watch") or {}).get("load_focus")),
        None,
    )
    load_focus = {
        "date": latest_focus_day["date"] if latest_focus_day else None,
        "bands": (latest_focus_day.get("watch") or {}).get("load_focus", []) if latest_focus_day else [],
    }

    # Enhanced Strength vs Running vs Other split + 8-week cadence + next-day readiness impact
    split = {}
    for bucket_name in ("Strength", "Running", "Other"):
        split[bucket_name] = {
            "label": bucket_name,
            "sessions": 0,
            "minutes": 0.0,
            "load": 0.0,
            "load_count": 0,
            "hrs": [],
            "rpes": [],
        }
    for a in period_acts:
        cat = sport_category(a.get("type"))
        key = cat if cat in ("Strength", "Running") else "Other"
        b = split[key]
        b["sessions"] += 1
        if finite(a.get("duration_s")):
            b["minutes"] += a["duration_s"] / 60.0
        if finite(a.get("training_load")):
            b["load"] += a["training_load"]
            b["load_count"] += 1
        if finite(a.get("avg_hr")):
            b["hrs"].append(a["avg_hr"])
        if finite((a.get("feedback") or {}).get("rpe")):
            b["rpes"].append(a["feedback"]["rpe"])

    total_sess = max(1, len(period_acts))
    total_min_denom = max(1.0, total_minutes)
    total_load_denom = max(1.0, sum(known_loads)) if known_loads else 1.0
    pillars_mix = []
    for key in ("Strength", "Running", "Other"):
        b = split[key]
        pillars_mix.append(
            {
                "label": key,
                "sessions": b["sessions"],
                "session_pct": round((b["sessions"] / total_sess) * 100) if len(period_acts) else 0,
                "minutes": round(b["minutes"], 0),
                "minutes_pct": round((b["minutes"] / total_min_denom) * 100) if total_minutes else 0,
                "avg_minutes": round(b["minutes"] / b["sessions"], 0) if b["sessions"] else None,
                "load": round(b["load"], 0) if b["load_count"] else None,
                "load_pct": round((b["load"] / total_load_denom) * 100) if (b["load_count"] and known_loads) else None,
                "avg_hr": _avg(b["hrs"], 0),
                "avg_rpe": _avg(b["rpes"], 1),
            }
        )

    # 8-week Strength vs Running cadence
    this_monday = today - timedelta(days=today.weekday())
    wk_keys = [(this_monday - timedelta(days=7 * w)).isoformat() for w in range(7, -1, -1)]
    wk_mix = {
        ws: {"week_start": ws, "strength": 0, "running": 0, "other": 0, "strength_min": 0.0, "running_min": 0.0, "running_km": 0.0, "load": 0.0}
        for ws in wk_keys
    }
    cats_by_day = {}
    for a in activities:
        dt = activity_day(a)
        if not dt or dt > today_iso:
            continue
        cat = sport_category(a.get("type"))
        key = cat if cat in ("Strength", "Running") else "Other"
        if dt >= start:
            cats_by_day.setdefault(dt, set()).add(key)
        ws = _monday_of(dt)
        if ws in wk_mix:
            if key == "Strength":
                wk_mix[ws]["strength"] += 1
                if finite(a.get("duration_s")):
                    wk_mix[ws]["strength_min"] += a["duration_s"] / 60.0
            elif key == "Running":
                wk_mix[ws]["running"] += 1
                if finite(a.get("duration_s")):
                    wk_mix[ws]["running_min"] += a["duration_s"] / 60.0
                if finite(a.get("distance_m")) and a["distance_m"] > 0:
                    wk_mix[ws]["running_km"] += a["distance_m"] / 1000.0
            else:
                wk_mix[ws]["other"] += 1
            if finite(a.get("training_load")):
                wk_mix[ws]["load"] += a["training_load"]

    weekly_mix = [
        {
            **wk_mix[ws],
            "strength_min": round(wk_mix[ws]["strength_min"], 0),
            "running_min": round(wk_mix[ws]["running_min"], 0),
            "running_km": round(wk_mix[ws]["running_km"], 1),
            "load": round(wk_mix[ws]["load"], 0),
        }
        for ws in wk_keys
    ]

    # Next-day Readiness response after Strength vs Running vs Double vs Rest days
    next_ready = {"Strength": [], "Running": [], "Both": [], "Rest": []}
    same_day_doubles = 0
    for offset in range(period, 0, -1):
        dt = (today - timedelta(days=offset)).isoformat()
        nxt = (today - timedelta(days=offset - 1)).isoformat()
        cats = cats_by_day.get(dt, set())
        has_s, has_r = "Strength" in cats, "Running" in cats
        if has_s and has_r:
            same_day_doubles += 1
        nxt_row = day_map.get(nxt) or {}
        if finite(nxt_row.get("training_readiness")):
            bucket = "Both" if (has_s and has_r) else "Strength" if has_s else "Running" if has_r else "Rest"
            next_ready[bucket].append(nxt_row["training_readiness"])

    recovery_response = {
        "after_strength": _avg(next_ready["Strength"], 0),
        "after_strength_n": len(next_ready["Strength"]),
        "after_running": _avg(next_ready["Running"], 0),
        "after_running_n": len(next_ready["Running"]),
        "after_both": _avg(next_ready["Both"], 0),
        "after_both_n": len(next_ready["Both"]),
        "after_rest": _avg(next_ready["Rest"], 0),
        "after_rest_n": len(next_ready["Rest"]),
        "same_day_doubles": same_day_doubles,
    }

    return {
        "period": period,
        "sessions": len(period_acts),
        "active_days": active_days,
        "total_minutes": total_minutes,
        "total_load": round(sum(known_loads), 0) if known_loads else None,
        "load_known": len(known_loads),
        "rated_sessions": rated_count,
        "breakdown": breakdown,
        "pillars_mix": pillars_mix,
        "weekly_mix": weekly_mix,
        "recovery_response": recovery_response,
        "daily": daily,
        "load_focus": load_focus,
    }


def _build_action_cards(days, activities, baselines, comparisons, weekday_patterns, activity_summary, today_iso):
    """Generate concrete, evidence-backed actionable insight cards."""
    today = date.fromisoformat(today_iso)
    cards = []

    def add(priority, category, title, detail, action, metric_id=None, metric_badge=None):
        cards.append(
            {
                "priority": priority,  # "action" | "watch" | "positive"
                "category": category,
                "title": title,
                "detail": detail,
                "action": action,
                "metric_id": metric_id,
                "metric_badge": metric_badge,
            }
        )

    # 1. Weakest Garmin Readiness Factor (direct native bottleneck)
    latest_ready_day = next(
        (d for d in reversed(days) if finite(d.get("training_readiness")) and d["date"] <= today_iso),
        None,
    )
    if latest_ready_day:
        factors = (latest_ready_day.get("watch") or {}).get("readiness_factors") or []
        scored = [f for f in factors if finite(f.get("value"))]
        if scored:
            weakest = min(scored, key=lambda f: f["value"])
            strongest = max(scored, key=lambda f: f["value"])
            age = _days_between(latest_ready_day["date"], today_iso)
            if age is not None and age <= 2 and weakest["value"] < 55:
                key_map = {
                    "sleepScoreFactor": ("sleep", "Protect an earlier wind-down and consistent bedtime tonight."),
                    "sleepHistoryFactor": ("sleep", "Aim for 2–3 consecutive full nights (7h+) to clear accumulated sleep debt."),
                    "recoveryTimeFactor": ("recovery", "Keep today's training easy or mobility-focused until recovery hours drop."),
                    "hrvFactor": ("hrv", "Dial back high-intensity effort and focus on hydration, sleep and low-stress recovery."),
                    "acwrFactor": ("acute-load", "Hold training volume steady for 2–3 days so chronic fitness catches up to acute load."),
                    "stressHistoryFactor": ("stress", "Build deliberate downtime blocks and avoid stacking hard workouts on high-stress days."),
                }
                target_metric, advice = key_map.get(
                    weakest.get("key"),
                    ("readiness", "Address this limiting factor before stacking high-intensity sessions."),
                )
                add(
                    "action" if weakest["value"] < 40 else "watch",
                    "Readiness bottleneck",
                    f"{weakest['label']} is your main readiness limiter",
                    f"Garmin rated {weakest['label']} at {weakest['value']:.0f}/100 ({str(weakest.get('status') or '').replace('_', ' ').title()}) on {latest_ready_day['date']}, while {strongest['label']} was strongest at {strongest['value']:.0f}/100.",
                    advice,
                    metric_id=target_metric,
                    metric_badge=f"{weakest['value']:.0f}/100",
                )

    # 2. Sleep duration vs 28d baseline & 7h benchmark + sleep stages
    sleep_b = baselines.get("sleep") or {}
    if sleep_b.get("avg_7d") is not None and sleep_b.get("count_7d", 0) >= 4:
        avg7 = sleep_b["avg_7d"]
        avg28 = sleep_b.get("avg_28d")
        if avg7 < 6.5:
            diff_txt = f" ({avg7 - avg28:+.1f}h vs your 28d avg of {avg28:.1f}h)" if avg28 is not None else ""
            add(
                "action",
                "Sleep recovery",
                f"7-day sleep average is short at {_fmt_hours(avg7 * 3600)}",
                f"Across {sleep_b['count_7d']} recorded nights this week, sleep averaged {avg7:.1f}h{diff_txt}.",
                "Set a hard bedtime cutoff 30–45 minutes earlier for the next 3 nights; sleep is the fastest lever for readiness and HRV.",
                metric_id="sleep",
                metric_badge=f"{avg7:.1f}h avg",
            )
        elif avg28 is not None and avg7 - avg28 <= -0.5:
            add(
                "watch",
                "Sleep trend",
                f"Sleep dropped {abs(avg7 - avg28):.1f}h below your 28-day baseline",
                f"7-day average is {avg7:.1f}h compared to your 28-day norm of {avg28:.1f}h.",
                "Check evening caffeine, late workouts or screen time before sleep debt compounds into HRV dips.",
                metric_id="sleep",
                metric_badge=f"{avg7 - avg28:+.1f}h",
            )
        elif avg7 >= 7.25:
            add(
                "positive",
                "Sleep consistency",
                f"Strong 7-day sleep foundation ({_fmt_hours(avg7 * 3600)})",
                f"Averaging {avg7:.1f}h across {sleep_b['count_7d']} nights" + (f" (28d avg {avg28:.1f}h)." if avg28 is not None else "."),
                "Maintain your current sleep window—this gives solid recovery headroom for harder training blocks.",
                metric_id="sleep",
                metric_badge=f"{avg7:.1f}h avg",
            )

    # 3. Autonomic recovery: HRV vs Garmin balanced baseline + RHR drift
    hrv_day = next(
        (d for d in reversed(days) if finite(d.get("hrv_weekly_avg")) and d["date"] <= today_iso),
        None,
    )
    rhr_b = baselines.get("heart-rate") or {}
    if hrv_day:
        low, high, avg_hrv = (
            hrv_day.get("hrv_baseline_low"),
            hrv_day.get("hrv_baseline_high"),
            hrv_day.get("hrv_weekly_avg"),
        )
        status = str(hrv_day.get("hrv_status") or "").upper()
        rhr_up = rhr_b.get("delta") is not None and rhr_b["delta"] >= 2.5
        if status in ("LOW", "UNBALANCED", "POOR") or (finite(low) and avg_hrv < low):
            rhr_note = (
                f" Resting HR is also elevated (+{rhr_b['delta']:.1f} bpm vs {rhr_b['ref_label']})."
                if rhr_up
                else ""
            )
            band_txt = f" below Garmin's {low:.0f}–{high:.0f} ms balanced band" if (finite(low) and finite(high)) else ""
            add(
                "action",
                "Autonomic recovery",
                f"HRV is {status.title() if status else 'below baseline'} ({avg_hrv:.0f} ms)",
                f"7-day HRV average ({avg_hrv:.0f} ms on {hrv_day['date']}) sits{band_txt}.{rhr_note}",
                "Replace high-intensity sessions with Zone 1–2 easy work or rest until overnight HRV rebounds inside your balanced band.",
                metric_id="hrv",
                metric_badge=f"{avg_hrv:.0f} ms",
            )
        elif status == "BALANCED" and finite(low) and finite(high):
            add(
                "positive",
                "Autonomic recovery",
                f"HRV is balanced ({avg_hrv:.0f} ms)",
                f"Your 7-day HRV average sits squarely inside Garmin's {low:.0f}–{high:.0f} ms personal baseline.",
                "Nervous system recovery looks stable—normal training intensity is supported when sleep and soreness agree.",
                metric_id="hrv",
                metric_badge="Balanced",
            )

    if rhr_b.get("delta") is not None and rhr_b["delta"] >= 3.0:
        add(
            "watch",
            "Cardiovascular strain",
            f"Resting HR is +{rhr_b['delta']:.1f} bpm above your {rhr_b['ref_label']}",
            f"Latest RHR is {rhr_b['latest']:.0f} bpm ({rhr_b['latest_date']}) vs your {rhr_b['ref_label']} of {rhr_b['ref']:.1f} bpm.",
            "Elevated RHR can reflect accumulated fatigue, dehydration, alcohol, heat or early illness—monitor how today's warmup feels before pushing.",
            metric_id="heart-rate",
            metric_badge=f"+{rhr_b['delta']:.1f} bpm",
        )

    # 4. Native Garmin Load Focus Target Bands (Super actionable!)
    lf = activity_summary.get("load_focus") or {}
    bands = lf.get("bands") or []
    if bands:
        below = [b for b in bands if finite(b.get("value")) and finite(b.get("min")) and b["value"] < b["min"]]
        above = [b for b in bands if finite(b.get("value")) and finite(b.get("max")) and b["value"] > b["max"]]
        if below:
            b = max(below, key=lambda x: (x["min"] - x["value"]) / max(1, x["min"]))
            gap = round(b["min"] - b["value"])
            action_map = {
                "low_aerobic": "Add 30–45 min of conversational Zone 2 aerobic work (easy jog, brisk incline walk or steady cycling).",
                "high_aerobic": "Add one sustained tempo or threshold effort (Zone 3–4) on your next high-readiness day.",
                "anaerobic": "Include short, crisp high-intensity efforts (e.g., short intervals, hill sprints or hard conditioning sets) with full rest.",
            }
            add(
                "action",
                "Training balance",
                f"{b['label']} load is {gap} points below Garmin's target band",
                f"4-week {b['label']} is {b['value']:.0f} vs Garmin's target range of {b['min']:.0f}–{b['max']:.0f} (recorded {lf['date']}).",
                action_map.get(b.get("key"), "Rebalance your weekly sessions toward this intensity zone."),
                metric_id="status",
                metric_badge=f"{b['value']:.0f}/{b['min']:.0f}",
            )
        elif above:
            b = above[0]
            add(
                "watch",
                "Training balance",
                f"{b['label']} load exceeds Garmin's 4-week target band",
                f"{b['label']} is {b['value']:.0f} against a {b['min']:.0f}–{b['max']:.0f} target range ({lf['date']}).",
                "Shift a session or two toward underrepresented zones or easy recovery work to keep load balanced.",
                metric_id="status",
                metric_badge="Above band",
            )
        else:
            add(
                "positive",
                "Training balance",
                "All three Garmin Load Focus zones are in target",
                f"Low aerobic, high aerobic and anaerobic loads all sit inside Garmin's 4-week target bands ({lf['date']}).",
                "Keep rotating your current mix of easy aerobic, steady and high-intensity work.",
                metric_id="status",
                metric_badge="In balance",
            )

    # 5. Load Ratio / Acute Load Watch
    lr_b = baselines.get("load-ratio") or {}
    if lr_b.get("latest") is not None:
        lr = lr_b["latest"]
        if lr >= 1.4:
            add(
                "action",
                "Workload spike",
                f"Load ratio is elevated at {lr:.2f}×",
                f"Your acute workload is running significantly ahead of your chronic base (recorded {lr_b['latest_date']}).",
                "Avoid adding extra intensity or volume for the next 3–5 days; let recovery absorb this training block.",
                metric_id="load-ratio",
                metric_badge=f"{lr:.2f}×",
            )
        elif lr < 0.75:
            add(
                "watch",
                "Workload dip",
                f"Load ratio has eased to {lr:.2f}×",
                f"Recent acute load is noticeably lower than your 4-week baseline ({lr_b['latest_date']}).",
                "If this isn't an intentional deload, rebuild gradually with 2–3 moderate sessions rather than one big catch-up day.",
                metric_id="load-ratio",
                metric_badge=f"{lr:.2f}×",
            )

    # 6. Stress & Body Battery Drain Pattern
    stress_b = baselines.get("stress") or {}
    if stress_b.get("avg_7d") is not None and stress_b.get("count_7d", 0) >= 4:
        s7 = stress_b["avg_7d"]
        s28 = stress_b.get("avg_28d")
        if s7 >= 42 or (s28 is not None and s7 - s28 >= 6):
            add(
                "watch",
                "Daytime stress",
                f"7-day stress is elevated ({s7:.0f}/100)",
                f"Daily stress averaged {s7:.0f}/100 over the last week" + (f" vs {s28:.0f}/100 over 28 days." if s28 is not None else "."),
                "High daytime stress drains Body Battery even on rest days—schedule short breathing/walk breaks and lighter evenings.",
                metric_id="stress",
                metric_badge=f"{s7:.0f}/100",
            )

    # Body battery overnight recharge check (last 7 days)
    recent_7 = [d for d in days if d["date"] >= (today - timedelta(days=6)).isoformat()]
    gains = []
    for d in recent_7:
        bb = (d.get("watch") or {}).get("body_battery") or {}
        if finite(bb.get("charged")) and finite(bb.get("drained")):
            gains.append((bb["charged"], bb["drained"]))
    if len(gains) >= 4:
        avg_c = mean(c for c, _ in gains)
        avg_d = mean(dr for _, dr in gains)
        net = avg_c - avg_d
        if net <= -10:
            add(
                "watch",
                "Energy balance",
                f"Body Battery is draining faster than it recharges ({net:+.0f} pts/day)",
                f"Over {len(gains)} recent days you averaged +{avg_c:.0f} charged vs -{avg_d:.0f} drained.",
                "Prioritize earlier sleep and lower late-day stress so overnight recharge catches up with daily output.",
                metric_id="body-battery",
                metric_badge=f"{net:+.0f}/day",
            )

    # 7. Day-of-Week Lifestyle Pattern (Sleep / Stress trough)
    wd_sleep = [w for w in weekday_patterns["days"] if w["sleep_h"] is not None and w["sleep_n"] >= 2]
    if len(wd_sleep) >= 5:
        worst = min(wd_sleep, key=lambda w: w["sleep_h"])
        best = max(wd_sleep, key=lambda w: w["sleep_h"])
        spread = best["sleep_h"] - worst["sleep_h"]
        if spread >= 0.9:
            add(
                "watch",
                "Weekly rhythm",
                f"{worst['label']} is your shortest sleep night ({_fmt_hours(worst['sleep_h'] * 3600)})",
                f"Over the last {weekday_patterns['window_days']} days, {worst['label']} averaged {worst['sleep_h']:.1f}h vs {best['label']} at {best['sleep_h']:.1f}h ({spread:.1f}h swing).",
                f"Avoid scheduling your most demanding training right after {worst['label']} nights, or tighten your {worst['label']} evening routine.",
                metric_id="sleep",
                metric_badge=f"{worst['label']} dip",
            )

    # 8. Fitness Age ("Body Age") insight if available
    fa = compute_fitness_age_summary(days, today_iso)
    if fa.get("available") and fa.get("diff_from_chronological") is not None:
        diff = fa["diff_from_chronological"]
        comps = [c for c in fa.get("components") or [] if finite(c.get("potential_reduction")) and c["potential_reduction"] > 0]
        top_comp = max(comps, key=lambda c: c["potential_reduction"], default=None)
        comp_advice = (
            f"Garmin's biggest lever is {top_comp['label']} (currently {top_comp['value']} {top_comp['unit']} vs target {top_comp['target']} {top_comp['unit']})."
            if top_comp
            else (
                f"Achievable Garmin Fitness Age is {fa['achievable_fitness_age']:.1f} yrs."
                if finite(fa.get("achievable_fitness_age"))
                else "Keep consistent vigorous minutes and resting heart rate trends."
            )
        )
        if diff <= -2.0:
            add(
                "positive",
                "Fitness age",
                f"Fitness age is {abs(diff):.1f} years younger than your age ({fa['fitness_age']:.1f} yrs)",
                f"Recorded on {fa['date']} (chronological {fa['chronological_age']:.0f} yrs).",
                comp_advice,
                metric_id="fitness-age",
                metric_badge=f"{fa['fitness_age']:.1f} yrs",
            )
        elif diff >= 1.0:
            add(
                "watch",
                "Fitness age",
                f"Fitness age is {diff:+.1f} years vs your chronological age ({fa['fitness_age']:.1f} yrs)",
                f"Recorded on {fa['date']} (chronological {fa['chronological_age']:.0f} yrs).",
                comp_advice,
                metric_id="fitness-age",
                metric_badge=f"{fa['fitness_age']:.1f} yrs",
            )

    # 9. Weekly running km vs 4-week norm
    run_info = compute_running_insights(activities, today_iso, 28)
    cw = run_info["current_week"]
    if finite(cw.get("km")) and finite(cw.get("avg_4w_km")) and cw["avg_4w_km"] >= 5:
        ratio = cw["km"] / cw["avg_4w_km"]
        if ratio >= 1.35:
            add(
                "watch",
                "Running volume",
                f"This week's running ({cw['km']:.1f} km) is {round((ratio - 1) * 100)}% above your 4-week norm",
                f"4-week average is {cw['avg_4w_km']:.1f} km/week ({cw['runs']} runs recorded this week).",
                "Keep remaining sessions easy and monitor recovery time so volume ramps smoothly.",
                metric_id="running-week",
                metric_badge=f"{cw['km']:.1f} km",
            )

    # 10. Unrated recent sessions prompt (makes subjective review actionable)
    recent_acts = [
        a for a in activities
        if activity_day(a) and activity_day(a) >= (today - timedelta(days=6)).isoformat()
    ]
    unrated = [a for a in recent_acts if not finite((a.get("feedback") or {}).get("rpe"))]
    if unrated and len(cards) < 7:
        add(
            "watch",
            "Session reflection",
            f"{len(unrated)} recent workout{'s' if len(unrated) != 1 else ''} missing your effort rating",
            "Pairing native Garmin HR/load with your 0–10 perceived effort reveals when a normal workout starts feeling harder than usual.",
            "Tap 'Rate a session' below to log effort and soreness in 10 seconds.",
            metric_id=None,
            metric_badge=f"{len(unrated)} unrated",
        )

    order = {"action": 0, "watch": 1, "positive": 2}
    cards.sort(key=lambda c: order.get(c["priority"], 3))
    return cards


def build_daily_brief(days, activities, baselines, cards, today_iso, now_dt):
    """Synthesize today's concrete status & top actionable focus for the Overview hero."""
    today = date.fromisoformat(today_iso)
    today_row = next((d for d in days if d["date"] == today_iso), None)
    latest_ready = next(
        (d for d in reversed(days) if finite(d.get("training_readiness")) and d["date"] <= today_iso),
        None,
    )
    latest_sleep = next(
        (d for d in reversed(days) if finite(d.get("sleep_seconds")) and d["date"] <= today_iso),
        None,
    )
    latest_bb = next(
        (d for d in reversed(days) if finite(d.get("body_battery_current")) and d["date"] <= today_iso),
        None,
    )
    latest_rec = next(
        (d for d in reversed(days) if finite(d.get("recovery_time_hours")) and d["date"] <= today_iso),
        None,
    )
    latest_hrv = next(
        (d for d in reversed(days) if d.get("hrv_status") and d["date"] <= today_iso),
        None,
    )

    # Check data recency
    ready_val = latest_ready["training_readiness"] if latest_ready else None
    ready_is_today = bool(latest_ready and latest_ready["date"] == today_iso)
    ready_fresh = _readiness_fresh(latest_ready, today, now_dt) if ready_is_today else False

    sleep_h = (today_row["sleep_seconds"] / 3600.0) if (today_row and finite(today_row.get("sleep_seconds"))) else None
    bb_val = today_row.get("body_battery_current") if today_row else (latest_bb.get("body_battery_current") if latest_bb else None)
    rec_h = today_row.get("recovery_time_hours") if today_row else (latest_rec.get("recovery_time_hours") if latest_rec else None)
    hrv_status = (today_row.get("hrv_status") if today_row else None) or (latest_hrv.get("hrv_status") if latest_hrv else None)

    caution_signals = []
    positive_signals = []

    if finite(ready_val):
        if ready_val >= 75:
            positive_signals.append(f"Readiness {ready_val:.0f}/100 ({'today' if ready_is_today else latest_ready['date']})")
        elif ready_val < 45:
            caution_signals.append(f"Readiness low at {ready_val:.0f}/100")

    if finite(sleep_h):
        if sleep_h < 6.0:
            caution_signals.append(f"Short sleep ({_fmt_hours(sleep_h * 3600)})")
        elif sleep_h >= 7.25:
            positive_signals.append(f"Solid sleep ({_fmt_hours(sleep_h * 3600)})")

    if finite(rec_h):
        if rec_h >= 24:
            caution_signals.append(f"{rec_h:.0f}h recovery remaining")
        elif rec_h <= 6:
            positive_signals.append(f"Low recovery debt ({rec_h:.0f}h)")

    if str(hrv_status or "").upper() in ("LOW", "UNBALANCED", "POOR"):
        caution_signals.append(f"HRV {str(hrv_status).lower()}")
    elif str(hrv_status or "").upper() == "BALANCED":
        positive_signals.append("HRV balanced")

    if finite(bb_val) and bb_val < 25:
        caution_signals.append(f"Body Battery {bb_val:.0f}/100")

    rhr_b = baselines.get("heart-rate") or {}
    if rhr_b.get("delta") is not None and rhr_b["delta"] >= 3.0 and rhr_b.get("latest_date") == today_iso:
        caution_signals.append(f"RHR +{rhr_b['delta']:.0f} bpm vs baseline")

    # Recent 48h workout load context
    recent_48 = [
        a for a in activities
        if activity_day(a) and (today - timedelta(days=1)).isoformat() <= activity_day(a) <= today_iso
    ]
    recent_load = sum(a["training_load"] for a in recent_48 if finite(a.get("training_load")))

    # Determine transparent state label
    if not ready_is_today and not today_row:
        state = "stale"
        badge = "Sync needed for today"
        headline = "Latest readings are from " + (days[-1]["date"] if days else "earlier")
        summary = "Sync CIRQA with Garmin Connect on iPhone, then tap Sync now to bring today's sleep, HRV and readiness into focus."
    elif (finite(ready_val) and ready_val < 35) or len(caution_signals) >= 2:
        state = "recover"
        badge = "Prioritize recovery"
        headline = "Recovery signals call for a lighter day"
        summary = "Multiple native markers point to fatigue (" + ", ".join(caution_signals[:3]) + "). Favor mobility, walking, or rest and protect tonight's sleep."
    elif (finite(ready_val) and ready_val >= 75 and ready_fresh) and not caution_signals:
        state = "ready"
        badge = "High capacity"
        headline = "Strong window for demanding training"
        summary = "Your native recovery signals align (" + ", ".join(positive_signals[:3] or ["Readiness high"]) + "). Good day for intensity or progressive work."
    else:
        state = "steady"
        badge = "Steady output"
        headline = "Moderate training & consistent habits favored"
        parts = caution_signals[:2] or positive_signals[:2]
        summary = (
            ("Key signals: " + ", ".join(parts) + ". ") if parts else ""
        ) + "Stick to steady aerobic or normal strength work without forcing peak intensity."

    # Pick top 3 actionable takeaways from cards (prioritizing action > watch > positive)
    top_actions = [
        {
            "priority": c["priority"],
            "category": c["category"],
            "title": c["title"],
            "action": c["action"],
            "metric_id": c["metric_id"],
            "metric_badge": c["metric_badge"],
        }
        for c in cards[:3]
    ]

    return {
        "date": today_iso,
        "state": state,
        "badge": badge,
        "headline": headline,
        "summary": summary,
        "drivers_positive": positive_signals[:4],
        "drivers_caution": caution_signals[:4],
        "recent_48h_sessions": len(recent_48),
        "recent_48h_load": round(recent_load, 0) if recent_load > 0 else None,
        "fresh_today": ready_is_today,
        "latest_sleep_date": latest_sleep["date"] if latest_sleep else None,
        "top_actions": top_actions,
    }


def overview_extras(conn, today_iso, now_dt=None):
    """Lightweight payload attached to /api/dashboard for instant actionable Overview."""
    now_dt = now_dt or local_now()
    days = [store.day_to_dict(r) for r in store.get_days(conn, 90)]
    feedback = {r["activity_id"]: dict(r) for r in conn.execute("SELECT * FROM session_feedback")}
    activities = store.get_activities(conn, 200)
    for a in activities:
        a["feedback"] = feedback.get(a["activity_id"])
        a["rpe_load"] = _session_rpe_load(a)

    baselines = compute_baselines(days, today_iso)
    comparisons = compute_comparisons(days, activities, today_iso, 7)
    weekday_patterns = compute_weekday_patterns(days, activities, today_iso, 28)
    activity_summary = compute_activity_summary(days, activities, today_iso, 7)
    running_insights = compute_running_insights(activities, today_iso, 28)
    fitness_age = compute_fitness_age_summary(days, today_iso)
    cards = _build_action_cards(
        days, activities, baselines, comparisons, weekday_patterns, activity_summary, today_iso
    )
    brief = build_daily_brief(days, activities, baselines, cards, today_iso, now_dt)
    return {
        "brief": brief,
        "baselines": baselines,
        "running_week": running_insights["current_week"],
        "running_weeks": running_insights["weekly_km"],
        "fitness_age": fitness_age,
    }


def dashboard(conn, today_iso, period=28, now_dt=None):
    """Full payload for the Insights & Review workspace (/api/insights)."""
    if period not in (7, 28, 90):
        raise ValueError("Choose a 7, 28 or 90 day review window.")
    now_dt = now_dt or local_now()
    # Fetch enough days to support adjacent period-over-period comparisons (up to 180d)
    days = [store.day_to_dict(r) for r in store.get_days(conn, max(90, period * 2 + 2))]
    feedback = {r["activity_id"]: dict(r) for r in conn.execute("SELECT * FROM session_feedback")}
    activities = store.get_activities(conn, 300)
    for a in activities:
        a["feedback"] = feedback.get(a["activity_id"])
        a["rpe_load"] = _session_rpe_load(a)

    baselines = compute_baselines(days, today_iso)
    comparisons = compute_comparisons(days, activities, today_iso, period)
    weekday_patterns = compute_weekday_patterns(days, activities, today_iso, period)
    activity_summary = compute_activity_summary(days, activities, today_iso, period)
    running_insights = compute_running_insights(activities, today_iso, period)
    fitness_age = compute_fitness_age_summary(days, today_iso)
    cards = _build_action_cards(
        days, activities, baselines, comparisons, weekday_patterns, activity_summary, today_iso
    )
    brief = build_daily_brief(days, activities, baselines, cards, today_iso, now_dt)

    # Compact daily series for interactive dual-metric correlation explorer
    today = date.fromisoformat(today_iso)
    start = (today - timedelta(days=period - 1)).isoformat()
    by_date = {d["date"]: d for d in days if d.get("date")}
    load_by_date = {}
    run_km_by_date = {}
    for a in activities:
        dt = activity_day(a)
        if dt and start <= dt <= today_iso:
            if finite(a.get("training_load")):
                load_by_date[dt] = round(load_by_date.get(dt, 0.0) + a["training_load"], 1)
            if a.get("type") in RUN_TYPES and finite(a.get("distance_m")) and a["distance_m"] > 0:
                run_km_by_date[dt] = round(run_km_by_date.get(dt, 0.0) + a["distance_m"] / 1000.0, 2)

    series = []
    for offset in range(period - 1, -1, -1):
        dt = (today - timedelta(days=offset)).isoformat()
        d = by_date.get(dt) or {}
        series.append(
            {
                "date": dt,
                "readiness": d.get("training_readiness"),
                "sleep_h": round(d["sleep_seconds"] / 3600.0, 2) if finite(d.get("sleep_seconds")) else None,
                "sleep_score": d.get("sleep_score"),
                "hrv": d.get("hrv_last_night"),
                "hrv_avg": d.get("hrv_weekly_avg"),
                "resting_hr": d.get("resting_hr"),
                "body_battery_high": d.get("body_battery_high"),
                "body_battery_current": d.get("body_battery_current"),
                "stress": d.get("stress_avg"),
                "steps": d.get("steps"),
                "intensity": d.get("intensity_minutes"),
                "acute_load": d.get("acute_load"),
                "exercise_load": load_by_date.get(dt),
                "run_km": run_km_by_date.get(dt),
                "recovery_h": d.get("recovery_time_hours"),
                "fitness_age": d.get("fitness_age"),
            }
        )

    return {
        "ok": True,
        "today": today_iso,
        "period": period,
        "brief": brief,
        "cards": cards,
        "baselines": baselines,
        "comparisons": comparisons,
        "weekday_patterns": weekday_patterns,
        "activity_summary": activity_summary,
        "running_insights": running_insights,
        "fitness_age": fitness_age,
        "series": series,
        "recent_activities": activities[:40],
    }
