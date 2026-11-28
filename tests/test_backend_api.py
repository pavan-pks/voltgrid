"""Repeatable integration test suite for VoltGrid FastAPI backend & dispatch router.

All Kafka publishes and OSRM lookups are mocked so the suite is hermetic and
runs without network access or broker credentials.
"""

import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.main import app
from backend.charger_router import CHARGING_HUBS, build_split_polylines, score_hubs_for_vehicle
from backend.kafka_consumer import active_alerts, state_lock
from simulator.routes_blr import VEHICLE_PROFILES

_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"

_FAKE_ROUTE = [(12.9308, 77.5838), (12.9280, 77.5915), (12.8452, 77.6602), (12.8399, 77.6770)]


class TestVoltGridBackend(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_health_check(self):
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["service"], "voltgrid-backend")

    def test_get_hubs(self):
        resp = self.client.get("/api/hubs")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["count"], 4)
        hub_ids = [h["hub_id"] for h in data["hubs"]]
        self.assertIn("HUB_01", hub_ids)
        self.assertIn("HUB_04", hub_ids)

    @patch("backend.charger_router.get_osrm_street_route", return_value=_FAKE_ROUTE)
    def test_get_fleet_vehicle_detail_and_polylines(self, _mock_osrm):
        resp = self.client.get("/api/fleet/EV_044")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["asset_id"], "EV_044")
        self.assertIn("telemetry", data)
        self.assertIn("scored_hubs", data)
        self.assertIn("polylines", data)

        polylines = data["polylines"]
        # Verify strict DESIGN.md color tokens
        self.assertEqual(polylines["reachable"]["color"], "#2563EB")
        self.assertEqual(polylines["shortfall"]["color"], "#94A3B8")
        self.assertEqual(polylines["detour"]["color"], "#D97706")
        self.assertEqual(polylines["continuation"]["color"], "#16A34A")

        # Verify coordinates exist
        self.assertGreater(len(polylines["reachable"]["coordinates"]), 0)

    def test_get_vehicle_detail_unknown_asset_404(self):
        resp = self.client.get("/api/fleet/EV_999")
        self.assertEqual(resp.status_code, 404)

    def test_hub_scoring_logic(self):
        # EV_044 location in Jayanagar (12.9308, 77.5838) with low range 30 km
        scored = score_hubs_for_vehicle(12.9308, 77.5838, 30.0)
        self.assertEqual(len(scored), 4)
        # All hubs scored with composite score and estimated charge time
        for h in scored:
            self.assertIn("score", h)
            self.assertIn("est_charge_min", h)
            self.assertIn("is_reachable", h)

    def test_hub_scoring_sorts_by_composite_score(self):
        scored = score_hubs_for_vehicle(12.9308, 77.5838, 30.0)
        scores = [h["score"] for h in scored]
        self.assertEqual(scores, sorted(scores))

    @patch("backend.kafka_producer.publish_command", return_value=True)
    def test_post_reroute_endpoint(self, mock_publish):
        payload = {
            "asset_id": "EV_044",
            "target_hub_id": "HUB_04",
            "reason": "Test unit reroute",
        }
        resp = self.client.post("/api/reroute", json=payload)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "dispatched")
        self.assertEqual(data["command"]["command_type"], "REROUTE_TO_CHARGER")
        self.assertEqual(data["command"]["asset_id"], "EV_044")
        self.assertEqual(data["command"]["target_hub_id"], "HUB_04")
        mock_publish.assert_called_once()

    @patch("backend.kafka_producer.publish_command", return_value=True)
    def test_post_reroute_validates_asset_and_hub(self, _mock_publish):
        resp = self.client.post(
            "/api/reroute", json={"asset_id": "EV_999", "target_hub_id": "HUB_04"}
        )
        self.assertEqual(resp.status_code, 404)

        resp = self.client.post(
            "/api/reroute", json={"asset_id": "EV_044", "target_hub_id": "HUB_XYZ"}
        )
        self.assertEqual(resp.status_code, 404)

    @patch("backend.kafka_producer.publish_command", return_value=False)
    def test_post_reroute_reports_publish_failure(self, _mock_publish):
        resp = self.client.post(
            "/api/reroute", json={"asset_id": "EV_044", "target_hub_id": "HUB_04"}
        )
        self.assertEqual(resp.status_code, 503)

    @patch("backend.kafka_producer.publish_command", return_value=True)
    def test_post_reset_endpoint(self, mock_publish):
        resp = self.client.post("/api/reset")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "dispatched")
        self.assertEqual(data["command"]["command_type"], "RESET_DEMO")
        mock_publish.assert_called_once()

    @patch("backend.kafka_producer.publish_command", return_value=False)
    def test_post_reset_reports_publish_failure(self, _mock_publish):
        resp = self.client.post("/api/reset")
        self.assertEqual(resp.status_code, 503)

    @patch("backend.kafka_producer.publish_command", return_value=True)
    def test_post_clear_alert_endpoint(self, mock_publish):
        with state_lock:
            active_alerts["EV_044:RANGE_DEFICIT"] = {
                "asset_id": "EV_044",
                "alert_type": "RANGE_DEFICIT",
                "severity": "CRITICAL",
            }
        try:
            resp = self.client.post(
                "/api/alerts/clear",
                json={"asset_id": "EV_044", "alert_type": "RANGE_DEFICIT"},
            )
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertEqual(data["status"], "dispatched")
            self.assertEqual(data["cleared"], ["EV_044:RANGE_DEFICIT"])
            self.assertEqual(data["command"]["command_type"], "CLEAR_ALERT")
            with state_lock:
                self.assertNotIn("EV_044:RANGE_DEFICIT", active_alerts)
            mock_publish.assert_called_once()
        finally:
            with state_lock:
                active_alerts.pop("EV_044:RANGE_DEFICIT", None)

    @patch("backend.kafka_producer.publish_command", return_value=True)
    def test_post_clear_alert_validates_input(self, _mock_publish):
        resp = self.client.post("/api/alerts/clear", json={"asset_id": "EV_999"})
        self.assertEqual(resp.status_code, 404)

        resp = self.client.post(
            "/api/alerts/clear", json={"asset_id": "EV_044", "alert_type": "BOGUS"}
        )
        self.assertEqual(resp.status_code, 422)

    def test_get_alerts_shape(self):
        resp = self.client.get("/api/alerts")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("active_count", data)
        self.assertIn("active_alerts", data)
        self.assertIn("history", data)

    @unittest.skipUnless(
        _FRONTEND_DIST.exists(),
        "frontend/dist not built (run `npm run build` in frontend/ first)",
    )
    def test_frontend_static_serving(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("VoltGrid", resp.text)
        self.assertIn("<div id=\"root\">", resp.text)


if __name__ == "__main__":
    unittest.main()
