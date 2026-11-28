import React, { useState } from 'react';
import { ArrowRight, Activity, Cpu, MapPin, Navigation, ShieldAlert, Layers } from 'lucide-react';

export type AppView = 'console' | 'about' | 'method' | 'docs';

interface DocumentationViewProps {
  section: Exclude<AppView, 'console'>;
  onNavigate: (view: AppView) => void;
  onFocusVehicle: (assetId: string) => void;
}

type RouteScenarioKey = 'nominal' | 'alert' | 'reroute';

const ROUTE_SCENARIOS: Record<
  RouteScenarioKey,
  {
    label: string;
    badge: string;
    badgeClass: string;
    summary: string;
    segments: { color: string; name: string; meaning: string }[];
  }
> = {
  nominal: {
    label: 'Nominal Transit',
    badge: 'ON ROUTE',
    badgeClass: 'bg-[#F1F5F9] text-[#16A34A] border-[#E2E8F0]',
    summary:
      'Effective range exceeds remaining corridor distance and pack temperature stays below 45°C. The operator sees a clean blue path to the delivery dock.',
    segments: [
      {
        color: '#2563EB',
        name: 'Reachable Route',
        meaning: 'Full remaining corridor covered by current battery charge.',
      },
    ],
  },
  alert: {
    label: 'Range or Thermal Alert',
    badge: 'NEEDS CHARGE',
    badgeClass: 'bg-[#FEE2E2] text-[#991B1B] border-[#FCA5A5]',
    summary:
      'Condense detects a range shortfall or thermal surge. The map splits the route into reachable vs. shortfall segments and previews the recommended charger detour.',
    segments: [
      {
        color: '#2563EB',
        name: 'Reachable Portion',
        meaning: 'Distance the van can safely cover on current SoC.',
      },
      {
        color: '#94A3B8',
        name: 'Unreachable Shortfall',
        meaning: 'Remaining corridor distance that exceeds current pack range.',
      },
      {
        color: '#D97706',
        name: 'Previewed Charger Detour',
        meaning: 'Street route to the selected fast-charging hub.',
      },
      {
        color: '#16A34A',
        name: 'Post-Charge Continuation',
        meaning: 'Street route from the charging hub to the delivery dock.',
      },
    ],
  },
  reroute: {
    label: 'Charger Reroute & Resume',
    badge: 'GOING TO CHARGER',
    badgeClass: 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]',
    summary:
      'After operator approval on loner_ev_commands, the van drives along OSRM streets to the hub, charges to 80% SoC, and resumes to its delivery dock from the hub.',
    segments: [
      {
        color: '#D97706',
        name: 'Active Charger Detour',
        meaning: 'Live OSRM street path the van is currently driving.',
      },
      {
        color: '#16A34A',
        name: 'Resumed Delivery Path',
        meaning: 'OSRM street continuation executed automatically once SoC reaches 80%.',
      },
    ],
  },
};

export const DocumentationView: React.FC<DocumentationViewProps> = ({
  section,
  onNavigate,
  onFocusVehicle,
}) => {
  const [scenarioKey, setScenarioKey] = useState<RouteScenarioKey>('alert');
  const activeScenario = ROUTE_SCENARIOS[scenarioKey];

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8FAFC] text-[#0F172A] select-text">
      <div className="max-w-[960px] mx-auto px-6 py-10 space-y-10">
        {/* Sub-navigation breadcrumbs & quick switch */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
          <div className="flex items-center space-x-2 text-[11px] font-mono uppercase tracking-wider text-[#64748B]">
            <span>VoltGrid</span>
            <span>/</span>
            <span className="text-[#0F172A] font-semibold">{section}</span>
          </div>
          <button
            onClick={() => onNavigate('console')}
            className="h-8 px-3 rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] text-white text-[12px] font-medium inline-flex items-center space-x-1.5 transition-colors"
          >
            <span>Open Live Console</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* ABOUT SECTION */}
        {section === 'about' && (
          <section className="space-y-8">
            <div className="space-y-3">
              <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.08em] text-[#2563EB]">
                About
              </p>
              <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.02em] leading-[1.15] text-[#0F172A]">
                Commercial EV fleets need live range certainty before a van gets stranded in traffic.
              </h1>
              <p className="text-[15px] leading-relaxed text-[#475569] max-w-[740px]">
                VoltGrid is a real-time EV fleet telemetry and charging-dispatch console built for Bengaluru
                logistics corridors. It monitors five Tata Nexon EV delivery vans (<span className="font-mono text-[#0F172A]">EV_041</span>–<span className="font-mono text-[#0F172A]">EV_045</span>),
                computes live battery and thermal physics through Condense and Apache Kafka, and lets dispatchers
                reroute at-risk vehicles to scored fast-charging hubs with one click.
              </p>
            </div>

            {/* 3-Column Key Facts */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="font-mono font-bold text-[26px] tracking-tight tabular-nums text-[#0F172A]">
                  40.5 kWh
                </div>
                <div className="text-[13px] font-semibold text-[#0F172A]">Tata Nexon EV Pack</div>
                <p className="text-[12px] leading-relaxed text-[#64748B]">
                  Usable energy and effective range adjust dynamically with rolling Wh/km consumption and pack temperature.
                </p>
              </div>

              <div className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="font-mono font-bold text-[26px] tracking-tight tabular-nums text-[#0F172A]">
                  1 Hz
                </div>
                <div className="text-[13px] font-semibold text-[#0F172A]">Condense + Kafka Stream</div>
                <p className="text-[12px] leading-relaxed text-[#64748B]">
                  Every second of vehicle GPS, voltage, current, and coolant telemetry is enriched and evaluated for proactive alerts.
                </p>
              </div>

              <div className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="font-mono font-bold text-[26px] tracking-tight tabular-nums text-[#0F172A]">
                  5 Hubs
                </div>
                <div className="text-[13px] font-semibold text-[#0F172A]">OSRM Street Dispatch</div>
                <p className="text-[12px] leading-relaxed text-[#64748B]">
                  Charging hubs are ranked by street detour distance, available bays, and charger kW—then vans resume on real streets.
                </p>
              </div>
            </div>

            {/* Live Incident Entry Points */}
            <div className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-4">
              <div className="space-y-1">
                <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[#0F172A]">
                  Why we built it: reactive breakdown alerts arrive too late.
                </h2>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  In Bengaluru stop-and-go traffic, a battery pack running low on charge or overheating past 45°C needs
                  intervention kilometers before failure. VoltGrid pairs stream-computed range physics with street-level
                  charger routing so operators act before a delivery is missed.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => {
                    onNavigate('console');
                    onFocusVehicle('EV_044');
                  }}
                  className="h-8 px-3 rounded-[6px] border border-[#FCA5A5] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#991B1B] text-[12px] font-medium inline-flex items-center space-x-1.5 transition-colors"
                >
                  <span>Inspect EV_044 Range Deficit</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => {
                    onNavigate('console');
                    onFocusVehicle('EV_042');
                  }}
                  className="h-8 px-3 rounded-[6px] border border-[#FCD34D] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#92400E] text-[12px] font-medium inline-flex items-center space-x-1.5 transition-colors"
                >
                  <span>Inspect EV_042 Thermal Surge</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => onNavigate('method')}
                  className="h-8 px-3 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] text-[12px] font-medium inline-flex items-center space-x-1.5 transition-colors"
                >
                  <span>Read the Method</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* METHOD SECTION */}
        {section === 'method' && (
          <section className="space-y-8">
            <div className="space-y-3">
              <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.08em] text-[#2563EB]">
                Method · Our Process
              </p>
              <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.02em] leading-[1.15] text-[#0F172A]">
                Stream first, score every hub, then route on real streets.
              </h1>
              <p className="text-[15px] leading-relaxed text-[#475569] max-w-[740px]">
                Raw GPS pings cannot tell you whether a van will reach Whitefield or Electronic City. Each stage in
                VoltGrid narrows uncertainty so the operator only sees actionable options.
              </p>
            </div>

            {/* 4-Step Pipeline */}
            <ol className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <li className="p-4 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="flex items-center space-x-2">
                  <span className="w-5 h-5 rounded-[4px] bg-[#0F172A] text-white font-mono text-[11px] font-bold flex items-center justify-center">
                    1
                  </span>
                  <span className="font-semibold text-[13px] text-[#0F172A]">Stream</span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  1 Hz telemetry publishes SoC, pack voltage, current, cell temperatures, and guarded Bengaluru coordinates
                  (<span className="font-mono">12.80–13.20°N</span>, <span className="font-mono">77.45–77.80°E</span>) to{' '}
                  <span className="font-mono">loner_ev_telemetry</span>.
                </p>
              </li>

              <li className="p-4 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="flex items-center space-x-2">
                  <span className="w-5 h-5 rounded-[4px] bg-[#0F172A] text-white font-mono text-[11px] font-bold flex items-center justify-center">
                    2
                  </span>
                  <span className="font-semibold text-[13px] text-[#0F172A]">Enrich</span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  Condense computes instantaneous <span className="font-mono">power_kw</span>,{' '}
                  <span className="font-mono">coolant_delta_c</span>, rolling <span className="font-mono">wh_per_km</span>,
                  and <span className="font-mono">effective_range_km</span>, flagging <span className="font-mono">RANGE_DEFICIT</span> or{' '}
                  <span className="font-mono">THERMAL_SURGE</span>.
                </p>
              </li>

              <li className="p-4 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="flex items-center space-x-2">
                  <span className="w-5 h-5 rounded-[4px] bg-[#0F172A] text-white font-mono text-[11px] font-bold flex items-center justify-center">
                    3
                  </span>
                  <span className="font-semibold text-[13px] text-[#0F172A]">Score</span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  The backend ranks five Bengaluru fast-charging hubs by detour distance, available charger bays, and
                  station kW rating, letting the operator preview any hub’s route live.
                </p>
              </li>

              <li className="p-4 rounded-[6px] bg-white border border-[#E2E8F0] space-y-1.5">
                <div className="flex items-center space-x-2">
                  <span className="w-5 h-5 rounded-[4px] bg-[#0F172A] text-white font-mono text-[11px] font-bold flex items-center justify-center">
                    4
                  </span>
                  <span className="font-semibold text-[13px] text-[#0F172A]">Dispatch</span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  Approving a reroute sends a command to <span className="font-mono">loner_ev_commands</span>. The van
                  drives OSRM streets to the hub, charges to 80% SoC, and continues along OSRM streets to its delivery dock.
                </p>
              </li>
            </ol>

            {/* Interactive Route State Explorer */}
            <div className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-[#64748B]">
                    Interactive Route Legend
                  </p>
                  <h2 className="text-[16px] font-semibold text-[#0F172A]">
                    How polylines reflect vehicle state
                  </h2>
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Route state">
                  {(Object.keys(ROUTE_SCENARIOS) as RouteScenarioKey[]).map((key) => {
                    const active = scenarioKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setScenarioKey(key)}
                        className={`h-7 px-2.5 rounded-[6px] text-[11px] font-medium border transition-colors ${
                          active
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        {ROUTE_SCENARIOS[key].label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                <div className="flex items-center space-x-2">
                  <span
                    className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-[4px] border ${activeScenario.badgeClass}`}
                  >
                    {activeScenario.badge}
                  </span>
                  <span className="text-[12px] font-medium text-[#0F172A]">{activeScenario.label}</span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">{activeScenario.summary}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  {activeScenario.segments.map((seg) => (
                    <div
                      key={seg.name}
                      className="p-2.5 rounded-[6px] bg-white border border-[#E2E8F0] flex items-start space-x-2.5"
                    >
                      <span
                        className="w-3 h-3 rounded-[3px] shrink-0 mt-0.5"
                        style={{ backgroundColor: seg.color }}
                      />
                      <div>
                        <div className="text-[12px] font-semibold text-[#0F172A]">{seg.name}</div>
                        <div className="text-[11px] text-[#64748B]">{seg.meaning}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <details className="pt-2 border-t border-[#E2E8F0]">
                <summary className="cursor-pointer text-[12px] font-semibold text-[#0F172A] hover:text-[#2563EB]">
                  Read the BMS & Range Equations
                </summary>
                <dl className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
                  <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <dt className="font-mono font-semibold text-[#0F172A]">Power (kW)</dt>
                    <dd className="mt-1 text-[#475569]">
                      <code className="font-mono text-[11px] text-[#0F172A]">(V × I) / 1000</code>. Positive current
                      indicates discharge; negative indicates regenerative braking or hub charging.
                    </dd>
                  </div>
                  <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <dt className="font-mono font-semibold text-[#0F172A]">Effective Range (km)</dt>
                    <dd className="mt-1 text-[#475569]">
                      <code className="font-mono text-[11px] text-[#0F172A]">
                        (usable_kwh × 1000) / wh_per_km_rolling
                      </code>
                      , compared directly against remaining OSRM route distance.
                    </dd>
                  </div>
                  <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <dt className="font-mono font-semibold text-[#0F172A]">Coolant Delta (°C)</dt>
                    <dd className="mt-1 text-[#475569]">
                      <code className="font-mono text-[11px] text-[#0F172A]">
                        battery_temp_max_c - coolant_inlet_temp_c
                      </code>
                      . Triggers <span className="font-mono">THERMAL_SURGE</span> when pack heat exceeds safe thresholds.
                    </dd>
                  </div>
                </dl>
              </details>
            </div>
          </section>
        )}

        {/* DOCS SECTION */}
        {section === 'docs' && (
          <section className="space-y-8">
            <div className="space-y-3">
              <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.08em] text-[#2563EB]">
                Docs
              </p>
              <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.02em] leading-[1.15] text-[#0F172A]">
                How VoltGrid works, step by step.
              </h1>
              <p className="text-[15px] leading-relaxed text-[#475569] max-w-[740px]">
                No background needed. Each step explains what the system does, how it is wired, and what it gives the
                fleet operator. Every topic, endpoint, and parameter reflects the live codebase.
              </p>
            </div>

            <ol className="space-y-4">
              <li className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-2">
                <div className="flex items-center space-x-2">
                  <MapPin className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="text-[15px] font-semibold text-[#0F172A]">
                    1. Bengaluru Corridors & Telemetry Simulator
                  </h2>
                </div>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  Five vehicles (<span className="font-mono">EV_041</span>–<span className="font-mono">EV_045</span>)
                  drive OSRM street routes across MG Road–Whitefield, Outer Ring Road, Hebbal–Yeshwanthpur,
                  Jayanagar–Electronic City, and Koramangala–Airport Rd. Each van emits 1 Hz{' '}
                  <span className="font-mono">ev_battery_telemetry</span> (<span className="font-mono">v1.0</span>)
                  messages.
                </p>
                <p className="text-[12px] text-[#0F172A] pt-1 border-t border-[#F1F5F9]">
                  <span className="font-semibold">For the operator:</span> every van moves along real Bengaluru streets
                  with realistic battery drain and corridor destinations marked by Delivery Docks.
                </p>
              </li>

              <li className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-2">
                <div className="flex items-center space-x-2">
                  <Cpu className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="text-[15px] font-semibold text-[#0F172A]">
                    2. Condense & Apache Kafka Stream Processing
                  </h2>
                </div>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  Telemetry flows over <span className="font-mono">SASL_PLAINTEXT</span> /{' '}
                  <span className="font-mono">SCRAM-SHA-512</span> using <span className="font-mono">loner_</span>{' '}
                  prefixed topics: <span className="font-mono">loner_ev_telemetry</span> (raw),{' '}
                  <span className="font-mono">loner_ev_enriched</span> (computed BMS & range metrics),{' '}
                  <span className="font-mono">loner_ev_alerts</span> (<span className="font-mono">RANGE_DEFICIT</span> /{' '}
                  <span className="font-mono">THERMAL_SURGE</span>), and <span className="font-mono">loner_ev_commands</span>{' '}
                  (dispatch reroute & reset commands).
                </p>
                <p className="text-[12px] text-[#0F172A] pt-1 border-t border-[#F1F5F9]">
                  <span className="font-semibold">For the operator:</span> range shortfalls and thermal spikes are
                  detected in-stream before the dashboard even renders them.
                </p>
              </li>

              <li className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-2">
                <div className="flex items-center space-x-2">
                  <Activity className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="text-[15px] font-semibold text-[#0F172A]">
                    3. FastAPI Dispatch Bridge & WebSocket
                  </h2>
                </div>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  The backend consumes enriched Kafka topics under a <span className="font-mono">loner_</span> consumer
                  group and exposes <span className="font-mono">/api/fleet</span>,{' '}
                  <span className="font-mono">/api/fleet/{'{asset_id}'}?hub_id=...</span>,{' '}
                  <span className="font-mono">/api/hubs</span>, <span className="font-mono">/api/alerts</span>,{' '}
                  <span className="font-mono">/api/reroute</span>, and <span className="font-mono">/api/reset</span>,
                  while pushing 1 Hz snapshots and alerts over <span className="font-mono">/ws/fleet</span>.
                </p>
                <p className="text-[12px] text-[#0F172A] pt-1 border-t border-[#F1F5F9]">
                  <span className="font-semibold">For the operator:</span> clicking any charging hub in the inspector
                  immediately previews its street detour and continuation path on the map.
                </p>
              </li>

              <li className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-2">
                <div className="flex items-center space-x-2">
                  <Layers className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="text-[15px] font-semibold text-[#0F172A]">
                    4. 2.5D Bengaluru Map & 3D Vehicle Overlay
                  </h2>
                </div>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  MapLibre GL JS renders Carto Voyager streets and 3D building extrusions, while an isolated Three.js
                  overlay canvas renders glTF EV vans at 60 FPS using time-based interpolation. Selecting a vehicle
                  unlocks its route polylines and optional <strong>Drone Follow</strong> chase camera.
                </p>
                <p className="text-[12px] text-[#0F172A] pt-1 border-t border-[#F1F5F9]">
                  <span className="font-semibold">For the operator:</span> uncluttered map overview by default, with
                  turn-by-turn route clarity and chase camera when inspecting a single van.
                </p>
              </li>

              <li className="p-5 rounded-[6px] bg-white border border-[#E2E8F0] space-y-2">
                <div className="flex items-center space-x-2">
                  <ShieldAlert className="w-4 h-4 text-[#D97706]" />
                  <h2 className="text-[15px] font-semibold text-[#0F172A]">
                    5. Real vs. Simulated & Attributions
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-[12px] text-[#475569]">
                  <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="font-semibold text-[#0F172A] mb-1">Real</div>
                    <p>
                      Kafka & Condense stream pipeline, FastAPI/WebSocket dispatch, OSRM street geometry, Bengaluru
                      corridors and charging hub coordinates.
                    </p>
                  </div>
                  <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="font-semibold text-[#0F172A] mb-1">Simulated</div>
                    <p>
                      Tata Nexon EV battery discharge, 6x time-compressed driving, thermal surge on EV_042, low-SoC start
                      on EV_044, and 80% hub fast-charging.
                    </p>
                  </div>
                  <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="font-semibold text-[#0F172A] mb-1">Attributions</div>
                    <p>
                      3D van model: Khronos Group CesiumMilkTruck (CC-BY-4.0). Map tiles: Carto Voyager / OpenStreetMap.
                      Routing: OSRM.
                    </p>
                  </div>
                </div>
              </li>
            </ol>

            <div className="p-4 rounded-[6px] bg-white border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center space-x-2 text-[12px] text-[#475569]">
                <Navigation className="w-4 h-4 text-[#0F172A]" />
                <span>Ready to inspect live vehicles on the Bengaluru map?</span>
              </div>
              <button
                onClick={() => onNavigate('console')}
                className="h-8 px-3 rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] text-white text-[12px] font-medium inline-flex items-center space-x-1.5 transition-colors"
              >
                <span>Return to Console</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
