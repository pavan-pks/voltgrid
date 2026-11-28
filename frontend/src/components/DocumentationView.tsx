import React, { useState } from 'react';
import { ArrowRight } from 'lucide-react';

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
    state: string;
    summary: string;
    segments: { color: string; name: string; meaning: string }[];
  }
> = {
  nominal: {
    label: 'Nominal transit',
    state: 'On route',
    summary:
      'Effective range exceeds the remaining corridor distance and pack temperature stays in band. The map shows one clean path to the delivery dock.',
    segments: [
      {
        color: '#2563EB',
        name: 'Reachable route',
        meaning: 'Full remaining corridor covered by current battery charge.',
      },
    ],
  },
  alert: {
    label: 'Range or thermal alert',
    state: 'Needs charge',
    summary:
      'The pipeline detects a range shortfall or thermal surge. The route splits into reachable vs. shortfall segments and the recommended charger detour is previewed.',
    segments: [
      {
        color: '#2563EB',
        name: 'Reachable portion',
        meaning: 'Distance the van can safely cover on current SoC.',
      },
      {
        color: '#94A3B8',
        name: 'Unreachable shortfall',
        meaning: 'Corridor distance that exceeds current pack range.',
      },
      {
        color: '#D97706',
        name: 'Previewed charger detour',
        meaning: 'Street route to the selected fast-charging hub.',
      },
      {
        color: '#16A34A',
        name: 'Post-charge continuation',
        meaning: 'Street route from the charging hub to the delivery dock.',
      },
    ],
  },
  reroute: {
    label: 'Charger reroute & resume',
    state: 'To charger',
    summary:
      'After operator approval, a command is published and the van drives to the hub, charges to 80% SoC, and resumes to its delivery dock from the hub.',
    segments: [
      {
        color: '#D97706',
        name: 'Active charger detour',
        meaning: 'Street path the van is currently driving.',
      },
      {
        color: '#16A34A',
        name: 'Resumed delivery path',
        meaning: 'Continuation executed automatically once SoC reaches 80%.',
      },
    ],
  },
};

const Eyebrow: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-accent">
    {children}
  </p>
);

const H1: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h1 className="text-[30px] sm:text-[38px] font-bold tracking-[-0.03em] leading-[1.1] text-ink max-w-[760px]">
    {children}
  </h1>
);

const Lede: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[15px] leading-relaxed text-ink-2 max-w-[720px]">{children}</p>
);

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3 mb-3">
    {children}
  </div>
);

const ConsoleButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
  onClick,
  children,
}) => (
  <button
    onClick={onClick}
    className="h-9 px-4 rounded bg-ink text-canvas text-[12px] font-medium inline-flex items-center space-x-2 hover:opacity-90 transition-opacity"
  >
    <span>{children}</span>
    <ArrowRight className="w-3.5 h-3.5" />
  </button>
);

const GhostButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
  onClick,
  children,
}) => (
  <button
    onClick={onClick}
    className="h-9 px-4 rounded border border-line bg-surface text-ink text-[12px] font-medium hover:bg-surface-2 transition-colors"
  >
    {children}
  </button>
);

export const DocumentationView: React.FC<DocumentationViewProps> = ({
  section,
  onNavigate,
  onFocusVehicle,
}) => {
  const [scenarioKey, setScenarioKey] = useState<RouteScenarioKey>('alert');
  const activeScenario = ROUTE_SCENARIOS[scenarioKey];

  return (
    <div className="flex-1 overflow-y-auto bg-canvas text-ink select-text">
      <div className="max-w-[920px] mx-auto px-6 py-12 space-y-12">
        {/* Sub-navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line">
          <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-3">
            VoltGrid / <span className="text-ink font-semibold">{section}</span>
          </div>
          <ConsoleButton onClick={() => onNavigate('console')}>Open live console</ConsoleButton>
        </div>

        {/* ABOUT */}
        {section === 'about' && (
          <section className="space-y-10">
            <div className="space-y-4">
              <Eyebrow>About</Eyebrow>
              <H1>Commercial EV fleets need live range certainty before a van gets stranded in traffic.</H1>
              <Lede>
                VoltGrid is a real-time EV fleet telemetry and charging-dispatch console for Bengaluru
                logistics corridors. It monitors five Tata Nexon EV delivery vans (
                <span className="font-mono text-ink">EV_041</span>–
                <span className="font-mono text-ink">EV_045</span>), computes live battery and thermal
                physics through Condense and Apache Kafka, and routes at-risk vehicles to scored
                fast-charging hubs — either automatically via Autopilot or with one operator click.
                Each van works a chain of deliveries: after a drop it starts its next route from the
                delivery spot itself.
              </Lede>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 border-t border-line">
              {[
                {
                  stat: '40.5 kWh',
                  label: 'Tata Nexon EV pack',
                  text: 'Usable energy and effective range adjust live with rolling Wh/km consumption and pack temperature.',
                },
                {
                  stat: '1 Hz',
                  label: 'Condense + Kafka stream',
                  text: 'Every second of GPS, voltage, current, and coolant telemetry is enriched and evaluated for proactive alerts.',
                },
                {
                  stat: '4 hubs',
                  label: 'Street-level dispatch',
                  text: 'Hubs are ranked by street detour, charge time, and queue — Autopilot picks the winner, or the operator approves. Vans charge to 80% and resume on real streets.',
                },
              ].map((fact) => (
                <div key={fact.label} className="py-5 sm:pr-6 border-b sm:border-b-0 border-line">
                  <div className="font-mono font-bold text-[26px] tracking-tight tabular-nums text-ink">
                    {fact.stat}
                  </div>
                  <div className="text-[13px] font-semibold text-ink mt-1">{fact.label}</div>
                  <p className="text-[12px] leading-relaxed text-ink-2 mt-1.5">{fact.text}</p>
                </div>
              ))}
            </div>

            <div className="space-y-4 border-t border-line pt-8">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
                Why we built it: reactive breakdown alerts arrive too late.
              </h2>
              <Lede>
                In Bengaluru stop-and-go traffic, a battery running low on charge or overheating past
                45°C needs intervention kilometers before failure. VoltGrid pairs stream-computed
                range physics with street-level charger routing so operators act before a delivery is
                missed.
              </Lede>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => {
                    onNavigate('console');
                    onFocusVehicle('EV_044');
                  }}
                  className="h-9 px-4 rounded border border-line bg-surface text-ink text-[12px] font-medium hover:bg-surface-2 transition-colors"
                >
                  Inspect EV_044 range deficit
                </button>
                <button
                  onClick={() => {
                    onNavigate('console');
                    onFocusVehicle('EV_042');
                  }}
                  className="h-9 px-4 rounded border border-line bg-surface text-ink text-[12px] font-medium hover:bg-surface-2 transition-colors"
                >
                  Inspect EV_042 thermal surge
                </button>
                <GhostButton onClick={() => onNavigate('method')}>Read the method</GhostButton>
              </div>
            </div>
          </section>
        )}

        {/* METHOD */}
        {section === 'method' && (
          <section className="space-y-10">
            <div className="space-y-4">
              <Eyebrow>Method</Eyebrow>
              <H1>Stream first, score every hub, then route on real streets.</H1>
              <Lede>
                Raw GPS pings cannot tell you whether a van will reach Whitefield or Electronic City.
                Each stage narrows uncertainty so the operator only sees actionable options.
              </Lede>
            </div>

            <ol className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6 border-t border-line pt-8">
              {[
                {
                  step: '1',
                  title: 'Stream',
                  body: (
                    <>
                      1 Hz telemetry publishes SoC, pack voltage, current, cell temperatures, and
                      guarded Bengaluru coordinates (<span className="font-mono">12.80–13.20°N</span>,{' '}
                      <span className="font-mono">77.45–77.80°E</span>) to{' '}
                      <span className="font-mono">loner_ev_telemetry</span>.
                    </>
                  ),
                },
                {
                  step: '2',
                  title: 'Enrich',
                  body: (
                    <>
                      Condense computes instantaneous <span className="font-mono">power_kw</span>,{' '}
                      <span className="font-mono">coolant_delta_c</span>, rolling{' '}
                      <span className="font-mono">wh_per_km</span>, and{' '}
                      <span className="font-mono">effective_range_km</span>, flagging{' '}
                      <span className="font-mono">RANGE_DEFICIT</span> or{' '}
                      <span className="font-mono">THERMAL_SURGE</span>.
                    </>
                  ),
                },
                {
                  step: '3',
                  title: 'Score',
                  body: (
                    <>
                      Every hub is scored by the decision model{' '}
                      <span className="font-mono">J = travel + charge + queue</span> (minutes of net
                      mission delay, with a +1000 penalty if unreachable on current range). The
                      lowest score wins; the operator can preview any hub's route live.
                    </>
                  ),
                },
                {
                  step: '4',
                  title: 'Dispatch',
                  body: (
                    <>
                      Autopilot issues the reroute automatically when charge or temperature demands
                      it — or the operator approves it. The command goes to{' '}
                      <span className="font-mono">loner_ev_commands</span>, the van drives to the
                      hub, charges to a health-aware target (capped at 80%), then resumes to its
                      delivery dock.
                    </>
                  ),
                },
              ].map((item) => (
                <li key={item.step} className="space-y-1.5">
                  <div className="flex items-center space-x-2.5">
                    <span className="font-mono text-[12px] font-semibold text-accent">
                      {item.step.padStart(2, '0')}
                    </span>
                    <span className="font-semibold text-[14px] text-ink">{item.title}</span>
                  </div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">{item.body}</p>
                </li>
              ))}
            </ol>

            {/* Decision model: states, hub score, autopilot rules, journey */}
            <div className="border-t border-line pt-8 space-y-6">
              <div>
                <SectionLabel>The decision model</SectionLabel>
                <h2 className="text-[17px] font-semibold text-ink">
                  How VoltGrid decides where and when a van charges
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6">
                <div className="space-y-1.5">
                  <div className="font-semibold text-[14px] text-ink">15% Reserve &amp; Escape Buffer</div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    Instead of diverting mid-trip at an arbitrary percentage, VoltGrid projects
                    arrival SoC at the delivery dock using{' '}
                    <span className="font-mono text-ink">traction Wh/km + aux_power_kw × ETA</span>.
                    If the van arrives with at least{' '}
                    <strong className="text-ink">15% SoC</strong> and retains an{' '}
                    <strong className="text-ink">8% post-delivery escape margin</strong> to reach
                    the nearest charger afterward, it completes the delivery first.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-[14px] text-ink">Load &amp; Drain-Aware Reserve</div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    Heavy cargo loads, stop-and-go traffic, cabin HVAC draw, and battery aging
                    raise consumption. When rolling draw exceeds{' '}
                    <span className="font-mono text-ink">185 Wh/km</span>, pack temperature hits{' '}
                    <span className="font-mono text-ink">42°C+</span>, or SoH drops below{' '}
                    <span className="font-mono text-ink">88%</span>, the safety reserve automatically
                    widens up to <strong className="text-ink">20%</strong>.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-[14px] text-ink">Autopilot &amp; Thermal Override</div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    Thermal emergencies (<span className="font-mono text-ink">CRITICAL_THERMAL</span>)
                    always override delivery priority and route immediately to the nearest DC charger
                    for active cooling. For range deficits, Autopilot ranks hubs using{' '}
                    <span className="font-mono text-ink">J = detour_min + charge_min + queue_min</span>{' '}
                    toward the van&apos;s actual destination, targets{' '}
                    <strong className="text-ink">just enough SoC</strong> for the next leg, and never
                    fast-charges past <strong className="text-ink">80%</strong> to avoid the slow CV
                    taper.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-[14px] text-ink">Continuous Delivery Chaining</div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    Upon completing a delivery, each van automatically accepts its next job to a
                    different Bengaluru destination directly from its current spot. Before
                    departing, a pre-job feasibility check verifies whether it can finish the new
                    leg above reserve; if not, it charges at the optimal nearby hub first.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-[14px] text-ink">Journey Planning (Dijkstra)</div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    <span className="font-mono text-ink">Route &amp; stops</span> scans the{' '}
                    <strong className="text-ink">whole journey</strong>: a Dijkstra search over delivery
                    points and charging hubs where every candidate path costs{' '}
                    <span className="font-mono text-ink">drive + charge + queue time</span> and drive legs
                    must be reachable on the pack. The winning charging branch animates on the map
                    with flowing dashes; the panel breaks down each leg with SoC flow and timing.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-[14px] text-ink">Battery &amp; Charging Intelligence</div>
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    The pack temperature trend (<span className="font-mono text-ink">°C/min</span>) drives a{' '}
                    <strong className="text-ink">THERMAL_WATCH forecast</strong> — minutes until the
                    pack reaches 42°C if the trend holds. Charging is health-aware: vans stop at the{' '}
                    <strong className="text-ink">minimum energy the next leg needs</strong> (never past
                    the 80% taper), and a hot pack is pre-conditioned with zero power before energy
                    flows. Battery aging (SoH) shrinks usable energy and range directly.
                  </p>
                </div>
              </div>
            </div>

            {/* Route state explorer */}
            <div className="border-t border-line pt-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <SectionLabel>Interactive route legend</SectionLabel>
                  <h2 className="text-[17px] font-semibold text-ink">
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
                        className={`h-8 px-3 rounded text-[11px] font-medium border transition-colors ${
                          active
                            ? 'bg-ink text-canvas border-ink'
                            : 'bg-surface text-ink-2 border-line hover:bg-surface-2'
                        }`}
                      >
                        {ROUTE_SCENARIOS[key].label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border border-line rounded p-4 space-y-3">
                <div className="flex items-center space-x-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    {activeScenario.state}
                  </span>
                  <span className="text-[12px] font-medium text-ink">{activeScenario.label}</span>
                </div>
                <p className="text-[12px] text-ink-2 leading-relaxed">{activeScenario.summary}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  {activeScenario.segments.map((seg) => (
                    <div key={seg.name} className="flex items-start space-x-2.5">
                      <span
                        className="w-3 h-3 rounded-[2px] shrink-0 mt-0.5"
                        style={{ backgroundColor: seg.color }}
                      />
                      <div>
                        <div className="text-[12px] font-semibold text-ink">{seg.name}</div>
                        <div className="text-[11px] text-ink-3">{seg.meaning}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <details className="border-t border-line pt-4">
                <summary className="cursor-pointer text-[12px] font-semibold text-ink hover:text-accent">
                  Read the BMS &amp; range equations
                </summary>
                <dl className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-6 text-[12px]">
                  {[
                    {
                      term: 'Power (kW)',
                      formula: '(V × I) / 1000',
                      note: 'Positive current indicates discharge; negative indicates regenerative braking or hub charging.',
                    },
                    {
                      term: 'Effective range (km)',
                      formula: '(usable_kwh × 1000) / wh_per_km_rolling',
                      note: 'Compared directly against remaining route distance.',
                    },
                    {
                      term: 'Coolant delta (°C)',
                      formula: 'outlet_temp_c − inlet_temp_c',
                      note: 'Triggers THERMAL_SURGE when pack heat exceeds safe thresholds.',
                    },
                  ].map((item) => (
                    <div key={item.term}>
                      <dt className="font-mono font-semibold text-ink">{item.term}</dt>
                      <dd className="mt-1 text-ink-2">
                        <code className="font-mono text-[11px] text-ink">{item.formula}</code>.{' '}
                        {item.note}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            </div>
          </section>
        )}

        {/* DOCS */}
        {section === 'docs' && (
          <section className="space-y-10">
            <div className="space-y-4">
              <Eyebrow>Docs</Eyebrow>
              <H1>How VoltGrid works, step by step.</H1>
              <Lede>
                No background needed. Each step explains what the system does, how it is wired, and
                what it gives the fleet operator. Every topic, endpoint, and parameter reflects the
                live codebase.
              </Lede>
            </div>

            <ol className="border-t border-line">
              {[
                {
                  title: '1. Bengaluru corridors & telemetry simulator',
                  body: (
                    <>
                      Five vehicles (<span className="font-mono">EV_041</span>–
                      <span className="font-mono">EV_045</span>) drive OSRM street routes across
                      Silk Board–Whitefield, Old Madras Road, Bellary Road, Hosur Road, and
                      Koramangala–Bellandur, at 12× demo pacing. Each van emits 1 Hz{' '}
                      <span className="font-mono">ev_battery_telemetry</span> (
                      <span className="font-mono">v1.0</span>) messages. When a delivery is
                      completed the next mission starts from the delivery spot, heading to a new
                      drop across the city.
                    </>
                  ),
                  note: 'For the operator: every van moves along real Bengaluru streets with realistic battery drain, and its live route — not a fixed corridor — is what the map draws.',
                },
                {
                  title: '2. Condense & Apache Kafka stream processing',
                  body: (
                    <>
                      Telemetry flows over <span className="font-mono">SASL_PLAINTEXT</span> /{' '}
                      <span className="font-mono">SCRAM-SHA-512</span> on{' '}
                      <span className="font-mono">loner_</span>-prefixed topics:{' '}
                      <span className="font-mono">loner_ev_telemetry</span> (raw),{' '}
                      <span className="font-mono">loner_ev_enriched</span> (computed BMS &amp; range
                      metrics), <span className="font-mono">loner_ev_alerts</span> (
                      <span className="font-mono">RANGE_DEFICIT</span> /{' '}
                      <span className="font-mono">THERMAL_SURGE</span>), and{' '}
                      <span className="font-mono">loner_ev_commands</span> (dispatch commands).
                    </>
                  ),
                  note: 'For the operator: range shortfalls and thermal spikes are detected in-stream before the dashboard even renders them.',
                },
                {
                  title: '3. FastAPI dispatch bridge & WebSocket',
                  body: (
                    <>
                      The backend consumes enriched topics under a{' '}
                      <span className="font-mono">loner_</span> consumer group and exposes{' '}
                      <span className="font-mono">/api/fleet</span>,{' '}
                      <span className="font-mono">/api/fleet/{'{asset_id}'}</span>,{' '}
                      <span className="font-mono">/api/hubs</span>,{' '}
                      <span className="font-mono">/api/alerts</span>,{' '}
                      <span className="font-mono">/api/reroute</span>,{' '}
                      <span className="font-mono">/api/alerts/clear</span>,{' '}
                      <span className="font-mono">/api/reset</span>, and{' '}
                      <span className="font-mono">/api/autopilot</span> (GET status / POST toggle),
                      while pushing 1 Hz snapshots, alerts, and autopilot decisions over{' '}
                      <span className="font-mono">/ws/fleet</span>.
                    </>
                  ),
                  note: 'For the operator: clicking any charging hub in the inspector immediately previews its street detour and continuation path on the map.',
                },
                {
                  title: '4. Bengaluru map: 2D / 3D / Drone views & 3D overlay',
                  body: (
                    <>
                      MapLibre GL JS renders Carto streets and 3D building extrusions, while an
                      isolated Three.js overlay canvas renders procedural 3D EV vans, charging
                      stations, and delivery docks at 60 FPS. Three camera modes — flat{' '}
                      <span className="font-mono">2D</span>, tilted{' '}
                      <span className="font-mono">3D</span>, and a{' '}
                      <span className="font-mono">Drone</span> chase camera behind the selected van.
                      Click a van to select it: the map focuses in, shows its journey (with the
                      charging branch when needed), and hides the other vans.
                    </>
                  ),
                  note: 'For the operator: uncluttered overview by default, full journey clarity on one van at a time, and a growing amber detour line the moment a reroute is dispatched.',
                },
                {
                  title: '5. Real vs. simulated & attributions',
                  body: null,
                  note: null,
                  custom: (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-1 text-[12px] text-ink-2">
                      <div>
                        <div className="font-semibold text-ink mb-1">Real</div>
                        <p>
                          Kafka &amp; Condense stream pipeline, FastAPI/WebSocket dispatch, Autopilot
                          decision model, OSRM street geometry, Bengaluru corridors and charging hub
                          coordinates.
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-ink mb-1">Simulated</div>
                        <p>
                          Tata Nexon EV battery discharge at 12× demo pacing, thermal stress on
                          EV_042, low-SoC start on EV_044, DC fast-charging to 80%, and chained
                          delivery missions across the city.
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-ink mb-1">Attributions</div>
                        <p>
                          3D models: procedural Three.js geometry (no third-party assets). Map
                          tiles: Carto / OpenStreetMap. Routing: OSRM.
                        </p>
                      </div>
                    </div>
                  ),
                },
              ].map((item) => (
                <li key={item.title} className="py-6 border-b border-line space-y-2">
                  <h2 className="text-[15px] font-semibold text-ink">{item.title}</h2>
                  {item.body && (
                    <p className="text-[13px] text-ink-2 leading-relaxed">{item.body}</p>
                  )}
                  {item.custom}
                  {item.note && (
                    <p className="text-[12px] text-ink pt-2 border-t border-line">
                      <span className="font-semibold">For the operator:</span>
                      {item.note.replace('For the operator:', '')}
                    </p>
                  )}
                </li>
              ))}
            </ol>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-ink-2">
                Ready to inspect live vehicles on the Bengaluru map?
              </span>
              <ConsoleButton onClick={() => onNavigate('console')}>Return to console</ConsoleButton>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
