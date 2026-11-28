"""Repeatable integration test suite for VoltGrid FastAPI backend & dispatch router."""

import unittest
from fastapi.testclient import TestClient

from backend.main import app
from backend.charger_router import CHARGING_HUBS, build_split_polylines, score_hubs_for_vehicle
from simulator.routes_blr import VEHICLE_PROFILES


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

    def test_get_fleet_vehicle_detail_and_polylines(self):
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

    def test_hub_scoring_logic(self):
        # EV_044 location in Jayanagar (12.9308, 77.5838) with low range 30 km
        scored = score_hubs_for_vehicle(12.9308, 77.5838, 30.0)
        self.assertEqual(len(scored), 4)
        # All hubs scored with composite score and estimated charge time
        for h in scored:
            self.assertIn("score", h)
            self.assertIn("est_charge_min", h)
            self.assertIn("is_reachable", h)

    def test_post_reroute_endpoint(self):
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

    def test_post_reset_endpoint(self):
        resp = self.client.post("/api/reset")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "dispatched")
        self.assertEqual(data["command"]["command_type"], "RESET_DEMO")

    def test_frontend_static_serving(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("VoltGrid", resp.text)
        self.assertIn("<div id=\"root\">", resp.text)



if __name__ == "__main__":
    unittest.main()
