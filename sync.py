"""Collect Garmin Connect measurements. No locally invented recovery scores.

sync.py --days 30 --force backfills updated mappings. Normal sync refreshes two days.
"""

import argparse
import json
import math
import sys
from datetime import date, datetime, timedelta, timezone

import store


def number(value, maximum=None):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if (
        not math.isfinite(value)
        or value < 0
        or (maximum is not None and value > maximum)
    ):
        return None
    return value


def choose_record(payload, d, primary_key=None):
    records = payload if isinstance(payload, list) else [payload]
    records = [
        r for r in records if isinstance(r, dict) and r.get("calendarDate", d) == d
    ]
    if primary_key:
        primary = [r for r in records if r.get(primary_key) is True]
        if primary:
            records = primary
    return max(
        records,
        key=lambda r: str(r.get("timestampLocal") or r.get("timestamp") or ""),
        default={},
    )


def native_time(value):
    """Garmin GMT timestamps normalized to an explicit UTC instant."""
    try:
        if isinstance(value, str):
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).astimezone(timezone.utc).isoformat()
        if number(value) is not None:
            return datetime.fromtimestamp(value / 1000, timezone.utc).isoformat()
    except (ValueError, OverflowError, OSError):
        pass
    return None


def native_points(rows, descriptors, value_key, maximum=None, *, key="key", index="index", minimum=0):
    positions = {v.get(key): v.get(index) for v in descriptors or [] if isinstance(v, dict)}
    value_idx, time_idx = positions.get(value_key, 1), positions.get("timestamp", 0)
    if type(value_idx) is not int or value_idx < 0:
        value_idx = 1
    if type(time_idx) is not int or time_idx < 0:
        time_idx = 0
    points = []
    for row in rows or []:
        if not isinstance(row, list) or len(row) <= max(value_idx, time_idx):
            continue
        timestamp = native_time(row[time_idx])
        value = number(row[value_idx], maximum)
        if value is not None and value < minimum:
            value = None
        if timestamp:
            points.append({"time": timestamp, "value": value})
    return sorted(points, key=lambda p: p["time"])


def sleep_watch(payload):
    dto = payload.get("dailySleepDTO") or {}
    names = {0: "Deep", 1: "Light", 2: "REM", 3: "Awake"}
    points = []
    for row in payload.get("sleepLevels") or []:
        start, end = native_time(row.get("startGMT")), native_time(row.get("endGMT"))
        if start and end and end > start and row.get("activityLevel") in names:
            points.append({"start": start, "end": end, "stage": names[row["activityLevel"]]})
    metrics = []
    temperature = payload.get("avgSkinTempDeviationC")
    if isinstance(temperature, (int, float)) and not isinstance(temperature, bool) and math.isfinite(temperature):
        metrics.append({"key": "skin_temperature", "label": "Skin temperature deviation", "value": temperature, "unit": "°C", "status": "Garmin overnight deviation"})
    for key, label, raw, unit in [
        ("nap_seconds", "Nap time", dto.get("napTimeSeconds"), "s"),
        ("sleep_battery_gain", "Sleep Body Battery gain", payload.get("bodyBatteryChange"), "points"),
        ("restless_moments", "Restless moments", payload.get("restlessMomentsCount"), "events"),
    ]:
        if number(raw) is not None:
            metrics.append({"key": key, "label": label, "value": raw, "unit": unit, "status": None})
    return {"sleep": {"points": points}, "sleep_metrics": metrics}


def fetch_day(garmin, d):
    values = {"date": d}
    errors = []
    watch = {}

    def call(name):
        try:
            return getattr(garmin, name)(d)
        except Exception as exc:
            errors.append(f"{name}: {type(exc).__name__}")
            return None

    stats = call("get_stats")
    if isinstance(stats, dict):
        for field, key in {
            "steps": "totalSteps",
            "steps_goal": "dailyStepGoal",
            "active_calories": "activeKilocalories",
            "total_calories": "totalKilocalories",
            "resting_hr": "restingHeartRate",
            "stress_avg": "averageStressLevel",
            "body_battery_high": "bodyBatteryHighestValue",
            "body_battery_low": "bodyBatteryLowestValue",
        }.items():
            values[field] = number(stats.get(key))
        values["calories"] = values["active_calories"]
        moderate, vigorous = (
            number(stats.get("moderateIntensityMinutes")),
            number(stats.get("vigorousIntensityMinutes")),
        )
        values["intensity_minutes"] = (
            moderate + 2 * vigorous
            if moderate is not None and vigorous is not None
            else None
        )
    hrv = call("get_hrv_data")
    if isinstance(hrv, dict):
        summary = hrv.get("hrvSummary") or {}
        baseline = summary.get("baseline") or {}
        for field, key in [
            ("hrv_last_night", "lastNightAvg"),
            ("hrv_weekly_avg", "weeklyAvg"),
        ]:
            values[field] = number(summary.get(key))
        values["hrv_baseline_low"] = number(baseline.get("balancedLow"))
        values["hrv_baseline_high"] = number(baseline.get("balancedUpper"))
        values["hrv_status"] = (
            summary.get("status")
            if summary.get("status") not in (None, "NONE", "UNKNOWN")
            else None
        )
    sleep = call("get_sleep_data")
    if isinstance(sleep, dict):
        dto = sleep.get("dailySleepDTO") or {}
        for field, key in [
            ("sleep_seconds", "sleepTimeSeconds"),
            ("sleep_deep_s", "deepSleepSeconds"),
            ("sleep_rem_s", "remSleepSeconds"),
            ("sleep_light_s", "lightSleepSeconds"),
            ("sleep_awake_s", "awakeSleepSeconds"),
        ]:
            values[field] = number(dto.get(key))
        values["sleep_score"] = number(
            ((dto.get("sleepScores") or {}).get("overall") or {}).get("value"), 100
        )
        watch.update(sleep_watch(sleep))
    battery = call("get_body_battery")
    if isinstance(battery, list):
        entry = next(
            (b for b in battery if isinstance(b, dict) and b.get("date") == d), {}
        )
        points = native_points(entry.get("bodyBatteryValuesArray"), entry.get("bodyBatteryValueDescriptorDTOList"),
                               "bodyBatteryLevel", 100, key="bodyBatteryValueDescriptorKey", index="bodyBatteryValueDescriptorIndex")
        watch["body_battery"] = {"points": points, "charged": number(entry.get("charged")), "drained": number(entry.get("drained"))}
        levels = [p["value"] for p in watch["body_battery"]["points"] if p["value"] is not None]
        if levels:
            values["body_battery_current"] = levels[-1]
            values["body_battery_high"] = max(levels)
            values["body_battery_low"] = min(levels)
            values["body_battery_updated_at"] = entry.get("endTimestampLocal")
        else:
            values["body_battery_current"] = None
    stress = call("get_stress_data")
    if isinstance(stress, dict):
        watch["stress"] = {"points": native_points(stress.get("stressValuesArray"), stress.get("stressValueDescriptorsDTOList"), "stressLevel", 100)}
        watch["body_battery_timeline"] = {"points": native_points(stress.get("bodyBatteryValuesArray"), stress.get("bodyBatteryValueDescriptorsDTOList"),
                                                                 "bodyBatteryLevel", 100, key="bodyBatteryValueDescriptorKey", index="bodyBatteryValueDescriptorIndex")}
    heart = call("get_heart_rates")
    if isinstance(heart, dict):
        watch["heart_rate"] = {"points": native_points(heart.get("heartRateValues"), heart.get("heartRateValueDescriptors"), "heartrate", minimum=1)}
    spo2 = call("get_spo2_data")
    if isinstance(spo2, dict):
        values["spo2_avg"] = number(spo2.get("averageSpO2"), 100)
    respiration = call("get_respiration_data")
    if isinstance(respiration, dict):
        values["respiration_avg"] = number(respiration.get("avgWakingRespirationValue"))
    fit_age = call("get_fitnessage_data")
    if isinstance(fit_age, dict):
        values["fitness_age"] = number(fit_age.get("fitnessAge"), 130)
        values["chronological_age"] = number(fit_age.get("chronologicalAge"), 130)
        values["achievable_fitness_age"] = number(fit_age.get("achievableFitnessAge"), 130)
        raw_components = fit_age.get("components")
        components = []
        if isinstance(raw_components, dict):
            comp_labels = {
                "rhr": ("Resting heart rate", "bpm"),
                "vigorousDaysAvg": ("Vigorous days / week", "days/wk"),
                "vigorousMinutesAvg": ("Vigorous minutes / week", "min/wk"),
                "bmi": ("BMI", "kg/m²"),
                "bodyFat": ("Body fat", "%"),
            }
            for ckey, cdata in raw_components.items():
                if not isinstance(cdata, dict):
                    continue
                label, unit = comp_labels.get(ckey, (ckey.replace("_", " ").title(), ""))
                val = number(cdata.get("value"))
                target = number(cdata.get("targetValue"))
                reduction = number(cdata.get("potentialAgeReduction"))
                if val is not None or target is not None or reduction is not None:
                    components.append({
                        "key": ckey,
                        "label": label,
                        "value": round(val, 1) if val is not None else None,
                        "target": round(target, 1) if target is not None else None,
                        "unit": unit,
                        "potential_reduction": round(reduction, 1) if reduction is not None else None,
                        "priority": cdata.get("priority"),
                    })
        if values["fitness_age"] is not None or components:
            watch["fitness_age"] = {
                "fitness_age": values["fitness_age"],
                "chronological_age": values["chronological_age"],
                "achievable_fitness_age": values["achievable_fitness_age"],
                "previous_fitness_age": number(fit_age.get("previousFitnessAge"), 130),
                "components": components,
            }
    readiness = call("get_training_readiness")
    if readiness is not None:
        r = choose_record(readiness, d, "primaryActivityTracker")
        values["training_readiness"] = number(r.get("score"), 100)
        values["training_readiness_level"] = r.get("level")
        values["readiness_updated_at"] = r.get("timestampLocal")
        recovery = number(r.get("recoveryTime"))
        values["recovery_time_hours"] = (
            round(recovery / 60, 2) if recovery is not None else None
        )
        values["acute_load"] = number(r.get("acuteLoad"))
        watch["readiness_factors"] = [
            {"key": key, "label": label, "value": number(r.get(key + "Percent"), 100),
             "unit": "/100", "status": r.get(key + "Feedback")}
            for key, label in [
                ("sleepScoreFactor", "Last night's sleep"), ("recoveryTimeFactor", "Recovery time"),
                ("hrvFactor", "HRV status"), ("acwrFactor", "Acute load"),
                ("sleepHistoryFactor", "Sleep history"), ("stressHistoryFactor", "Stress history")
            ] if r.get(key + "Percent") is not None or r.get(key + "Feedback")
        ]
        watch["readiness_message"] = r.get("feedbackShort")
    status = call("get_training_status")
    if isinstance(status, dict):
        records = (
            (status.get("mostRecentTrainingStatus") or {}).get(
                "latestTrainingStatusData"
            )
            or {}
        ).values()
        t = choose_record(list(records), d, "primaryTrainingDevice")
        phrase = t.get("trainingStatusFeedbackPhrase")
        # Garmin's phrase is exposed verbatim, not interpreted as a medical recommendation.
        values["training_status"] = (
            phrase if phrase and not phrase.startswith("NO_STATUS") else None
        )
        load = t.get("acuteTrainingLoadDTO") or {}
        values["load_ratio"] = number(load.get("dailyAcuteChronicWorkloadRatio"))
        if number(load.get("dailyTrainingLoadAcute")) is not None:
            values["acute_load"] = load["dailyTrainingLoadAcute"]
        vo2 = (status.get("mostRecentVO2Max") or {}).get("generic") or {}
        # Never misdate Garmin's most-recent (possibly old) measurement as today's.
        values["vo2_max"] = (
            number(vo2.get("vo2MaxPreciseValue"))
            if vo2.get("calendarDate") == d
            else None
        )
        balance = choose_record(list(((status.get("mostRecentTrainingLoadBalance") or {}).get("metricsTrainingLoadBalanceDTOMap") or {}).values()), d, "primaryTrainingDevice")
        watch["load_focus"] = [
            {"key": key, "label": label, "value": number(balance.get("monthlyLoad" + suffix)),
             "min": number(balance.get("monthlyLoad" + suffix + "TargetMin")),
             "max": number(balance.get("monthlyLoad" + suffix + "TargetMax"))}
            for key, label, suffix in [
                ("low_aerobic", "Low aerobic", "AerobicLow"),
                ("high_aerobic", "High aerobic", "AerobicHigh"),
                ("anaerobic", "Anaerobic", "Anaerobic")
            ] if number(balance.get("monthlyLoad" + suffix)) is not None
        ]
    values["extracted_json"] = json.dumps(values)
    values["watch"] = watch
    return values, errors


def extract_activity(a):
    return {
        "activity_id": a.get("activityId"),
        "name": a.get("activityName"),
        "type": (a.get("activityType") or {}).get("typeKey"),
        "start_local": a.get("startTimeLocal"),
        "start_iso": a.get("startTimeGMT"),
        "duration_s": number(a.get("duration")),
        "distance_m": number(a.get("distance")),
        "calories": number(a.get("calories")),
        "avg_hr": number(a.get("averageHR")),
        "max_hr": number(a.get("maxHR")),
        "elevation_m": number(a.get("elevationGain")),
        "training_load": number(a.get("activityTrainingLoad")),
        "aerobic_effect": number(a.get("aerobicTrainingEffect"), 5),
        "anaerobic_effect": number(a.get("anaerobicTrainingEffect"), 5),
        "effect_label": a.get("trainingEffectLabel") if isinstance(a.get("trainingEffectLabel"), str) else None,
    }


def sync_native_workouts(garmin, conn):
    """Cache accessible calendar workouts, not unverified watch-generated suggestions."""
    today = date.today()
    checked_at = store.now_iso()
    row = conn.execute(
        "SELECT value_json FROM training_documents WHERE kind='native_workouts'"
    ).fetchone()
    previous = json.loads(row["value_json"]) if row else {}
    if str(previous.get("checked_at", ""))[:10] == today.isoformat():
        return
    next_month = (today.replace(day=28) + timedelta(days=4)).replace(day=1)
    final_month_day = (next_month.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    result = dict(previous, checked_at=checked_at, error=None)
    try:
        items = []
        for month in (today.replace(day=1), next_month):
            payload = garmin.get_scheduled_workouts(month.year, month.month)
            if not isinstance(payload, dict) or not isinstance(payload.get("calendarItems"), list):
                raise ValueError("Unsupported calendar response")
            items.extend(payload["calendarItems"])
        workouts = {}
        for item in items:
            if not isinstance(item, dict) or item.get("itemType") != "workout":
                continue
            day = item.get("date")
            if not isinstance(day, str):
                continue
            try:
                scheduled_date = date.fromisoformat(day[:10])
            except ValueError:
                continue
            identifier = item.get("workoutId") or item.get("itemId") or item.get("id")
            if identifier is None:
                continue
            name = item.get("title") or item.get("workoutName") or "Scheduled Garmin workout"
            description = item.get("description")
            workouts[(scheduled_date.isoformat(), str(identifier))] = {
                "id": str(identifier), "date": scheduled_date.isoformat(),
                "name": str(name)[:200],
                "description": description[:1000] if isinstance(description, str) else "",
            }
        plans = garmin.get_training_plans()
        if not isinstance(plans, dict) or not isinstance(plans.get("trainingPlanList"), list):
            raise ValueError("Unsupported training plan response")
        result.update(
            workouts=sorted(workouts.values(), key=lambda item: (item["date"], item["id"])),
            plans_count=len(plans["trainingPlanList"]), last_success_at=checked_at,
            range_start=today.replace(day=1).isoformat(), range_end=final_month_day.isoformat(),
        )
    except Exception:
        result["error"] = "Garmin calendar or plan retrieval was unavailable. Any previous schedule is retained, not confirmed current."
    conn.execute(
        "INSERT INTO training_documents(kind,value_json,updated_at) VALUES('native_workouts',?,?) "
        "ON CONFLICT(kind) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",
        (json.dumps(result, allow_nan=False), checked_at),
    )
    conn.commit()


def sync_real(garmin, conn, days, force=False, quiet=False):
    written, acts_written, errors = 0, 0, []
    for d in store.iso_days_back(days):
        if (
            store.get_day(conn, d)
            and not force
            and d < (date.today() - timedelta(days=1)).isoformat()
        ):
            continue
        values, failures = fetch_day(garmin, d)
        errors.extend(f"{d} {e}" for e in failures)
        if len(values) > 2:
            # Missing keys mean a failed endpoint: preserve those existing values.
            store.upsert_day(conn, values, source="garmin")
            written += 1
    try:
        for a in garmin.get_activities(0, 100) or []:
            if isinstance(a, dict) and a.get("activityId") is not None:
                store.upsert_activity(conn, extract_activity(a), source="garmin")
                acts_written += 1
    except Exception as exc:
        errors.append(f"get_activities: {type(exc).__name__}")
    sync_native_workouts(garmin, conn)
    store.log_sync(
        conn,
        "garmin",
        days,
        written,
        acts_written,
        ok=not errors,
        error="; ".join(errors) or None,
    )
    if not quiet:
        print(
            f"Synced {written} days, {acts_written} activities; {len(errors)} endpoint errors."
        )
        for e in errors:
            print(e)
    return not errors


def main():
    import msvcrt

    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--days", type=int, default=30)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    if not 1 <= args.days <= 365:
        ap.error("--days must be between 1 and 365")
    from garmin_client import connect

    store.DATA_DIR.mkdir(exist_ok=True)
    with (store.DATA_DIR / "sync.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            print("A Garmin sync is already running.")
            sys.exit(2)
        try:
            conn = store.connect_db()
            try:
                garmin = connect(interactive=not args.quiet)
                success = sync_real(garmin, conn, args.days, args.force, args.quiet)
            finally:
                conn.close()
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
    if not success:
        sys.exit(1)


if __name__ == "__main__":
    main()
