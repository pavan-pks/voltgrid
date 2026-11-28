"""Battery & charging intelligence in the simulator: thermal-gated charging
(pack pre-conditioning) and health-aware (min-energy) charge targets."""

from __future__ import annotations

from simulator.ev_telemetry_sim import VehicleSimState
from simulator.routes_blr import VEHICLE_PROFILES


def _sim() -> VehicleSimState:
    profile = next(iter(VEHICLE_PROFILES.values()))
    return VehicleSimState(profile=profile)


class TestThermalGate:
    def test_hot_pack_pre_conditions_before_power(self):
        sim = _sim()
        sim.mode = "CHARGING"
        sim.target_hub_id = "HUB_01"
        sim.target_soc_pct = 80.0
        sim.soc_pct = 40.0
        sim.temp_max_c = 45.0
        sim.temp_avg_c = 42.0
        soc_before = sim.soc_pct
        out = sim.step(1.0)
        assert sim.charging_power_kw == 0.0
        assert sim.soc_pct == soc_before  # no energy into a hot pack
        assert sim.temp_max_c < 45.0  # pre-conditioning cools first
        assert out["charging"]["charging_power_kw"] == 0.0

    def test_cool_pack_charges_normally(self):
        sim = _sim()
        sim.mode = "CHARGING"
        sim.target_hub_id = "HUB_01"
        sim.target_soc_pct = 80.0
        sim.soc_pct = 40.0
        sim.temp_max_c = 35.0
        sim.temp_avg_c = 33.0
        soc_before = sim.soc_pct
        out = sim.step(1.0)
        assert sim.charging_power_kw > 0.0
        assert sim.soc_pct > soc_before
        assert out["charging"]["charging_power_kw"] > 0.0


class TestSmartChargeTarget:
    def test_target_within_taper_cap_and_sufficient(self):
        sim = _sim()
        assert sim.reroute_to_hub("HUB_01")
        assert sim.target_soc_pct <= 80.0
        assert sim.target_soc_pct >= min(sim.soc_pct + 8.0, 80.0)

    def test_target_capped_even_near_full(self):
        sim = _sim()
        sim.soc_pct = 78.0
        assert sim.reroute_to_hub("HUB_01")
        assert sim.target_soc_pct <= 80.0

    def test_telemetry_exposes_target_and_gate(self):
        sim = _sim()
        sim.mode = "CHARGING"
        sim.target_hub_id = "HUB_01"
        sim.target_soc_pct = 57.0
        sim.soc_pct = 40.0
        sim.temp_max_c = 45.0
        sim.temp_avg_c = 42.0
        out = sim.step(1.0)
        assert out["charging"]["target_soc_pct"] == 57.0
        assert out["charging"]["thermal_gated"] is True
