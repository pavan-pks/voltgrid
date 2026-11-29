"""Regenerate simulator/blr_bus_network.json from BMTC route/stop data.

Source: geohacker/bmtc (github.com/geohacker/bmtc) — scraped BMTC route and
bus-stop data (2018 snapshot), used here to reconstruct real street-following
corridors citywide for the VoltGrid demo. Download the repo tarball from
codeload.github.com and point BMTC_DB at ``data/bmtc.2018.sqlite``.

The output graph edges connect consecutive bus stops along each route
(ordered by CAST(serial AS INTEGER)), skipping non-numeric coordinates,
points outside Bengaluru bounds, and gaps over 2.5 km (data artefacts).
"""

import json
import math
import sqlite3
import sys
from pathlib import Path

BMTC_DB = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/bmtc/bmtc-master/data/bmtc.2018.sqlite")
OUT = Path(__file__).resolve().parent.parent / "simulator" / "blr_bus_network.json"

LAT_BOUNDS = (12.7, 13.3)
LON_BOUNDS = (77.3, 77.9)
MAX_GAP_KM = 0.75


def hav(a, b):
    r = 6371.0
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp = math.radians(b[0] - a[0])
    dl = math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def main() -> None:
    con = sqlite3.connect(BMTC_DB)
    stops = {}
    for name, lat, lng in con.execute("SELECT name, lat, lng FROM busstop"):
        try:
            la, lo = float(lat), float(lng)
        except (TypeError, ValueError):
            continue
        if LAT_BOUNDS[0] < la < LAT_BOUNDS[1] and LON_BOUNDS[0] < lo < LON_BOUNDS[1]:
            stops[name] = (round(la, 6), round(lo, 6))

    chains = {}
    for route_no, name, serial in con.execute(
        "SELECT route_no, busstop, serial FROM bus_route ORDER BY route_no, CAST(serial AS INTEGER)"
    ):
        chains.setdefault(route_no, []).append(name)

    edges = set()
    for chain in chains.values():
        pts = [stops[n] for n in chain if n in stops]
        for a, b in zip(pts, pts[1:]):
            if a == b or hav(a, b) > MAX_GAP_KM:
                continue
            edges.add((a, b) if a < b else (b, a))

    stop_list = sorted(set(stops.values()))
    idx = {pt: i for i, pt in enumerate(stop_list)}
    out = {
        "source": "geohacker/bmtc (BMTC route/stop data 2018, github.com/geohacker/bmtc)",
        "stops": [[p[0], p[1]] for p in stop_list],
        "edges": [[idx[a], idx[b]] for a, b in sorted(edges)],
    }
    OUT.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT}: {len(stop_list)} stops, {len(edges)} edges")


if __name__ == "__main__":
    main()
