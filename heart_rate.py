"""Heart-rate readings for a time window, for the owner's Lift workout logger.

Garmin readings only, nothing derived: the per-second stream of a Garmin activity that overlaps the
window when its detail is cached, otherwise the all-day 2-minute samples. Zone boundaries are the
owner's Garmin heart-rate zones as reported with a recent activity.
"""

from datetime import datetime, timedelta, timezone
import json

import activity_detail
import store

MIN_OVERLAP_S = 300  # an activity must cover at least 5 minutes of the window to be "the" recording


def utc(value):
    """Garmin GMT text ("2026-12-12 12:30:00") or ISO with offset -> aware UTC datetime."""
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00").replace(" ", "T"))
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


def overlapping_activity(conn, start, end):
    """(activity row, its UTC start) overlapping [start, end] the most, or None."""
    lo = (start - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    hi = end.strftime("%Y-%m-%d %H:%M:%S")
    best = None
    for row in conn.execute(
        "SELECT activity_id, name, type, start_iso, duration_s, avg_hr, max_hr, calories, source FROM activities"
        " WHERE start_iso IS NOT NULL AND duration_s IS NOT NULL AND start_iso >= ? AND start_iso <= ?",
        (lo, hi),
    ):
        a_start = utc(row["start_iso"])
        overlap = (min(end, a_start + timedelta(seconds=row["duration_s"])) - max(start, a_start)).total_seconds()
        if overlap >= MIN_OVERLAP_S and (best is None or overlap > best[0]):
            best = (overlap, dict(row), a_start)
    return best[1:] if best else None


def activity_points(detail, a_start, start, end):
    hr = next((s for s in detail.get("streams") or [] if s.get("key") == "hr"), None)
    if not hr:
        return []
    points = []
    for axis, bpm in zip(detail.get("axis") or [], hr.get("values") or []):
        at = a_start + timedelta(seconds=axis["time_s"])
        if bpm is not None and start <= at <= end:
            points.append((at, bpm))
    return points


def all_day_points(conn, start, end, tz):
    days = {(start.astimezone(tz) + timedelta(days=d)).date().isoformat() for d in range((end - start).days + 2)}
    points = []
    for day in sorted(days):
        row = store.get_day(conn, day)
        watch = json.loads(row["watch_json"]) if row and row["watch_json"] else {}
        for p in (watch.get("heart_rate") or {}).get("points") or []:
            at = utc(p["time"])
            if p.get("value") is not None and start <= at <= end:
                points.append((at, p["value"]))
    return sorted(points)


def zone_bounds(conn, detail=None):
    """Lower bpm of Garmin zones 1–5: from this activity, else the most recent cached activity with zones."""
    candidates = [detail] if detail else []
    candidates += [json.loads(r["payload_json"]) for r in conn.execute(
        "SELECT payload_json FROM activity_details WHERE payload_json IS NOT NULL ORDER BY fetched_at DESC LIMIT 30")]
    for payload in candidates:
        zones = sorted(payload.get("zones") or [], key=lambda z: z["zone"])
        if len(zones) >= 5:
            return [z["low_bpm"] for z in zones[:5]]
    return None


def window(conn, start, end, tz):
    """Readings for [start, end] (aware datetimes) with where they came from."""
    match = overlapping_activity(conn, start, end)
    activity, detail, points = None, None, []
    if match:
        row, a_start = match
        record = activity_detail.get_detail(conn, row["activity_id"])
        detail = record["detail"] if record else None
        if detail:
            points = activity_points(detail, a_start, start, end)
        activity = {
            "id": row["activity_id"], "name": row["name"], "type": row["type"], "start": a_start.isoformat(),
            "duration_s": row["duration_s"], "avg_hr": row["avg_hr"], "max_hr": row["max_hr"], "calories": row["calories"],
            "detail_supported": bool(record and record["fetch"]["supported"]),
        }
    source = "activity" if points else None
    if not points:
        points = all_day_points(conn, start, end, tz)
        source = "all_day" if points else "none"
    return {
        "source": source,
        "activity": activity,
        "needs_detail": bool(activity and not detail and activity["detail_supported"]),
        "zone_bounds": zone_bounds(conn, detail),
        "points": [[at.isoformat(), bpm] for at, bpm in points],
    }
