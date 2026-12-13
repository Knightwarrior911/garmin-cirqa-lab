"""Heart-rate window for the Lift partner app: readings source, bounds and token access. Synthetic data only."""

from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zoneinfo import ZoneInfo

import activity_detail
import app as web
import cloud_state
import heart_rate
import store

TZ = ZoneInfo("Asia/Kolkata")
TOKEN = "p" * 40


def seeded_db(folder, with_activity=True, with_detail=True):
    conn = store.connect_db(Path(folder) / "hr.db")
    # All-day samples every 2 minutes from 12:00 to 13:00 UTC (17:30–18:30 IST) on 12 Dec.
    points = [{"time": f"2026-12-12T12:{m:02d}:00+00:00", "value": 90 + m} for m in range(0, 60, 2)]
    store.upsert_day(conn, {"date": "2026-12-12", "watch": {"heart_rate": {"points": points}}})
    if with_activity:
        store.upsert_activity(conn, {"activity_id": "777", "name": "Strength", "type": "strength_training",
                                     "start_iso": "2026-12-12 12:10:00", "duration_s": 2400, "avg_hr": 120, "max_hr": 160})
    if with_detail:
        activity_detail.save_payload(conn, "777", {
            "axis": [{"time_s": t, "distance_m": None} for t in range(0, 2400, 5)],
            "streams": [{"key": "hr", "values": [100 + (t // 60) for t in range(0, 2400, 5)]}],
            "zones": [{"zone": z, "seconds": 60, "low_bpm": 90 + 15 * z} for z in range(1, 6)],
        })
    return conn


class WindowTests(unittest.TestCase):
    start = datetime(2026, 12, 12, 12, 15, tzinfo=timezone.utc)
    end = datetime(2026, 12, 12, 12, 45, tzinfo=timezone.utc)

    def test_overlapping_activity_stream_is_preferred(self):
        with tempfile.TemporaryDirectory() as folder:
            conn = seeded_db(folder)
            result = heart_rate.window(conn, self.start, self.end, TZ)
            conn.close()
        self.assertEqual(result["source"], "activity")
        self.assertEqual(result["activity"]["id"], "777")
        self.assertEqual(result["points"][0], ["2026-12-12T12:15:00+00:00", 105])  # 5 min into the activity
        self.assertEqual(len(result["points"]), 361)  # every 5 s across 30 min, both ends included
        self.assertEqual(result["zone_bounds"], [105, 120, 135, 150, 165])
        self.assertFalse(result["needs_detail"])

    def test_all_day_samples_when_the_activity_detail_is_not_cached(self):
        with tempfile.TemporaryDirectory() as folder:
            conn = seeded_db(folder, with_detail=False)
            result = heart_rate.window(conn, self.start, self.end, TZ)
            conn.close()
        self.assertEqual(result["source"], "all_day")
        self.assertTrue(result["needs_detail"])
        self.assertEqual([p[1] for p in result["points"][:3]], [106, 108, 110])  # 12:16, 12:18, 12:20
        self.assertIsNone(result["zone_bounds"])

    def test_no_readings_in_the_window(self):
        with tempfile.TemporaryDirectory() as folder:
            conn = seeded_db(folder, with_activity=False, with_detail=False)
            late = datetime(2026, 12, 12, 15, 0, tzinfo=timezone.utc)
            result = heart_rate.window(conn, late, late.replace(hour=16), TZ)
            conn.close()
        self.assertEqual((result["source"], result["points"], result["activity"]), ("none", [], None))


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {
            "CIRQA_ORIGIN": "https://cirqa.example",
            "CIRQA_ACCESS_HASH": hashlib.sha256(b"owner-test-code").hexdigest(),
            "CIRQA_PARTNER_TOKEN": TOKEN,
            "CIRQA_TIMEZONE": "Asia/Kolkata",
        })
        self.env.start()
        self.config = patch.dict(web.app.config, SECRET_KEY="test-session-secret-that-is-long-enough", TESTING=True)
        self.config.start()
        self.client = web.app.test_client()

    def tearDown(self):
        self.config.stop()
        self.env.stop()

    def get(self, query, token=TOKEN):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        return self.client.get("/api/heart-rate?" + query, base_url="https://cirqa.example", headers=headers)

    def test_requires_the_partner_token_before_reading_storage(self):
        with patch.object(cloud_state, "load_state", side_effect=AssertionError("Must not access storage")):
            for token in (None, "wrong", "owner-test-code"):
                self.assertEqual(self.get("start=2026-12-12T17:45:00%2B05:30&end=2026-12-12T18:15:00%2B05:30", token).status_code, 401)

    def test_returns_readings_without_tokens_or_database(self):
        with tempfile.TemporaryDirectory() as folder:
            conn = seeded_db(folder)
            state = {"schema": 1, "database": cloud_state.database_backup(conn), "tokens": {}, "sync": {"last_attempt": 0}, "lease": None}
            conn.close()
        with patch.object(cloud_state, "load_state", return_value=(state, '"v"')), \
                patch.object(cloud_state, "run_job", side_effect=AssertionError("refresh=0 must not sync")):
            response = self.get("start=2026-12-12T17:45:00%2B05:30&end=2026-12-12T18:15:00%2B05:30")
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual((body["source"], len(body["points"])), ("activity", 361))
        self.assertNotIn("database", body)
        self.assertNotIn("tokens", body)

    def test_rejects_bad_windows(self):
        with patch.object(cloud_state, "load_state", side_effect=AssertionError("Must not access storage")):
            self.assertEqual(self.get("start=yesterday&end=today").status_code, 400)
            self.assertEqual(self.get("start=2026-12-12T18:00:00%2B05:30&end=2026-12-12T17:00:00%2B05:30").status_code, 400)


if __name__ == "__main__":
    unittest.main()
