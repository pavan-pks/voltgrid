import React, { useState } from 'react';
import {
  X,
  Zap,
  Navigation,
  CheckCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  BatteryCharging,
} from 'lucide-react';
import { EVTelemetry, VehicleDetailResponse } from '../types/telemetry';

interface VehicleInspectorProps {
  assetId: string | null;
  detail: VehicleDetailResponse | null;
  telemetry: EVTelemetry | null;
  onClose: () => void;
  onApproveReroute: (assetId: string, hubId: string) => Promise<void>;
  onPreviewHub?: (hubId: string) => void;
  isRerouting: boolean;
}

export const VehicleInspector: React.FC<VehicleInspectorProps> = ({
  assetId,
  detail,
  telemetry,
  onClose,
  onApproveReroute,
  onPreviewHub,
  isRerouting,
}) => {
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);
  const [rerouteSuccess, setRerouteSuccess] = useState<boolean>(false);
  const [showTechDetails, setShowTechDetails] = useState<boolean>(false);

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
  const usableKwh = live?.usable_energy_kwh ?? 0;
  const effectiveRange = live?.effective_range_km ?? 0;
  const remainingRoute = live?.location?.remaining_route_km ?? 0;
  const shortfallKm = Math.max(0, remainingRoute - effectiveRange);
  const isCharging = live?.charging?.is_charging || live?.fleet_state === 'CHARGING';
  const isReroutingState = live?.fleet_state === 'REROUTING';
  const hasAlert = live?.fleet_state?.startsWith('CRITICAL') || live?.fleet_state === 'WATCH';

  const rangeCoveragePct =
    remainingRoute > 0 ? Math.min(100, Math.round((effectiveRange / remainingRoute) * 100)) : 100;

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

  return (
    <aside className="w-full sm:w-[350px] bg-white border-l border-[#E2E8F0] flex flex-col h-full shrink-0 select-none overflow-hidden z-20">
      {/* Header */}
      <div className="h-[48px] px-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0 bg-[#F8FAFC]">
        <div className="min-w-0">
          <div className="flex items-center space-x-2">
            <span className="font-mono font-bold text-[14px] text-[#0F172A]">{assetId}</span>
            <span className="text-[11px] font-medium text-[#64748B]">EV Delivery Van</span>
          </div>
          <div className="text-[11px] text-[#475569] truncate">
            {detail?.corridor_name || 'Bengaluru Corridor'}
          </div>
        </div>
        <button
          onClick={onClose}
          title="Close inspector"
          className="w-7 h-7 rounded-[6px] border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] flex items-center justify-center text-[#64748B] shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-[12px]">
        {/* Plain-English Status Card */}
        {hasAlert ? (
          <div className="p-3 rounded-[6px] border border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B] space-y-1">
            <div className="flex items-center space-x-1.5 font-bold text-[12px]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {live?.fleet_state === 'CRITICAL_THERMAL'
                  ? 'Battery Overheating'
                  : 'Low Battery for This Trip'}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-[#7F1D1D]">
              {live?.fleet_state === 'CRITICAL_THERMAL'
                ? `Battery reached ${tempMax.toFixed(1)}°C. Send van to the recommended charger below for active cooling.`
                : `Van has ${effectiveRange.toFixed(0)} km of range left, but ${remainingRoute.toFixed(0)} km remain (${shortfallKm.toFixed(0)} km short).`}
            </p>
          </div>
        ) : isCharging ? (
          <div className="p-3 rounded-[6px] border border-[#86EFAC] bg-[#F0FDF4] text-[#166534] space-y-1">
            <div className="flex items-center space-x-1.5 font-bold text-[12px]">
              <BatteryCharging className="w-4 h-4 shrink-0" />
              <span>Fast Charging at Hub</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              Charging up to 80% battery. Van will automatically resume its delivery route once charged.
            </p>
          </div>
        ) : isReroutingState ? (
          <div className="p-3 rounded-[6px] border border-[#FCD34D] bg-[#FFFBEB] text-[#92400E] space-y-1">
            <div className="flex items-center space-x-1.5 font-bold text-[12px]">
              <Navigation className="w-4 h-4 shrink-0" />
              <span>Driving to Charging Hub</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              Following the orange route to the selected fast-charging station.
            </p>
          </div>
        ) : (
          <div className="p-3 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] space-y-1">
            <div className="font-semibold text-[12px] text-[#16A34A]">On Track — Battery Healthy</div>
            <p className="text-[11px] text-[#475569]">
              Enough charge ({effectiveRange.toFixed(0)} km) to complete the remaining {remainingRoute.toFixed(0)} km trip.
            </p>
          </div>
        )}

        {/* Easy Visual: Battery vs Trip Distance */}
        <div className="p-3 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] space-y-2.5">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <div className="text-[10px] text-[#64748B]">Battery</div>
              <div className="font-mono font-bold text-[15px] tabular-nums text-[#0F172A]">
                {soc.toFixed(0)}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B]">Est. Range</div>
              <div className="font-mono font-bold text-[15px] tabular-nums text-[#2563EB]">
                {effectiveRange.toFixed(0)} km
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B]">Trip Left</div>
              <div className="font-mono font-bold text-[15px] tabular-nums text-[#0F172A]">
                {remainingRoute.toFixed(0)} km
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[10px] text-[#64748B]">
              <span>Trip Coverage</span>
              <span className="font-mono font-semibold text-[#0F172A]">{rangeCoveragePct}%</span>
            </div>
            <div className="h-2 w-full bg-[#E2E8F0] rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  rangeCoveragePct < 85 ? 'bg-[#DC2626]' : rangeCoveragePct < 100 ? 'bg-[#D97706]' : 'bg-[#16A34A]'
                }`}
                style={{ width: `${rangeCoveragePct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Recommended Charging Stops */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#0F172A]">
              Recommended Charging Stops
            </span>
            <span className="text-[10px] text-[#2563EB] font-medium">AI Planned</span>
          </div>

          <div className="space-y-2 max-h-[230px] overflow-y-auto pr-0.5">
            {hubs.map((hub, idx) => {
              const isSelected = activeHubId === hub.hub_id;
              return (
                <div
                  key={hub.hub_id}
                  onClick={() => {
                    setSelectedHubId(hub.hub_id);
                    onPreviewHub?.(hub.hub_id);
                  }}
                  className={`p-2.5 rounded-[6px] border cursor-pointer transition-colors ${
                    isSelected
                      ? 'border-[#0F172A] bg-[#F8FAFC] ring-1 ring-[#0F172A]'
                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-bold text-[#0F172A]">
                    <div className="flex items-center space-x-1.5 truncate max-w-[210px]">
                      {idx === 0 && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#DCFCE7] text-[#166534] font-semibold">
                          BEST
                        </span>
                      )}
                      <span className="truncate">{hub.name}</span>
                    </div>
                    <span className="font-mono text-[#475569]">{hub.distance_km?.toFixed(1)} km</span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#475569] mt-1.5">
                    <span>
                      Arrives: <strong className="font-mono text-[#0F172A]">{hub.arr_soc_pct?.toFixed(0) ?? '—'}%</strong>
                    </span>
                    <span>
                      Charge: <strong className="font-mono text-[#0F172A]">{hub.est_charge_min ?? '—'} min</strong>
                    </span>
                    <span className="text-[#16A34A] font-medium">{hub.available_ports} free</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Clear Action Button */}
          <button
            onClick={handleRerouteClick}
            disabled={isRerouting || isCharging || !activeHubId}
            className={`w-full h-10 rounded-[6px] text-[12px] font-bold flex items-center justify-center space-x-2 transition-colors ${
              isCharging
                ? 'bg-[#E2E8F0] text-[#94A3B8] cursor-not-allowed'
                : hasAlert || isReroutingState
                ? 'bg-[#D97706] hover:bg-[#B45309] text-white'
                : 'bg-[#0F172A] hover:bg-[#1E293B] text-white'
            } disabled:opacity-50`}
          >
            {isRerouting ? (
              <span>Sending Route to Van...</span>
            ) : rerouteSuccess ? (
              <>
                <CheckCircle className="w-4 h-4" />
                <span>Van Rerouted to Charger</span>
              </>
            ) : (
              <>
                <Zap className="w-4 h-4" />
                <span>Send Van to Selected Charger</span>
              </>
            )}
          </button>
        </div>

        {/* Collapsible Technical & AI Math Details */}
        <div className="border-t border-[#E2E8F0] pt-2">
          <button
            onClick={() => setShowTechDetails(!showTechDetails)}
            className="w-full flex items-center justify-between py-1.5 text-[11px] font-semibold text-[#64748B] hover:text-[#0F172A]"
          >
            <span>Technical BMS & AI Optimizer Math</span>
            {showTechDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showTechDetails && (
            <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
              <div className="p-2 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[10px] text-[#64748B]">Battery Temp</div>
                <div className="font-mono font-semibold text-[#0F172A]">
                  {tempAvg.toFixed(1)}° / {tempMax.toFixed(1)}°C
                </div>
              </div>
              <div className="p-2 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[10px] text-[#64748B]">Coolant Delta</div>
                <div className="font-mono font-semibold text-[#0F172A]">+{coolantDelta.toFixed(1)}°C</div>
              </div>
              <div className="p-2 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[10px] text-[#64748B]">Pack Health (SoH)</div>
                <div className="font-mono font-semibold text-[#0F172A]">{soh.toFixed(1)}%</div>
              </div>
              <div className="p-2 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[10px] text-[#64748B]">Efficiency</div>
                <div className="font-mono font-semibold text-[#0F172A]">{whPerKm.toFixed(0)} Wh/km</div>
              </div>
              <div className="p-2 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[10px] text-[#64748B]">Voltage / Current</div>
                <div className="font-mono font-semibold text-[#0F172A]">
                  {voltage.toFixed(0)}V / {currentAmp.toFixed(1)}A
                </div>
              </div>
              <div className="p-2 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[10px] text-[#64748B]">Usable Energy</div>
                <div className="font-mono font-semibold text-[#0F172A]">
                  {usableKwh.toFixed(1)} kWh ({powerKw.toFixed(1)} kW)
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
