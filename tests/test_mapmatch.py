"""Map-matching: raw fixes snap onto streets; trails accumulate per asset."""

from backend import mapmatch as mm
from simulator.street_network import _load_polylines


def _sample_street_point():
    poly = next(p for p in _load_polylines()[0] if len(p) >= 2)
    return poly[0]


def test_snap_fix_lands_on_street():
    lat, lon = _sample_street_point()
    slat, slon = mm.snap_fix(lat + 0.0005, lon + 0.0005)  # ~75 m off the road
    # snapped point must be within the snap radius of the raw point AND on-road
    from backend.charger_router import haversine_km

    assert haversine_km(lat, lon, slat, slon) < 0.15
    assert (slat, slon) != (lat + 0.0005, lon + 0.0005)


def test_snap_fix_passes_through_off_network_fixes():
    slat, slon = mm.snap_fix(13.5, 75.0)  # nowhere near the Bengaluru network
    assert (slat, slon) == (13.5, 75.0)


def test_mapmatch_record_snaps_and_builds_trail():
    mm.clear_history("EV_T1")
    lat, lon = _sample_street_point()
    rec = {
        "asset_id": "EV_T1",
        "telemetry": {"location": {"lat": lat + 0.0003, "lon": lon + 0.0003, "speed_kmh": 30.0}},
    }
    out = mm.mapmatch_record(rec)
    loc = out["telemetry"]["location"]
    assert "traversed_path" in loc and len(loc["traversed_path"]) == 1
    # a second, different fix extends the trail
    loc2 = {"lat": lat + 0.0006, "lon": lon + 0.0006}
    out = mm.mapmatch_record({"asset_id": "EV_T1", "telemetry": {"location": loc2}})
    assert len(out["telemetry"]["location"]["traversed_path"]) == 2
    # an identical repeated fix does not grow the trail
    out = mm.mapmatch_record({"asset_id": "EV_T1", "telemetry": {"location": dict(loc2)}})
    assert len(out["telemetry"]["location"]["traversed_path"]) == 2
    mm.clear_history("EV_T1")


def test_mapmatch_record_latitude_longitude_keys_and_no_location():
    mm.clear_history("EV_T2")
    lat, lon = _sample_street_point()
    out = mm.mapmatch_record(
        {"asset_id": "EV_T2", "telemetry": {"location": {"latitude": lat + 0.0002, "longitude": lon + 0.0002}}}
    )
    assert len(out["telemetry"]["location"]["traversed_path"]) == 1
    # records without a parsable location pass through untouched
    plain = {"asset_id": "EV_T3", "telemetry": {"location": {"speed_kmh": 12.0}}}
    assert mm.mapmatch_record(plain) is plain
    mm.clear_history()
