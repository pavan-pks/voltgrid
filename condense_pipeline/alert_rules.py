"""Proactive alert rules for VoltGrid enriched EV telemetry."""

from __future__ import annotations

import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from condense_pipeline.transform_enrichment import (
    RANGE_CRIT_RATIO,
    RANGE_CRIT_SOC_PCT,
    RANGE_WATCH_RATIO,
    RANGE_WATCH_SOC_PCT,
    THERMAL_CRIT_COOLANT_DELTA_C,
    THERMAL_CRIT_TEMP_AVG_C,
    THERMAL_CRIT_TEMP_MAX_C,
    THERMAL_WATCH_COOLANT_DELTA_C,
    THERMAL_WATCH_TEMP_AVG_C,
    THERMAL_WATCH_TEMP_MAX_C,
)

AlertType = Literal["RANGE_DEFICIT", "THERMAL_SURGE"]
AlertSeverity = Literal["WATCH", "CRITICAL"]


def _build_alert(
    *,
    enriched: dict[str, Any],
    alert_type: AlertType,
    severity: AlertSeverity,
    summary: str,
    metrics: dict[str, float],
) -> dict[str, Any]:
    timestamp_utc = enriched.get("timestamp_utc") or (
        datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    )
    alert_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{enriched['asset_id']}:{alert_type}:{severity}:{timestamp_utc}"))
    return {
        "schema_version": "1.0",
        "event_type": "ev_alert",
        "alert_id": alert_id,
        "timestamp_utc": timestamp_utc,
        "asset_id": enriched["asset_id"],
        "alert_type": alert_type,
        "severity": severity,
        "fleet_state": enriched.get("fleet_state", "WATCH"),
        "metrics": metrics,
        "summary": summary,
    }


def evaluate_alerts(enriched: dict[str, Any]) -> list[dict[str, Any]]:
    """Evaluate an enriched telemetry record and return 0 or more alert payloads."""
    battery = enriched.get("battery", {})
    charging = enriched.get("charging", {})
    location = enriched.get("location", {})

    asset_id = str(enriched.get("asset_id", "UNKNOWN"))
    is_charging = bool(charging.get("is_charging", False))

    soc_pct = float(battery.get("state_of_charge_pct", 0.0))
    temp_avg_c = float(battery.get("battery_temp_avg_c", 0.0))
    temp_max_c = float(battery.get("battery_temp_max_c", 0.0))
    coolant_delta_c = float(enriched.get("coolant_delta_c", 0.0))
    effective_range_km = float(enriched.get("effective_range_km", 0.0))
    remaining_route_km = float(location.get("remaining_route_km", 0.0))
    reachable_ratio = float(enriched.get("reachable_ratio", 1.0))
    wh_per_km_rolling = float(enriched.get("wh_per_km_rolling", 145.0))

    alerts: list[dict[str, Any]] = []

    # 1. Thermal Surge Evaluation
    thermal_severity: AlertSeverity | None = None
    if (
        temp_max_c >= THERMAL_CRIT_TEMP_MAX_C
        or temp_avg_c >= THERMAL_CRIT_TEMP_AVG_C
        or coolant_delta_c >= THERMAL_CRIT_COOLANT_DELTA_C
    ):
        thermal_severity = "CRITICAL"
    elif (
        temp_max_c >= THERMAL_WATCH_TEMP_MAX_C
        or temp_avg_c >= THERMAL_WATCH_TEMP_AVG_C
        or coolant_delta_c >= THERMAL_WATCH_COOLANT_DELTA_C
    ):
        thermal_severity = "WATCH"

    if thermal_severity is not None:
        action_phrase = (
            "Immediate load reduction and thermal-safe charging detour recommended."
            if thermal_severity == "CRITICAL"
            else "Monitor cooling loop and prepare proactive hub stop."
        )
        summary = (
            f"{asset_id} pack thermal {thermal_severity.lower()} condition: "
            f"max cell {temp_max_c:.1f} C, avg {temp_avg_c:.1f} C, "
            f"coolant delta {coolant_delta_c:.1f} C. {action_phrase}"
        )
        alerts.append(
            _build_alert(
                enriched=enriched,
                alert_type="THERMAL_SURGE",
                severity=thermal_severity,
                summary=summary,
                metrics={
                    "battery_temp_max_c": round(temp_max_c, 2),
                    "battery_temp_avg_c": round(temp_avg_c, 2),
                    "coolant_delta_c": round(coolant_delta_c, 2),
                },
            )
        )

    # 2. Range Deficit Evaluation (skip while actively charging at a station)
    if not is_charging:
        range_severity: AlertSeverity | None = None
        if reachable_ratio < RANGE_CRIT_RATIO or (
            soc_pct <= RANGE_CRIT_SOC_PCT and remaining_route_km > effective_range_km
        ):
            range_severity = "CRITICAL"
        elif reachable_ratio < RANGE_WATCH_RATIO or soc_pct <= RANGE_WATCH_SOC_PCT:
            range_severity = "WATCH"

        if range_severity is not None:
            shortfall_km = max(0.0, round(remaining_route_km - effective_range_km, 2))
            action_phrase = (
                "Approve charger reroute immediately."
                if range_severity == "CRITICAL"
                else "Schedule nearby DC fast-charger stop along corridor."
            )
            summary = (
                f"{asset_id} range {range_severity.lower()}: effective range "
                f"{effective_range_km:.1f} km vs {remaining_route_km:.1f} km remaining "
                f"(shortfall {shortfall_km:.1f} km, SoC {soc_pct:.1f}%, {wh_per_km_rolling:.0f} Wh/km). "
                f"{action_phrase}"
            )
            alerts.append(
                _build_alert(
                    enriched=enriched,
                    alert_type="RANGE_DEFICIT",
                    severity=range_severity,
                    summary=summary,
                    metrics={
                        "effective_range_km": round(effective_range_km, 2),
                        "remaining_route_km": round(remaining_route_km, 2),
                        "reachable_ratio": round(reachable_ratio, 4),
                        "state_of_charge_pct": round(soc_pct, 2),
                        "wh_per_km_rolling": round(wh_per_km_rolling, 2),
                    },
                )
            )

    return alerts


class AlertEvaluator:
    """Stateful alert evaluator that emits on new alerts or severity changes."""

    def __init__(self) -> None:
        self._active_severity: dict[tuple[str, AlertType], AlertSeverity] = {}

    def evaluate(self, enriched: dict[str, Any]) -> list[dict[str, Any]]:
        """Return only newly triggered or severity-changed alerts for the stream."""
        asset_id = str(enriched.get("asset_id", "UNKNOWN"))
        current_alerts = evaluate_alerts(enriched)
        current_by_type: dict[AlertType, dict[str, Any]] = {
            a["alert_type"]: a for a in current_alerts
        }

        emitted: list[dict[str, Any]] = []
        for alert_type in ("THERMAL_SURGE", "RANGE_DEFICIT"):
            alert = current_by_type.get(alert_type)  # type: ignore[arg-type]
            key = (asset_id, alert_type)  # type: ignore[assignment]
            if alert is None:
                self._active_severity.pop(key, None)
                continue
            prev_sev = self._active_severity.get(key)
            if prev_sev != alert["severity"]:
                self._active_severity[key] = alert["severity"]
                emitted.append(alert)
        return emitted


if __name__ == "__main__":
    healthy_record = {
        "timestamp_utc": "2026-11-28T09:05:00Z",
        "asset_id": "EV_041",
        "fleet_state": "HEALTHY",
        "coolant_delta_c": 2.8,
        "effective_range_km": 212.5,
        "reachable_ratio": 1.0,
        "wh_per_km_rolling": 145.0,
        "battery": {
            "state_of_charge_pct": 78.0,
            "battery_temp_avg_c": 32.0,
            "battery_temp_max_c": 33.4,
        },
        "charging": {"is_charging": False},
        "location": {"remaining_route_km": 14.5},
    }

    range_watch_record = {
        **healthy_record,
        "asset_id": "EV_044",
        "fleet_state": "WATCH",
        "effective_range_km": 55.2,
        "reachable_ratio": 0.92,
        "wh_per_km_rolling": 152.0,
        "battery": {**healthy_record["battery"], "state_of_charge_pct": 21.5},
        "location": {"remaining_route_km": 60.0},
    }

    range_critical_record = {
        **range_watch_record,
        "fleet_state": "CRITICAL_RANGE",
        "effective_range_km": 42.8,
        "reachable_ratio": 0.6903,
        "wh_per_km_rolling": 185.0,
        "battery": {**healthy_record["battery"], "state_of_charge_pct": 18.0},
        "location": {"remaining_route_km": 62.0},
    }

    thermal_watch_record = {
        **healthy_record,
        "asset_id": "EV_042",
        "fleet_state": "WATCH",
        "coolant_delta_c": 6.1,
        "battery": {
            "state_of_charge_pct": 65.0,
            "battery_temp_avg_c": 41.2,
            "battery_temp_max_c": 43.8,
        },
    }

    thermal_critical_record = {
        **thermal_watch_record,
        "fleet_state": "CRITICAL_THERMAL",
        "coolant_delta_c": 8.8,
        "battery": {
            "state_of_charge_pct": 63.0,
            "battery_temp_avg_c": 46.2,
            "battery_temp_max_c": 49.1,
        },
    }

    print("=== alert_rules.py smoke test ===")
    for label, rec in (
        ("Healthy (expect 0 alerts)", healthy_record),
        ("EV_044 Range WATCH", range_watch_record),
        ("EV_044 Range CRITICAL", range_critical_record),
        ("EV_042 Thermal WATCH", thermal_watch_record),
        ("EV_042 Thermal CRITICAL", thermal_critical_record),
    ):
        alerts = evaluate_alerts(rec)
        print(f"\n[{label}] -> {len(alerts)} alert(s)")
        if alerts:
            print(json.dumps(alerts, indent=2))
