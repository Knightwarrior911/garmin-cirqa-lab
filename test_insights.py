"""Integrity and actionability tests for insights.py."""

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

import insights
import store


class InsightsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.conn = store.connect_db(Path(self.tmp.name) / "test.db")
        self.today = "2026-10-15"
        self.now = datetime(2026, 10, 15, 9, 0, tzinfo=timezone.utc)

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def seed_days(self, n=35, **overrides):
        base = date.fromisoformat(self.today)
        for i in range(n - 1, -1, -1):
            d = (base - timedelta(days=i)).isoformat()
            row = {
                "date": d,
                "training_readiness": 78,
                "training_readiness_level": "HIGH",
                "readiness_updated_at": f"{d}T07:30:00+00:00",
                "sleep_seconds": 7.5 * 3600,
                "sleep_score": 82,
                "hrv_last_night": 58,
                "hrv_weekly_avg": 58,
                "hrv_baseline_low": 50,
                "hrv_baseline_high": 68,
                "hrv_status": "BALANCED",
                "resting_hr": 50,
                "body_battery_current": 74,
                "body_battery_high": 92,
                "body_battery_low": 26,
                "recovery_time_hours": 6.0,
                "stress_avg": 26,
                "steps": 8500,
                "intensity_minutes": 40,
                "acute_load": 380,
                "load_ratio": 1.05,
                "watch": {
                    "readiness_factors": [
                        {"key": "sleepScoreFactor", "label": "Last night's sleep", "value": 80, "status": "GOOD"},
                        {"key": "recoveryTimeFactor", "label": "Recovery time", "value": 85, "status": "GOOD"},
                    ],
                    "load_focus": [
                        {"key": "low_aerobic", "label": "Low aerobic", "value": 300, "min": 250, "max": 450},
                        {"key": "high_aerobic", "label": "High aerobic", "value": 240, "min": 200, "max": 400},
                        {"key": "anaerobic", "label": "Anaerobic", "value": 120, "min": 80, "max": 220},
                    ],
                    "body_battery": {"charged": 68, "drained": 62, "points": []},
                },
            }
            if d in overrides:
                row.update(overrides[d])
            store.upsert_day(self.conn, row)

    def test_missing_days_remain_missing_never_zero(self):
        store.upsert_day(self.conn, {"date": self.today, "steps": 0, "sleep_seconds": None})
        result = insights.dashboard(self.conn, self.today, period=7, now_dt=self.now)
        self.assertEqual(result["baselines"]["steps"]["latest"], 0)
        self.assertIsNone(result["baselines"]["sleep"]["latest"])
        self.assertIsNone(result["baselines"]["hrv"]["latest"])
        # Sparkline must keep None for missing days instead of filling 0
        self.assertEqual(result["baselines"]["sleep"]["spark_7d"].count(None), 7)

    def test_high_capacity_brief_when_all_native_signals_strong(self):
        self.seed_days(30)
        result = insights.dashboard(self.conn, self.today, period=28, now_dt=self.now)
        self.assertEqual(result["brief"]["state"], "ready")
        self.assertIn("High capacity", result["brief"]["badge"])
        self.assertTrue(any(c["priority"] == "positive" for c in result["cards"]))

    def test_weakest_readiness_factor_and_load_focus_gap_produce_action_cards(self):
        self.seed_days(
            30,
            **{
                self.today: {
                    "training_readiness": 32,
                    "training_readiness_level": "LOW",
                    "sleep_seconds": 5.0 * 3600,
                    "hrv_weekly_avg": 42,
                    "hrv_status": "UNBALANCED",
                    "resting_hr": 56,
                    "recovery_time_hours": 32.0,
                    "watch": {
                        "readiness_factors": [
                            {"key": "sleepHistoryFactor", "label": "Sleep history", "value": 24, "status": "POOR"},
                            {"key": "recoveryTimeFactor", "label": "Recovery time", "value": 55, "status": "MODERATE"},
                        ],
                        "load_focus": [
                            {"key": "low_aerobic", "label": "Low aerobic", "value": 120, "min": 280, "max": 480},
                            {"key": "high_aerobic", "label": "High aerobic", "value": 240, "min": 200, "max": 400},
                            {"key": "anaerobic", "label": "Anaerobic", "value": 120, "min": 80, "max": 220},
                        ],
                    },
                }
            },
        )
        result = insights.dashboard(self.conn, self.today, period=7, now_dt=self.now)
        self.assertEqual(result["brief"]["state"], "recover")
        categories = {c["category"] for c in result["cards"] if c["priority"] == "action"}
        self.assertIn("Readiness bottleneck", categories)
        self.assertIn("Autonomic recovery", categories)
        self.assertIn("Training balance", categories)

    def test_period_comparison_excludes_today_and_tracks_sport_mix(self):
        self.seed_days(20)
        # Make today an outlier so we verify today is excluded from completed-period comparison
        store.upsert_day(self.conn, {"date": self.today, "resting_hr": 99})
        store.upsert_activity(
            self.conn,
            {
                "activity_id": "a1",
                "name": "Upper Body",
                "type": "strength_training",
                "start_local": "2026-10-12 08:00:00",
                "duration_s": 2700,
                "training_load": 85,
                "avg_hr": 122,
            },
        )
        store.upsert_activity(
            self.conn,
            {
                "activity_id": "a2",
                "name": "Evening Walk",
                "type": "walking",
                "start_local": "2026-10-13 18:00:00",
                "duration_s": 1800,
                "distance_m": 2600,
                "training_load": 25,
                "avg_hr": 102,
            },
        )
        result = insights.dashboard(self.conn, self.today, period=7, now_dt=self.now)
        rhr_comp = next(c for c in result["comparisons"]["items"] if c["key"] == "resting_hr")
        self.assertEqual(rhr_comp["current"], 50.0)
        sports = {s["sport"] for s in result["activity_summary"]["breakdown"]}
        self.assertEqual(sports, {"Strength", "Walking"})
        self.assertEqual(result["activity_summary"]["total_load"], 110)

    def test_invalid_period_raises(self):
        with self.assertRaises(ValueError):
            insights.dashboard(self.conn, self.today, period=14, now_dt=self.now)

    def test_running_km_strength_mix_and_fitness_age(self):
        self.seed_days(
            30,
            **{
                self.today: {
                    "fitness_age": 26.5,
                    "chronological_age": 31,
                    "achievable_fitness_age": 24.5,
                    "watch": {
                        "fitness_age": {
                            "fitness_age": 26.5,
                            "chronological_age": 31,
                            "achievable_fitness_age": 24.5,
                            "components": [
                                {"key": "vigorousDaysAvg", "label": "Vigorous days / week", "value": 2.0, "target": 3.0, "unit": "days/wk", "potential_reduction": 1.2}
                            ],
                        }
                    },
                }
            },
        )
        # Current week Monday for 2026-10-15 (Thu) is 2026-10-12
        store.upsert_activity(
            self.conn,
            {
                "activity_id": "r1",
                "name": "Morning Run",
                "type": "running",
                "start_local": "2026-10-13 07:00:00",
                "duration_s": 1800,
                "distance_m": 5200,
                "training_load": 95,
                "avg_hr": 152,
                "aerobic_effect": 3.4,
            },
        )
        store.upsert_activity(
            self.conn,
            {
                "activity_id": "s1",
                "name": "Strength",
                "type": "strength_training",
                "start_local": "2026-10-14 07:30:00",
                "duration_s": 2700,
                "training_load": 70,
                "avg_hr": 124,
            },
        )
        result = insights.dashboard(self.conn, self.today, period=28, now_dt=self.now)
        self.assertEqual(result["running_insights"]["current_week"]["km"], 5.2)
        self.assertEqual(len(result["running_insights"]["weekly_km"]), 8)
        mix = {p["label"]: p for p in result["activity_summary"]["pillars_mix"]}
        self.assertEqual(mix["Strength"]["sessions"], 1)
        self.assertEqual(mix["Running"]["sessions"], 1)
        self.assertEqual(result["fitness_age"]["fitness_age"], 26.5)
        self.assertEqual(result["fitness_age"]["diff_from_chronological"], -4.5)
        self.assertTrue(any(c["category"] == "Fitness age" for c in result["cards"]))
        # Verify expanded weekday rhythm keys are present
        wd0 = result["weekday_patterns"]["days"][0]
        for k in ("recovery_h", "intensity", "hrv", "resting_hr", "body_battery", "run_km"):
            self.assertIn(k, wd0)


if __name__ == "__main__":
    unittest.main()
