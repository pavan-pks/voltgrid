import React from 'react';
import { Battery, BatteryCharging, AlertCircle, Compass, Zap } from 'lucide-react';
import { EVTelemetry, FleetState } from '../types/telemetry';

interface FleetRosterProps {
  fleet: Record<string, EVTelemetry>;
  selectedAssetId: string | null;
  onSelectVehicle: (assetId: string) => void;
}

const VEHICLE_ORDER = ['EV_041', 'EV_042', 'EV_043', 'EV_044', 'EV_045'];

const getStatusBadge = (state?: FleetState) => {
  switch (state) {
    case 'CRITICAL_RANGE':
      return {
        label: 'Needs Charge',
        badgeClass: 'bg-[#FEE2E2] text-[#991B1B] border-[#FCA5A5] animate-critical-pulse',
      };
    case 'CRITICAL_THERMAL':
      return {
        label: 'Overheating',
        badgeClass: 'bg-[#FEE2E2] text-[#991B1B] border-[#FCA5A5] animate-critical-pulse',
      };
    case 'WATCH':
      return {
        label: 'Low Battery',
        badgeClass: 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]',
      };
    case 'REROUTING':
      return {
        label: 'Going to Charger',
        badgeClass: 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]',
      };
    case 'CHARGING':
      return {
        label: 'Charging',
        badgeClass: 'bg-[#DCFCE7] text-[#166534] border-[#86EFAC]',
      };
    case 'HEALTHY':
    default:
      return {
        label: 'On Route',
        badgeClass: 'bg-[#F1F5F9] text-[#16A34A] border-[#E2E8F0]',
      };
  }
};

export const FleetRoster: React.FC<FleetRosterProps> = ({
  fleet,
  selectedAssetId,
  onSelectVehicle,
}) => {
  return (
    <aside className="w-[280px] bg-white border-r border-[#E2E8F0] flex flex-col h-full shrink-0 select-none z-20">
      {/* Panel Header */}
      <div className="h-[44px] px-3.5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0 bg-[#F8FAFC]">
        <div className="flex items-center space-x-2">
          <span className="text-[12px] font-semibold tracking-[-0.01em] text-[#0F172A] uppercase">
            Fleet Roster
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded-[4px] bg-[#E2E8F0] font-mono font-medium text-[#475569]">
            {Object.keys(fleet).length}
          </span>
        </div>
        <span className="text-[11px] text-[#64748B]">Tata Nexon EV</span>
      </div>

      {/* Roster Vehicle Cards */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {VEHICLE_ORDER.map((assetId) => {
          const telemetry = fleet[assetId];
          const isSelected = selectedAssetId === assetId;
          const status = getStatusBadge(telemetry?.fleet_state);

          const soc = telemetry?.battery?.state_of_charge_pct ?? 0;
          const temp = telemetry?.battery?.battery_temp_avg_c ?? 30;
          const remainingKm = telemetry?.location?.remaining_route_km ?? 0;
          const effectiveRangeKm = telemetry?.effective_range_km ?? 0;
          const isCharging = telemetry?.charging?.is_charging || telemetry?.fleet_state === 'CHARGING';

          return (
            <div
              key={assetId}
              onClick={() => onSelectVehicle(assetId)}
              className={`p-2.5 rounded-[6px] border cursor-pointer transition-all ${
                isSelected
                  ? 'border-[#0F172A] bg-[#FFFFFF] ring-1 ring-[#0F172A]'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white hover:border-[#CBD5E1]'
              }`}
            >
              {/* Asset ID & Status Badge */}
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center space-x-1.5">
                  <span className="font-mono font-bold text-[13px] tracking-tight text-[#0F172A]">
                    {assetId}
                  </span>
                  {isCharging && <Zap className="w-3.5 h-3.5 text-[#16A34A] fill-[#16A34A]" />}
                </div>
                <span
                  className={`text-[10px] font-medium px-2 py-0.5 rounded-[4px] border ${status.badgeClass}`}
                >
                  {status.label}
                </span>
              </div>

              {/* SoC Progress Bar */}
              <div className="space-y-1 mb-2">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#64748B] flex items-center space-x-1">
                    {isCharging ? (
                      <BatteryCharging className="w-3 h-3 text-[#16A34A]" />
                    ) : (
                      <Battery className="w-3 h-3 text-[#64748B]" />
                    )}
                    <span>SoC</span>
                  </span>
                  <span className="font-mono font-medium tabular-nums text-[#0F172A]">
                    {soc.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#E2E8F0] rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      soc < 25
                        ? 'bg-[#DC2626]'
                        : soc < 40
                        ? 'bg-[#D97706]'
                        : 'bg-[#16A34A]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, soc))}%` }}
                  />
                </div>
              </div>

              {/* Key Metric Counters */}
              <div className="grid grid-cols-3 gap-1 pt-1 border-t border-[#E2E8F0] text-[10px]">
                <div>
                  <div className="text-[#64748B]">Temp</div>
                  <div className={`font-mono font-medium tabular-nums ${temp >= 42 ? 'text-[#DC2626] font-semibold' : 'text-[#0F172A]'}`}>
                    {temp.toFixed(1)}°C
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">Est. Range</div>
                  <div className="font-mono font-medium tabular-nums text-[#0F172A]">
                    {effectiveRangeKm.toFixed(0)} km
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">Route Left</div>
                  <div className="font-mono font-medium tabular-nums text-[#0F172A]">
                    {remainingKm.toFixed(1)} km
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
