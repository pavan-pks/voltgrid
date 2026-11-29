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
      'After operator approval, a command is published and the van drives to the hub, charges to its health-aware target (capped at 80% SoC), and resumes to its delivery dock from the hub.',
    segments: [
      {
        color: '#D97706',
        name: 'Active charger detour',
        meaning: 'Street path the van is currently driving.',
      },
      {
        color: '#16A34A',
        name: 'Resumed delivery path',
        meaning: 'Continuation executed automatically once the charge target is reached.',
      },
    ],
  },
};

const Eyebrow: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="vg-eyebrow">{children}</p>
);

const H1: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h1 className="text-[34px] sm:text-[46px] font-bold tracking-[-0.035em] leading-[1.06] text-ink max-w-[820px]">
    {children}
  </h1>
);

const Lede: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[15px] sm:text-[16px] leading-relaxed text-ink-2 max-w-[720px]">{children}</p>
);

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3 mb-3">
    {children}
  </div>
);

const ConsoleButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
  onClick,
  children,
}) => (
  <button
    onClick={onClick}
    className="h-10 px-5 rounded-xl vg-btn-primary text-[12px] font-semibold inline-flex items-center space-x-2"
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
    className="h-10 px-5 rounded-xl border border-line-strong bg-surface text-ink text-[12px] font-semibold shadow-card hover:shadow-panel hover:-translate-y-px transition-all"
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
      <div className="max-w-[980px] mx-auto px-6 py-14 space-y-14">
        {/* Sub-navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-line">
          <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-3">
            VoltGrid / <span className="text-ink font-semibold">{section}</span>
          </div>
          <ConsoleButton onClick={() => onNavigate('console')}>Open live console</ConsoleButton>
        </div>

        {/* ABOUT */}
        {section === 'about' && (
          <section className="space-y-12">
            <div className="relative space-y-5 pt-4">
              <div
                aria-hidden
                className="pointer-events-none absolute -top-24 -right-24 w-[420px] h-[420px] rounded-full opacity-60 blur-3xl"
                style={{ background: 'radial-gradient(circle, var(--accent-soft) 0%, transparent 70%)' }}
              />
              <Eyebrow>About</Eyebrow>
              <H1>
                Two domains in one live console:{' '}
                <span className="vg-gradient-text">EV battery intelligence</span> and fleet management.
              </H1>
              <Lede>
                VoltGrid combines two domains that usually ship as separate products.{' '}
                <strong className="text-ink">Fleet management &amp; tracking</strong> knows where every
                van is and what it is doing — live positions, street routes, delivery chains,
                dispatch. <strong className="text-ink">EV battery &amp; charging intelligence</strong>{' '}
                knows whether each van will make it — pack physics, thermal forecasting, health-aware
                charging. The console closes the loop end to end: detect the problem, plan the
                response, dispatch the fix, and resume the delivery before anything is missed.
              </Lede>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {[
                {
                  domain: 'Domain 1',
                  title: 'Fleet management & tracking',
                  text: (
                    <>
                      Five Tata Nexon EV vans (<span className="font-mono text-ink">EV_041</span>–
                      <span className="font-mono text-ink">EV_045</span>) tracked at 1 Hz on real
                      Bengaluru corridors. Street-level routing (OSRM), whole-journey planning
                      (Dijkstra over delivery docks and charging hubs), chained deliveries from drop
                      to drop, Autopilot or one-click operator dispatch, and a full alert lifecycle.
                    </>
                  ),
                },
                {
                  domain: 'Domain 2',
                  title: 'EV battery & charging intelligence',
                  text: (
                    <>
                      Per-second battery physics: SoC, SoH-adjusted usable energy, rolling{' '}
                      <span className="font-mono text-ink">Wh/km</span>, thermal trend and{' '}
                      <span className="font-mono text-ink">THERMAL_WATCH</span> forecasting, range
                      projection with dynamic reserves. Charging is health-aware — just enough energy
                      for the next leg, never past the 80% taper, zero power into a pack over 42°C.
                    </>
                  ),
                },
              ].map((pillar) => (
                <div key={pillar.domain} className="vg-card p-6">
                  <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-accent">
                    {pillar.domain}
                  </div>
                  <div className="text-[16px] font-semibold text-ink mt-1.5">{pillar.title}</div>
                  <p className="text-[12px] leading-relaxed text-ink-2 mt-2">{pillar.text}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              {[
                {
                  stat: '40.5 kWh',
                  label: 'Tata Nexon EV pack',
                  text: 'Usable energy and effective range adjust live with rolling Wh/km consumption, battery aging (SoH), and pack temperature.',
                },
                {
                  stat: '1 Hz',
                  label: 'Condense + Kafka stream',
                  text: 'Every second of GPS, voltage, current, and coolant telemetry is enriched and evaluated for proactive alerts.',
                },
                {
                  stat: '4 hubs',
                  label: 'Street-level dispatch',
                  text: 'Hubs are ranked by street detour, charge time, and queue — Autopilot picks the winner, or the operator approves. Vans charge to a health-aware target (capped at 80%) and resume on real streets.',
                },
              ].map((fact) => (
                <div key={fact.label} className="vg-card p-6">
                  <div className="font-mono font-bold text-[28px] tracking-tight tabular-nums vg-gradient-text">
                    {fact.stat}
                  </div>
                  <div className="text-[13px] font-semibold text-ink mt-2">{fact.label}</div>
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
                battery physics with fleet-level dispatch so operators act before a delivery is
                missed — or lets Autopilot act for them.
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
                <a
                  href="https://github.com/pavan-pks/voltgrid"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-4 rounded border border-line bg-surface text-ink text-[12px] font-medium hover:bg-surface-2 transition-colors inline-flex items-center"
                >
                  Source on GitHub
                </a>
              </div>
            </div>
          </section>
        )}

        {/* METHOD */}
        {section === 'method' && (
          <section className="space-y-10">
            <div className="space-y-5">
              <Eyebrow>Method</Eyebrow>
              <H1>
                Stream first, score every hub, then <span className="vg-gradient-text">route on real streets</span>.
              </H1>
              <Lede>
                Raw GPS pings cannot tell you whether a van will reach Whitefield or Electronic City.
                Each stage narrows uncertainty so the operator only sees actionable options. The model
                combines fleet management (tracking, routing, dispatch) with battery intelligence
                (physics, detection, health-aware charging) — every parameter used is listed below.
              </Lede>
            </div>

            <ol className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6 border-t border-line pt-8">
              {[
                {
                  step: '1',
                  title: 'Stream',
                  body: (
                    <>
                      1 Hz telemetry publishes SoC, SoH, pack voltage, current, cell temperatures,
                      coolant, speed, and guarded Bengaluru coordinates (
                      <span className="font-mono">12.80–13.20°N</span>,{' '}
                      <span className="font-mono">77.45–77.80°E</span>) to{' '}
                      <span className="font-mono">loner_ev_telemetry</span>.
                    </>
                  ),
                },
                {
                  step: '2',
                  title: 'Enrich & detect',
                  body: (
                    <>
                      Condense computes <span className="font-mono">power_kw</span>,{' '}
                      <span className="font-mono">coolant_delta_c</span>, rolling{' '}
                      <span className="font-mono">wh_per_km</span>,{' '}
                      <span className="font-mono">effective_range_km</span>, projected arrival SoC,
                      dynamic reserve, and a temperature trend with{' '}
                      <span className="font-mono">THERMAL_WATCH</span> forecast ETA — then classifies
                      the fleet state and raises <span className="font-mono">RANGE_DEFICIT</span> /{' '}
                      <span className="font-mono">THERMAL_SURGE</span> alerts.
                    </>
                  ),
                },
                {
                  step: '3',
                  title: 'Score hubs',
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
                  title: 'Plan the journey',
                  body: (
                    <>
                      A Dijkstra search over delivery docks and charging hubs finds the fastest
                      door-to-door path — <span className="font-mono">drive + charge + queue</span>{' '}
                      minutes — with every drive leg reachable on the pack. SoC is tracked as 2%
                      buckets, and charge stops offer just-enough targets capped at 80%.
                    </>
                  ),
                },
                {
                  step: '5',
                  title: 'Dispatch',
                  body: (
                    <>
                      Autopilot issues the reroute automatically when charge or temperature demands
                      it — or the operator approves it. The command goes to{' '}
                      <span className="font-mono">loner_ev_commands</span> and the charging branch
                      animates on the map: amber detour to the hub, green continuation to the dock.
                    </>
                  ),
                },
                {
                  step: '6',
                  title: 'Charge & resume',
                  body: (
                    <>
                      At the hub, a pack over <span className="font-mono">42°C</span> is
                      pre-conditioned at zero power before current flows (thermal gate). The van
                      charges to a health-aware target — just enough for the remaining mission plus
                      reserve, never past the 80% taper — then resumes to its delivery dock and
                      chains the next job.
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

            {/* Parameters: every constant and threshold the system uses */}
            <div className="border-t border-line pt-8 space-y-6">
              <div>
                <SectionLabel>Parameters we consider</SectionLabel>
                <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
                  Every threshold and constant behind the decisions
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6">
                {[
                  {
                    group: 'Battery & thermal state',
                    rows: [
                      ['SoC (%)', 'Remaining charge — drives range, reserves, and charge targets.'],
                      ['SoH (%)', 'Battery aging — scales usable energy (95% SoH = 95% of the 40.5 kWh pack).'],
                      ['Pack temp avg / max', 'WATCH at 40 / 42°C, CRITICAL at 45 / 48°C.'],
                      ['Coolant Δ (°C)', 'Outlet − inlet temperature. WATCH ≥ 5.5°C, CRITICAL ≥ 8°C.'],
                      ['Voltage × current', 'Instantaneous power kW; negative current while charging.'],
                    ],
                  },
                  {
                    group: 'Energy & range',
                    rows: [
                      ['Rolling Wh/km', 'Real consumption over a 20 s window, clamped 60–450.'],
                      ['Aux power (kW)', 'Cabin HVAC / auxiliary draw tracked from idle periods.'],
                      ['Usable energy', 'Pack kWh × SoH × SoC — what the battery can deliver right now.'],
                      ['Effective range', 'Usable kWh × 1000 ÷ rolling Wh/km, in km.'],
                      ['Reachable ratio', 'Range ÷ remaining route. WATCH < 1.0, CRITICAL < 0.85.'],
                      ['Projected arrival SoC', 'Current SoC − (traction Wh/km × distance + aux × ETA).'],
                      ['Dynamic reserve', '15% base; +2 at ≥185 Wh/km or ≥42°C, +1 at ≤88% SoH; capped 20%.'],
                      ['Escape margin', '8% SoC kept after the delivery to reach the nearest hub.'],
                    ],
                  },
                  {
                    group: 'Detection & forecasting',
                    rows: [
                      ['Fleet states', 'HEALTHY · WATCH · CRITICAL_THERMAL · CRITICAL_RANGE · REROUTING · CHARGING.'],
                      ['THERMAL_WATCH', 'Temp max ≥ 42°C, or avg ≥ 40°C, or coolant Δ ≥ 5.5°C.'],
                      ['THERMAL_CRIT', 'Temp max ≥ 48°C, or avg ≥ 45°C, or coolant Δ ≥ 8°C.'],
                      ['RANGE_WATCH', 'Reachable ratio < 1.0, or SoC ≤ 22% with route beyond range.'],
                      ['RANGE_CRIT', 'Reachable ratio < 0.85, or SoC ≤ 15% with route beyond range.'],
                      ['Thermal forecast', 'Temp trend (°C/min over 2 min) → minutes to 42°C if it holds.'],
                    ],
                  },
                  {
                    group: 'Charging & hubs',
                    rows: [
                      ['Charge target', 'Energy for the remaining leg + reserve + escape; ≥ +8% over arrival, 2% buckets.'],
                      ['Taper cap', 'Never fast-charge past 80% — the CV region is slow and degrades the pack.'],
                      ['Charge efficiency', '0.85 of hub power reaches the pack.'],
                      ['Thermal gate', 'Pack over 42°C charges at 0 kW while pre-conditioning cools it.'],
                      ['Hub score J', 'Travel overhead + charge time + queue delay (minutes); +1000 if unreachable.'],
                      ['Queue delay', '(4 − free ports) × 3.5 min at each hub.'],
                      ['Hub power', '50–180 kW DC fast chargers; charge time = kWh needed ÷ power.'],
                    ],
                  },
                  {
                    group: 'Routing & search',
                    rows: [
                      ['Street factor', 'Great-circle distance × 1.25 approximates street distance.'],
                      ['Urban speed', '36 km/h average for all travel-time estimates.'],
                      ['Journey search', 'Dijkstra over (stop, SoC bucket) — SoC quantised to 2%, legs arrive ≥ 1%.'],
                      ['Energy basis', '40.5 kWh pack, 145 Wh/km nominal consumption.'],
                    ],
                  },
                ].map((paramGroup) => (
                  <div key={paramGroup.group} className="vg-card p-5 space-y-1.5">
                    <div className="font-semibold text-[13px] text-ink">{paramGroup.group}</div>
                    <dl className="border-t border-line">
                      {paramGroup.rows.map(([term, meaning]) => (
                        <div key={term} className="py-1.5 border-b border-line flex items-baseline space-x-3">
                          <dt className="font-mono text-[11px] text-ink font-medium w-[38%] shrink-0">
                            {term}
                          </dt>
                          <dd className="text-[11px] text-ink-2 leading-relaxed">{meaning}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </div>

            {/* Algorithm: the computation, step by step, with worked numbers */}
            <div className="border-t border-line pt-10 space-y-6">
              <div>
                <SectionLabel>The algorithm, step by step</SectionLabel>
                <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
                  Exactly how each decision is computed
                </h2>
                <p className="text-[13px] text-ink-2 leading-relaxed max-w-[720px] mt-2">
                  Every stage below runs on live data. The numbers in the worked lines are from the
                  demo fleet — the same formulas run in the stream pipeline, the hub scorer, and the
                  journey planner.
                </p>
              </div>
              <ol className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  {
                    step: '1',
                    title: 'Normalize & window',
                    body: (
                      <>
                        Guard bounds (Bengaluru 12.80–13.20°N, 77.45–77.80°E), then measure real
                        consumption over a rolling 20 s window.
                      </>
                    ),
                    formula: 'wh_per_km = Σ energy_wh ÷ Σ distance_km  (clamp 60–450)',
                  },
                  {
                    step: '2',
                    title: 'Energy model',
                    body: (
                      <>
                        SoH shrinks the pack; SoC scales what is left. Range and arrival projection
                        follow directly.
                      </>
                    ),
                    formula: 'usable = 40.5 × SoH × SoC  ·  range = usable × 1000 ÷ Wh/km',
                  },
                  {
                    step: '3',
                    title: 'Detect & forecast',
                    body: (
                      <>
                        Classify the fleet state from thresholds, and predict when a warming pack
                        crosses 42°C at its current trend.
                      </>
                    ),
                    formula: 'eta_min = (42.0 − temp_max) ÷ trend(°C/min)',
                  },
                  {
                    step: '4',
                    title: 'Score every hub (MCDA)',
                    body: (
                      <>
                        Arrival SoC by physics, detour km over the direct path, charge time to
                        target, queue for busy ports. Lower J wins; unreachable hubs get +1000.
                      </>
                    ),
                    formula: 'J = detour/36 × 60 + kWh_needed ÷ kW × 60 + (4 − ports) × 3.5',
                  },
                  {
                    step: '5',
                    title: 'Search the journey (Dijkstra)',
                    body: (
                      <>
                        States are (stop, SoC bucket of 2%). Drive edges cost distance ÷ 36 km/h
                        and must arrive ≥ 1%; charge edges cost energy ÷ (power × 0.85). The first
                        dock pop wins minimum total minutes.
                      </>
                    ),
                    formula: 'min Σ (drive_min + charge_min + queue_min) over all stop sequences',
                  },
                  {
                    step: '6',
                    title: 'Set the charge target',
                    body: (
                      <>
                        Just enough for the onward leg from the hub, plus reserve and post-delivery
                        escape — quantised to 2%, floor of +8% over arrival, capped at 80%.
                      </>
                    ),
                    formula: 'target = min(80, max(arr + 8, need + 15))  ·  need = leg × 1.25 × Wh/km',
                  },
                  {
                    step: '7',
                    title: 'Dispatch & guard',
                    body: (
                      <>
                        Autopilot order: hands-off → at-hub → thermal emergency → can-finish →
                        needs-charge → best reachable hub. At the hub, the 42°C gate holds power at
                        0 kW until the pack is cool.
                      </>
                    ),
                    formula: 'command → loner_ev_commands → van drives → gates → charges → resumes',
                  },
                ].map((algo) => (
                  <li key={algo.step} className="vg-card p-5 space-y-2">
                    <div className="flex items-center space-x-2.5">
                      <span className="w-6 h-6 rounded-lg vg-btn-primary font-mono text-[11px] font-bold flex items-center justify-center">
                        {algo.step}
                      </span>
                      <span className="font-semibold text-[14px] text-ink">{algo.title}</span>
                    </div>
                    <p className="text-[12px] text-ink-2 leading-relaxed">{algo.body}</p>
                    <p className="font-mono text-[10.5px] text-ink bg-surface-2 border border-line rounded-lg px-3 py-2 leading-relaxed">
                      {algo.formula}
                    </p>
                  </li>
                ))}
              </ol>
            </div>

            {/* Decision model: states, hub score, autopilot rules, journey */}
            <div className="border-t border-line pt-8 space-y-6">
              <div>
                <SectionLabel>The decision model</SectionLabel>
                <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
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
          <section className="space-y-12">
            <div className="space-y-5">
              <Eyebrow>Docs</Eyebrow>
              <H1>
                How VoltGrid works, <span className="vg-gradient-text">step by step</span>.
              </H1>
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
                          EV_042, low-SoC start on EV_044, DC fast-charging to health-aware targets
                          (capped at 80%, thermal-gated), and chained delivery missions across the
                          city.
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

            {/* Key concepts & terminology, grouped by the two domains */}
            <div className="space-y-6 pt-2">
              <div>
                <SectionLabel>Key concepts &amp; terminology</SectionLabel>
                <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
                  The vocabulary, grouped by domain
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                {[
                  {
                    domain: 'Fleet management & tracking',
                    terms: [
                      ['Fleet roster', 'All five vans with live status; click one to focus it on the map.'],
                      ['Live route', 'The actual street path a van is driving right now — not a fixed corridor.'],
                      ['Delivery dock', 'The drop point of the current mission; vans chain to a new dock after each drop.'],
                      ['Charging branch', 'Amber detour to the hub plus green continuation to the dock, shown while a charge stop is active.'],
                      ['Journey plan', 'The Dijkstra result: ordered drive/charge legs with SoC flow and timing.'],
                      ['Autopilot', 'Rule engine that dispatches vans automatically — thermal emergencies, range deficits, pre-job checks.'],
                      ['Dispatch command', 'A message on loner_ev_commands telling a van to reroute to a hub.'],
                      ['Alert lifecycle', 'RANGE_DEFICIT / THERMAL_SURGE raised in-stream, cleared automatically when metrics recover.'],
                    ],
                  },
                  {
                    domain: 'EV battery & charging intelligence',
                    terms: [
                      ['SoC / SoH', 'State of charge (% remaining); state of health (aging that shrinks usable capacity).'],
                      ['Usable energy', 'Pack kWh × SoH × SoC — what the battery can deliver right now.'],
                      ['Effective range', 'Usable energy converted to km at the rolling consumption rate.'],
                      ['Rolling Wh/km', 'Real consumption measured over the last 20 seconds of driving.'],
                      ['Reachable ratio', 'Effective range ÷ remaining route distance.'],
                      ['Projected arrival SoC', 'Where the pack lands at the dock if the van keeps driving.'],
                      ['Dynamic reserve', 'Safety floor (15–20%) that widens under load, heat, or aging.'],
                      ['Thermal forecast', 'Minutes until the pack reaches the 42°C WATCH threshold at the current warming trend.'],
                      ['Charge target', 'The SoC a charge stop aims for: enough for the next leg plus margins, capped at 80%.'],
                      ['Thermal gate', 'Zero-power pre-conditioning while a hot pack (>42°C) is cooled before charging.'],
                      ['Hub score J', 'Net mission delay in minutes (travel + charge + queue) used to rank charging hubs.'],
                    ],
                  },
                ].map((column) => (
                  <div key={column.domain} className="vg-card p-5 space-y-1.5">
                    <div className="font-semibold text-[13px] text-ink">{column.domain}</div>
                    <dl className="border-t border-line">
                      {column.terms.map(([term, meaning]) => (
                        <div key={term} className="py-1.5 border-b border-line">
                          <dt className="font-mono text-[11px] text-ink font-medium">{term}</dt>
                          <dd className="text-[11px] text-ink-2 leading-relaxed mt-0.5">{meaning}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-ink-2">
                Ready to inspect live vehicles on the Bengaluru map?
              </span>
              <div className="flex flex-wrap gap-2">
                <a
                  href="https://github.com/pavan-pks/voltgrid"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-4 rounded border border-line bg-surface text-ink text-[12px] font-medium hover:bg-surface-2 transition-colors inline-flex items-center"
                >
                  github.com/pavan-pks/voltgrid
                </a>
                <ConsoleButton onClick={() => onNavigate('console')}>Return to console</ConsoleButton>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
