import React from 'react';
import { EVTelemetry, FleetState } from '../types/telemetry';

interface FleetRosterProps {
  fleet: Record<string, EVTelemetry>;
  selectedAssetId: string | null;
  onSelectVehicle: (assetId: string) => void;
}

const VEHICLE_ORDER = ['EV_041', 'EV_042', 'EV_043', 'EV_044', 'EV_045'];

/** Plain status label + semantic dot color class (no pill badges). */
const statusOf = (state?: FleetState): { label: string; dotClass: string; textClass: string } => {
  switch (state) {
    case 'CRITICAL_RANGE':
      return { label: 'Needs charge', dotClass: 'bg-bad', textClass: 'text-bad' };
    case 'CRITICAL_THERMAL':
      return { label: 'Overheating', dotClass: 'bg-bad', textClass: 'text-bad' };
    case 'WATCH':
      return { label: 'Low battery', dotClass: 'bg-warn', textClass: 'text-warn' };
    case 'REROUTING':
      return { label: 'To charger', dotClass: 'bg-warn', textClass: 'text-warn' };
    case 'CHARGING':
      return { label: 'Charging', dotClass: 'bg-ok', textClass: 'text-ok' };
    case 'HEALTHY':
    default:
      return { label: 'On route', dotClass: 'bg-ok', textClass: 'text-ink-2' };
  }
};

export const FleetRoster: React.FC<FleetRosterProps> = ({
  fleet,
  selectedAssetId,
  onSelectVehicle,
}) => {
  return (
    <aside className="w-[268px] max-w-[85vw] bg-surface border-r border-line flex flex-col h-full shrink-0 select-none z-20">
      {/* Panel header */}
      <div className="h-11 px-4 border-b border-line flex items-center justify-between shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-2">
          Fleet
        </span>
        <span className="font-mono text-[11px] tabular-nums text-ink-3">EV_041 – EV_045</span>
      </div>

      {/* Vehicle rows */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {VEHICLE_ORDER.map((assetId) => {
          const telemetry = fleet[assetId];
          const isSelected = selectedAssetId === assetId;
          const status = statusOf(telemetry?.fleet_state);

          const soc = telemetry?.battery?.state_of_charge_pct ?? 0;
          const temp = telemetry?.battery?.battery_temp_avg_c ?? 0;
          const remainingKm = telemetry?.location?.remaining_route_km ?? 0;
          const effectiveRangeKm = telemetry?.effective_range_km ?? 0;

          return (
            <button
              key={assetId}
              type="button"
              onClick={() => onSelectVehicle(assetId)}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all ${
                isSelected
                  ? 'border-accent bg-accent-soft shadow-card'
                  : 'border-line bg-surface hover:shadow-card hover:-translate-y-px hover:border-line-strong'
              }`}
            >
              {/* Row 1: asset id + status */}
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-[13px] tracking-tight text-ink">
                  {assetId}
                </span>
                <span className={`flex items-center space-x-1.5 text-[11px] font-medium ${status.textClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${status.dotClass}`} />
                  <span>{status.label}</span>
                </span>
              </div>

              {/* Row 2: SoC bar + value */}
              <div className="flex items-center space-x-2.5 mt-2">
                <div className="flex-1 h-[5px] bg-surface-2 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      soc < 25 ? 'bg-bad' : soc < 40 ? 'bg-warn' : 'bg-ok'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, soc))}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] tabular-nums text-ink font-medium w-[42px] text-right">
                  {soc.toFixed(0)}%
                </span>
              </div>

              {/* Row 3: key numbers */}
              <div className="grid grid-cols-3 gap-2 mt-2">
                <div>
                  <div className="text-[9px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                    Temp
                  </div>
                  <div
                    className={`font-mono text-[11px] tabular-nums ${
                      temp >= 42 ? 'text-bad font-semibold' : 'text-ink'
                    }`}
                  >
                    {temp.toFixed(1)}°C
                  </div>
                </div>
                <div>
                  <div className="text-[9px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                    Range
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-ink">
                    {effectiveRangeKm.toFixed(0)} km
                  </div>
                </div>
                <div>
                  <div className="text-[9px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                    Trip left
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-ink">
                    {remainingKm.toFixed(1)} km
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
