"""Condense dispatch commands: tolerant parsing and Condense-first deferral."""

import time

from backend.autopilot import AutopilotDecision
from backend.kafka_consumer import normalize_command, set_decision_sink


def test_normalize_producer_schema():
    cmd = normalize_command(
        {
            "schema_version": "1.0",
            "command_type": "REROUTE_TO_CHARGER",
            "asset_id": "EV_042",
            "target_hub_id": "HUB_02",
            "reason": "Projected arrival SoC below reserve",
        }
    )
    assert cmd == {
        "command_type": "REROUTE_TO_CHARGER",
        "asset_id": "EV_042",
        "target_hub_id": "HUB_02",
        "reason": "Projected arrival SoC below reserve",
    }


def test_normalize_loose_schema_on_commands_topic():
    cmd = normalize_command(
        {"action": "start_charge", "vehicle_id": "EV_042", "hub_id": "HUB_02"},
        allow_loose=True,
    )
    assert cmd is not None
    assert cmd["asset_id"] == "EV_042" and cmd["target_hub_id"] == "HUB_02"
    # nested target also accepted
    cmd = normalize_command(
        {"type": "REROUTE", "van_id": "EV_043", "target": {"hub_id": "HUB_03"}},
        allow_loose=True,
    )
    assert cmd is not None and cmd["target_hub_id"] == "HUB_03"


def test_strict_mode_ignores_loose_or_junk_records():
    assert normalize_command({"action": "REROUTE", "asset_id": "EV_042"}) is None
    assert normalize_command({"command_type": "PING"}) is None
    assert normalize_command({"command_type": "REROUTE_TO_CHARGER"}) is None  # no asset
    assert normalize_command({"alert_type": "LOW_SOC", "asset_id": "EV_042"}) is None


def test_reset_needs_no_asset():
    cmd = normalize_command({"command_type": "RESET_DEMO"})
    assert cmd is not None and cmd["command_type"] == "RESET_DEMO"


def test_condense_first_deferral_then_fallback(monkeypatch):
    import scripts.demo_server as ds

    executed = []
    monkeypatch.setattr(ds, "_execute_decision", lambda d: executed.append(d) or True)
    ds.kc.kafka_live.set()
    try:
        d = AutopilotDecision(
            asset_id="EV_041", action="REROUTE_TO_CHARGER", target_hub_id="HUB_01", reason="x"
        )
        assert ds._dispatch_decision(d) is True
        assert not executed
        assert "awaiting Condense" in d.reason
        ds._pump_pending_dispatch()  # still inside the grace window
        assert not executed
        with ds._sim_lock:
            for k, (dec, ts) in list(ds._pending_dispatch.items()):
                ds._pending_dispatch[k] = (dec, time.monotonic() - ds.CONDENSE_FALLBACK_SEC - 1)
        ds._pump_pending_dispatch()
        assert executed and executed[0] is d
    finally:
        with ds._sim_lock:
            ds._pending_dispatch.clear()
        ds.kc.kafka_live.clear()


def test_apr_executes_immediately_without_condense(monkeypatch):
    import scripts.demo_server as ds

    executed = []
    monkeypatch.setattr(ds, "_execute_decision", lambda d: executed.append(d) or True)
    ds.kc.kafka_live.clear()
    d = AutopilotDecision(
        asset_id="EV_041", action="REROUTE_TO_CHARGER", target_hub_id="HUB_01", reason="x"
    )
    assert ds._dispatch_decision(d) is True
    assert executed and executed[0] is d


def test_decision_sink_roundtrip():
    seen = []
    set_decision_sink(lambda cmd: seen.append(cmd) or True)
    from backend import kafka_consumer as kc

    assert kc._decision_sink is not None
    kc._decision_sink({"command_type": "REROUTE_TO_CHARGER", "asset_id": "EV_042"})
    assert len(seen) == 1
    set_decision_sink(None)
