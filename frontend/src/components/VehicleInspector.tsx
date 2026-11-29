import React, { useState } from 'react';
import { X, CheckCircle, RefreshCw } from 'lucide-react';
import { EVTelemetry, JourneyLeg, VehicleDetailResponse } from '../types/telemetry';
import { pathLengthKm } from '../lib/geo';
import { BatteryVanSchematic } from './BatteryVanSchematic';
import { BatteryIntelligenceCharts } from './BatteryIntelligenceCharts';

type InspectorTab = 'dispatch' | 'route' | 'battery';

interface VehicleInspectorProps {
  assetId: string | null;
  detail: VehicleDetailResponse | null;
  telemetry: EVTelemetry | null;
  onClose: () => void;
  onApproveReroute: (assetId: string, hubId: string) => Promise<void>;
  onPreviewHub?: (hubId: string) => void;
  onRescanJourney?: () => Promise<void> | void;
  isRerouting: boolean;
}

export const VehicleInspector: React.FC<VehicleInspectorProps> = ({
  assetId,
  detail,
  telemetry,
  onClose,
  onApproveReroute,
  onPreviewHub,
  onRescanJourney,
  isRerouting,
}) => {
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);
  const [rerouteSuccess, setRerouteSuccess] = useState<boolean>(false);
  const [showAllHubs, setShowAllHubs] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<InspectorTab>('dispatch');
  const [scanning, setScanning] = useState<boolean>(false);
  const [planEpoch, setPlanEpoch] = useState<number>(0);

  const handleRescan = async () => {
    if (scanning) return;
    setScanning(true);
    const t0 = Date.now();
    try {
      await onRescanJourney?.();
    } finally {
      // Keep the scan moment visible long enough to read (min 600 ms).
      const elapsed = Date.now() - t0;
      if (elapsed < 600) await new Promise((r) => setTimeout(r, 600 - elapsed));
      setScanning(false);
      setPlanEpoch((n) => n + 1);
    }
  };

  if (!assetId || (!detail && !telemetry)) {
    return null;
  }

  const live = telemetry || detail?.telemetry;
  const hubs = detail?.scored_hubs || [];
  const topHub = hubs.length > 0 ? hubs[0] : null;
  const activeHubId = selectedHubId || (topHub ? topHub.hub_id : null);

  const soc = live?.battery?.state_of_charge_pct ?? 0;
  const soh = live?.battery?.state_of_health_pct ?? 100;
  const tempAvg = live?.battery?.battery_temp_avg_c ?? 30;
  const tempMax = live?.battery?.battery_temp_max_c ?? 30;
  const coolantDelta = live?.coolant_delta_c ?? 0;
  const powerKw = live?.power_kw ?? 0;
  const voltage = live?.battery?.battery_voltage ?? 350;
  const currentAmp = live?.battery?.battery_current_amp ?? 0;
  const whPerKm = live?.wh_per_km_rolling ?? 145;
  const tempTrend = live?.temp_trend_c_per_min ?? 0;
  const thermalWatchEta = live?.thermal_watch_eta_min ?? null;
  const chargeTarget = live?.charging?.target_soc_pct ?? null;
  const thermalGated = live?.charging?.thermal_gated ?? false;
  const usableKwh = live?.usable_energy_kwh ?? 0;
  const effectiveRange = live?.effective_range_km ?? 0;
  const remainingRoute = live?.location?.remaining_route_km ?? 0;
  const shortfallKm = Math.max(0, remainingRoute - effectiveRange);
  const isCharging = live?.charging?.is_charging || live?.fleet_state === 'CHARGING';
  const isReroutingState = live?.fleet_state === 'REROUTING';
  const hasAlert = live?.fleet_state?.startsWith('CRITICAL') || live?.fleet_state === 'WATCH';

  const rangeCoveragePct =
    remainingRoute > 0 ? Math.min(100, Math.round((effectiveRange / remainingRoute) * 100)) : 100;

  // Journey projection: drive leg(s), charge stop (only when a charging branch
  // exists), then the delivery-dock leg.
  const journeyDriveMin = (km: number) => Math.max(1, Math.round((km / 36) * 60));
  const journeyLegLabel = (km: number) => `${km.toFixed(1)} km · ${journeyDriveMin(km)} min`;
  const detourKm = pathLengthKm(detail?.polylines?.detour?.coordinates);
  const contKm = pathLengthKm(detail?.polylines?.continuation?.coordinates);
  const tripHubId = live?.charging?.trip_hub_id ?? null;
  const isResumedWithHub = !isReroutingState && !isCharging && !!tripHubId;
  const effectiveHubId =
    (isReroutingState || isCharging ? detail?.target_hub_id || tripHubId : tripHubId) ||
    activeHubId;
  const journeyHub = effectiveHubId ? hubs.find((h) => h.hub_id === effectiveHubId) : topHub;
  const hasChargeBranch = (detourKm > 0 || isReroutingState || isCharging) && !!journeyHub;
  const queueMin = journeyHub?.queue_wait_min ?? 0;

  const handleRerouteClick = async () => {
    if (!assetId || !activeHubId) return;
    try {
      await onApproveReroute(assetId, activeHubId);
      setRerouteSuccess(true);
      setTimeout(() => setRerouteSuccess(false), 4000);
    } catch {
      // handled by parent
    }
  };

  const status = (() => {
    if (live?.fleet_state === 'CRITICAL_THERMAL') {
      return {
        dotClass: 'bg-bad',
        text: `Battery overheating at ${tempMax.toFixed(1)}°C. Send to a charger for active cooling.`,
      };
    }
    if (hasAlert) {
      return {
        dotClass: 'bg-bad',
        text: `Low battery: ${effectiveRange.toFixed(0)} km of range for ${remainingRoute.toFixed(0)} km remaining (${shortfallKm.toFixed(0)} km short).`,
      };
    }
    if (isCharging) {
      return {
        dotClass: 'bg-ok',
        text: 'Charging at hub. Resumes the route automatically once its charge target is reached.',
      };
    }
    if (isReroutingState) {
      return {
        dotClass: 'bg-warn',
        text: 'Driving to the selected charging hub.',
      };
    }
    return {
      dotClass: 'bg-ok',
      text: `On track: ${effectiveRange.toFixed(0)} km of range covers the remaining ${remainingRoute.toFixed(0)} km.`,
    };
  })();

  return (
    <aside className="w-full sm:w-[340px] bg-surface border-l border-line flex flex-col h-full shrink-0 select-none overflow-hidden z-20">
      {/* Header */}
      <div className="h-14 px-4 border-b border-line flex items-center justify-between shrink-0">
        <div className="min-w-0">
          <div className="font-mono font-bold text-[14px] tracking-tight text-ink">{assetId}</div>
          <div className="text-[11px] text-ink-3 truncate">
            {detail?.corridor_name || 'Bengaluru corridor'}
          </div>
        </div>
        <button
          onClick={onClose}
          title="Close inspector"
          className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-2 text-ink-3 hover:text-ink flex items-center justify-center shrink-0 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Status line */}
      <div className="px-4 py-2.5 border-b border-line flex items-start space-x-2 shrink-0">
        <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${status.dotClass}`} />
        <p className="text-[12px] leading-snug text-ink-2">{status.text}</p>
      </div>

      {/* Tab bar */}
      <div className="grid grid-cols-3 border-b border-line shrink-0" role="tablist">
        {(
          [
            ['dispatch', 'Dispatch'],
            ['route', 'Route'],
            ['battery', 'Battery'],
          ] as const
        ).map(([tabKey, label]) => {
          const active = activeTab === tabKey;
          return (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tabKey)}
              className={`h-10 text-[11px] font-semibold uppercase tracking-[0.12em] border-b-2 -mb-px transition-colors ${active
                ? 'text-ink border-ink'
                : 'text-ink-3 border-transparent hover:text-ink'
                }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === 'dispatch' && (
          <>
            {/* Range summary */}
            <div className="px-4 py-3 border-b border-line">
              <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3 mb-3">
                Range vs. trip
              </div>
              <div className="grid grid-cols-3">
                <div>
                  <div className="text-[10px] text-ink-3">Battery</div>
                  <div className="font-mono font-semibold text-[18px] tabular-nums text-ink leading-tight">
                    {soc.toFixed(0)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-ink-3">Est. range</div>
                  <div className="font-mono font-semibold text-[18px] tabular-nums text-accent leading-tight">
                    {effectiveRange.toFixed(0)} km
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-ink-3">Trip left</div>
                  <div className="font-mono font-semibold text-[18px] tabular-nums text-ink leading-tight">
                    {remainingRoute.toFixed(0)} km
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between mt-3 mb-1.5 text-[10px] text-ink-3">
                <span>Trip coverage</span>
                <span className="font-mono font-semibold tabular-nums text-ink">{rangeCoveragePct}%</span>
              </div>
              <div className="h-1 w-full bg-surface-2 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${rangeCoveragePct < 85 ? 'bg-bad' : rangeCoveragePct < 100 ? 'bg-warn' : 'bg-ok'
                    }`}
                  style={{ width: `${rangeCoveragePct}%` }}
                />
              </div>
            </div>

            {/* Recommended charger */}
            <div className="px-4 py-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                  Recommended charger
                </span>
                {hubs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowAllHubs((prev) => !prev)}
                    className="text-[10px] font-medium text-accent hover:underline"
                  >
                    {showAllHubs ? 'Show best only' : `Compare all (${hubs.length})`}
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {(showAllHubs ? hubs : hubs.slice(0, 1)).map((hub, idx) => {
                  const isSelected = activeHubId === hub.hub_id;
                  return (
                    <div
                      key={hub.hub_id}
                      onClick={() => {
                        setSelectedHubId(hub.hub_id);
                        onPreviewHub?.(hub.hub_id);
                      }}
                      className={`px-3 py-2 rounded border cursor-pointer transition-colors ${isSelected
                        ? 'border-accent bg-accent-soft'
                        : 'border-line bg-surface hover:border-line-strong'
                        }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2 min-w-0">
                          {showAllHubs && (
                            <span className="font-mono text-[10px] text-ink-3 w-3">{idx + 1}</span>
                          )}
                          <span className="text-[12px] font-semibold text-ink truncate">{hub.name}</span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-ink-2 shrink-0 ml-2">
                          {hub.distance_km?.toFixed(1)} km
                        </span>
                      </div>
                      <div className="flex items-center justify-between mt-1 font-mono text-[10px] tabular-nums text-ink-3">
                        <span>Arrive {hub.arr_soc_pct?.toFixed(0) ?? '—'}%</span>
                        <span>Charge {hub.est_charge_min ?? '—'} min</span>
                        <span>{hub.available_ports} free</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Primary action */}
              <button
                onClick={handleRerouteClick}
                disabled={isRerouting || isCharging || !activeHubId}
                className={`w-full h-9 rounded text-[12px] font-semibold flex items-center justify-center space-x-2 transition-colors disabled:opacity-50 ${isCharging
                  ? 'bg-surface-2 text-ink-3 cursor-not-allowed'
                  : hasAlert || isReroutingState
                    ? 'bg-warn text-white hover:opacity-90'
                    : 'bg-ink text-canvas hover:opacity-90'
                  }`}
              >
                {isRerouting ? (
                  <span>Sending…</span>
                ) : rerouteSuccess ? (
                  <>
                    <CheckCircle className="w-4 h-4" />
                    <span>Route sent to van</span>
                  </>
                ) : (
                  <span>Send to selected charger</span>
                )}
              </button>
            </div>
          </>
        )}

        {activeTab === 'route' && (
          <div className="px-4 py-3">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3 flex items-center gap-2">
                Route &amp; stops
                {detail?.journey && (
                  <span className="normal-case font-mono text-[9px] px-1.5 py-0.5 rounded border border-line bg-surface-2 text-ink-2 tracking-normal">
                    Dijkstra
                  </span>
                )}
              </span>
              <button
                onClick={handleRescan}
                disabled={scanning}
                className="flex items-center gap-1 h-7 px-2 rounded border border-line bg-surface-2 text-[10px] font-medium text-ink-2 hover:text-ink hover:border-ink-3 disabled:opacity-60"
                title="Recompute the optimal journey — Dijkstra over routes and charging stops"
              >
                <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                {scanning ? 'Scanning' : 'Rescan'}
              </button>
            </div>
            <div>
              {scanning || (!detail && !telemetry) ? (
                /* Visible scan moment: the planner searching routes + hubs */
                <div className="space-y-2.5" aria-live="polite">
                  <div className="flex items-center gap-2 text-[10px] font-semibold text-ink-2 uppercase tracking-[0.08em]">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    Scanning routes &amp; charging hubs
                  </div>
                  <div className="vg-scan-bar h-3 w-3/4" />
                  <div className="vg-scan-bar h-3 w-2/3" />
                  <div className="vg-scan-bar h-3 w-1/2" />
                </div>
              ) : detail?.journey && !isReroutingState && !isCharging && !isResumedWithHub ? (
                (() => {
                  const journey = detail.journey;
                  const socNow = telemetry?.battery?.state_of_charge_pct ?? 0;
                  const legLabel = (leg: JourneyLeg) =>
                    leg.kind === 'charge'
                      ? `Charge · ${leg.charge_min ?? '—'} min${(leg.queue_min ?? 0) > 0 ? ` +${leg.queue_min} queue` : ''}`
                      : `${leg.distance_km.toFixed(1)} km · ${Math.round(leg.drive_min ?? 0)} min`;
                  return (
                    <div key={planEpoch}>
                      {/* Plan summary — plain data lines, no ornament */}
                      <div className="mb-3 space-y-0.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[11px] font-semibold text-ink truncate">
                            {journey.charge_stops === 0
                              ? 'Direct'
                              : journey.via_label.replace(/^\s*via\s+/i, 'via ')}
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-ink-2 shrink-0">
                            {Math.round(journey.total_min)} min · {journey.total_km.toFixed(1)} km
                          </span>
                        </div>
                        <div className="font-mono text-[9.5px] text-ink-3">
                          {(journey.states_explored ?? 0).toLocaleString()} of{' '}
                          {(journey.state_space ?? 0).toLocaleString()} states explored
                          {journey.charge_stops > 0 && journey.direct.shortfall_km > 0
                            ? ` · direct ${journey.direct.shortfall_km.toFixed(1)} km short`
                            : ''}
                        </div>
                      </div>

                      {/* Stage: current position */}
                      <div className="flex items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-ink bg-surface shrink-0" />
                        <span className="text-[12px] font-semibold text-ink">Now</span>
                        <span className="font-mono text-[10px] text-ink-3 ml-auto">SoC {socNow.toFixed(0)}%</span>
                      </div>

                      {journey.legs.map((leg, i) => (
                        <div
                          key={i}
                          className="vg-leg-in"
                          style={{ animationDelay: `${80 + i * 70}ms` }}
                        >
                          {/* Leg label along the connector */}
                          <div className="flex items-center gap-2.5 h-6">
                            <span className="w-2.5 flex justify-center self-stretch shrink-0">
                              <span className={`w-px h-full ${leg.kind === 'charge' ? 'bg-accent-soft' : 'bg-line'}`} />
                            </span>
                            <span className="font-mono text-[10px] text-ink-3">{legLabel(leg)}</span>
                            <span className="font-mono text-[10px] text-ink-3 ml-auto tabular-nums">
                              {leg.soc_start_pct.toFixed(0)}% → {leg.soc_end_pct.toFixed(0)}%
                            </span>
                          </div>

                          {/* Stage: the leg's destination */}
                          {leg.kind === 'charge' ? (
                            <div className="flex items-center gap-2.5">
                              <span className="w-2.5 h-2.5 rounded-full border-2 border-accent bg-accent shrink-0" />
                              <div className="min-w-0">
                                <div className="text-[12px] font-semibold text-ink truncate">{leg.to_name}</div>
                                <div className="text-[10px] text-ok">Charging stop {i > 0 ? '' : '· branch to charger'}</div>
                              </div>
                            </div>
                          ) : leg.to_name === 'Delivery dock' ? (
                            <div className="flex items-center gap-2.5">
                              <span className="w-2.5 h-2.5 rounded-full border-2 border-ink bg-ink shrink-0" />
                              <div className="min-w-0">
                                <div className="text-[12px] font-semibold text-ink truncate">Delivery dock</div>
                                <div className="text-[10px] text-ink-3 truncate">
                                  {detail?.corridor_name || 'Bengaluru corridor'}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2.5">
                              <span className="w-2.5 h-2.5 rounded-full border-2 border-ink-2 bg-surface shrink-0" />
                              <div className="min-w-0">
                                <div className="text-[12px] font-semibold text-ink truncate">{leg.to_name}</div>
                                <div className="text-[10px] text-ink-3">Via street route</div>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : (
                <>
                  {isResumedWithHub && journeyHub ? (
                    <>
                      {/* Completed charging stop from earlier in this trip */}
                      <div className="flex items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-ok bg-ok shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] font-semibold text-ink truncate">
                            {journeyHub.name}
                          </div>
                          <div className="text-[10px] text-ok">Charged · stop complete</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 h-5">
                        <span className="w-2.5 flex justify-center self-stretch shrink-0">
                          <span className="w-px h-full bg-line" />
                        </span>
                        <span className="font-mono text-[10px] text-ink-3">Resumed delivery leg</span>
                      </div>
                    </>
                  ) : null}

                  {/* Stage: current position */}
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-ink bg-surface shrink-0" />
                    <span className="text-[12px] font-semibold text-ink">Now</span>
                    <span className="font-mono text-[10px] text-ink-3 ml-auto tabular-nums">
                      SoC {soc.toFixed(0)}%
                    </span>
                  </div>

                  {/* Leg: drive to the charge stop (or straight to the dock) */}
                  {(() => {
                    const detourLegKm = hasChargeBranch
                      ? detourKm > 0
                        ? detourKm
                        : journeyHub?.distance_km ?? 0
                      : remainingRoute;
                    const legDrainPct = (km: number) =>
                      usableKwh > 0 ? ((km * whPerKm) / 1000 / usableKwh) * 100 : 0;
                    const arrHubSoc =
                      journeyHub?.arr_soc_pct ?? Math.max(0, soc - legDrainPct(detourLegKm));
                    const targetChargeSoc = chargeTarget ?? 80;
                    const arrDockSoc = Math.max(
                      0,
                      (hasChargeBranch ? targetChargeSoc : soc) -
                      legDrainPct(hasChargeBranch ? contKm : remainingRoute),
                    );
                    return (
                      <>
                        <div className="flex items-center gap-2.5 h-6">
                          <span className="w-2.5 flex justify-center self-stretch shrink-0">
                            <span className="w-px h-full bg-line" />
                          </span>
                          <span className="font-mono text-[10px] text-ink-3">
                            Drive {journeyLegLabel(detourLegKm)}
                          </span>
                          <span className="font-mono text-[10px] text-ink-3 ml-auto tabular-nums">
                            {soc.toFixed(0)}% → {(hasChargeBranch ? arrHubSoc : arrDockSoc).toFixed(0)}%
                          </span>
                        </div>

                        {hasChargeBranch && journeyHub ? (
                          <>
                            {/* Stage: charging stop */}
                            <div className="flex items-center gap-2.5">
                              <span className="w-2.5 h-2.5 rounded-full border-2 border-accent bg-accent shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="text-[12px] font-semibold text-ink truncate">
                                  {journeyHub.name}
                                </div>
                                <div className="text-[10px] text-ok">
                                  Charge to {targetChargeSoc.toFixed(0)}% · {journeyHub.est_charge_min ?? '—'} min
                                  {queueMin > 0 ? ` · queue ${queueMin} min` : ''}
                                </div>
                              </div>
                              <span className="font-mono text-[10px] text-ink-3 tabular-nums shrink-0">
                                {arrHubSoc.toFixed(0)}% → {targetChargeSoc.toFixed(0)}%
                              </span>
                            </div>

                            {/* Leg: charge stop to delivery dock */}
                            <div className="flex items-center gap-2.5 h-6">
                              <span className="w-2.5 flex justify-center self-stretch shrink-0">
                                <span className="w-px h-full bg-line" />
                              </span>
                              <span className="font-mono text-[10px] text-ink-3">
                                Drive {journeyLegLabel(contKm)}
                              </span>
                              <span className="font-mono text-[10px] text-ink-3 ml-auto tabular-nums">
                                {targetChargeSoc.toFixed(0)}% → {arrDockSoc.toFixed(0)}%
                              </span>
                            </div>
                          </>
                        ) : null}
                      </>
                    );
                  })()}

                  {/* Stage: delivery */}
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-ink bg-ink shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-ink truncate">Delivery dock</div>
                      <div className="text-[10px] text-ink-3 truncate">
                        {detail?.corridor_name || 'Bengaluru corridor'}
                      </div>
                    </div>
                  </div>
                </>
              )}
              {!hasChargeBranch && !isResumedWithHub && topHub && (
                <div className="mt-3 pt-2.5 border-t border-line flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-[0.08em] text-ink-3">
                      Nearest charging hub
                    </div>
                    <div className="text-[11px] font-medium text-ink truncate">{topHub.name}</div>
                  </div>
                  <div className="text-right font-mono text-[10px] tabular-nums text-ink-2 shrink-0">
                    <div>{topHub.distance_km?.toFixed(1)} km</div>
                    <div className="text-ink-3">Arrive {topHub.arr_soc_pct?.toFixed(0) ?? '—'}%</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'battery' && (
          <div className="px-4 py-3 space-y-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              Battery health &amp; pack state
            </div>

            <BatteryVanSchematic
              fleetState={live?.fleet_state}
              socPct={soc}
              sohPct={soh}
              tempMaxC={tempMax}
              isCharging={Boolean(isCharging)}
              thermalGated={Boolean(thermalGated)}
              powerKw={powerKw}
              targetSocPct={chargeTarget}
              thermalWatchEtaMin={thermalWatchEta}
            />

            <div className="grid grid-cols-3 border border-line rounded divide-x divide-line bg-surface">
              <div className="p-2.5">
                <div className="text-[10px] text-ink-3">SoC</div>
                <div className="font-mono font-semibold text-[15px] tabular-nums text-ink">
                  {soc.toFixed(0)}%
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[10px] text-ink-3">SoH</div>
                <div className="font-mono font-semibold text-[15px] tabular-nums text-ink">
                  {soh.toFixed(1)}%
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[10px] text-ink-3">Max temp</div>
                <div
                  className={`font-mono font-semibold text-[15px] tabular-nums ${tempMax > 45 ? 'text-bad' : tempMax > 40 ? 'text-warn' : 'text-ink'
                    }`}
                >
                  {tempMax.toFixed(1)}°C
                </div>
              </div>
            </div>

            <BatteryIntelligenceCharts
              assetId={assetId}
              socPct={soc}
              sohPct={soh}
              tempAvgC={tempAvg}
              tempMaxC={tempMax}
              powerKw={powerKw}
              voltage={voltage}
              currentAmp={currentAmp}
              whPerKm={whPerKm}
              isCharging={Boolean(isCharging)}
            />

            <dl className="divide-y divide-line border-t border-line">
              {[
                ['Pack temp (avg / max)', `${tempAvg.toFixed(1)}° / ${tempMax.toFixed(1)}°C`],
                ['Coolant delta', `+${coolantDelta.toFixed(1)}°C`],
                ['Pack health (SoH)', `${soh.toFixed(1)}%`],
                ['Efficiency', `${whPerKm.toFixed(0)} Wh/km`],
                ['Voltage / current', `${voltage.toFixed(0)} V / ${currentAmp.toFixed(1)} A`],
                ['Usable energy', `${usableKwh.toFixed(1)} kWh`],
                ['Power draw', `${powerKw.toFixed(1)} kW`],
                ['Temp trend', `${tempTrend >= 0 ? '+' : ''}${tempTrend.toFixed(2)}°C/min`],
                ['Thermal forecast', thermalWatchEta != null ? `THERMAL_WATCH in ~${thermalWatchEta.toFixed(0)} min` : 'no warming trend'],
                ['Charge target', chargeTarget != null ? `${chargeTarget.toFixed(0)}%` : '—'],
                ['Thermal gate', thermalGated ? 'pre-conditioning' : 'armed'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between py-2">
                  <dt className="text-[11px] text-ink-3">{label}</dt>
                  <dd className="font-mono text-[11px] tabular-nums text-ink font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
    </aside>
  );
};
