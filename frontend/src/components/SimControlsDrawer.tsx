import React from 'react';
import { X, Play, RefreshCw, AlertTriangle, ShieldCheck, Flame } from 'lucide-react';

interface SimControlsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onResetDemo: () => void;
  isResetting: boolean;
  onFocusVehicle: (assetId: string) => void;
}

const SCENARIOS = [
  {
    assetId: 'EV_042',
    title: 'EV_042 — Thermal Surge Incident',
    corridor: 'Outer Ring Road (Silk Board to Marathahalli)',
    description:
      'Chiller loop disabled with high ambient load. Pack temperature surges past 45°C triggering Condense proactive THERMAL_SURGE alert and recommending Indiranagar Hub 01 detour.',
    icon: Flame,
    color: 'text-[#DC2626]',
  },
  {
    assetId: 'EV_044',
    title: 'EV_044 — Range Deficit Incident',
    corridor: 'Jayanagar to Electronic City Hosur Road',
    description:
      'Depleted starting battery (21.5% SoC) with 55 km remaining route. High rolling Wh/km triggers RANGE_DEFICIT alert with 28 km shortfall, requiring Electronic City Hub 04 reroute.',
    icon: AlertTriangle,
    color: 'text-[#D97706]',
  },
  {
    assetId: 'EV_041',
    title: 'EV_041 — Nominal Delivery Corridor',
    corridor: 'MG Road to Whitefield ITPL',
    description: 'Steady 42 km/h transit, healthy thermal profile (~31°C), ample battery allowance.',
    icon: ShieldCheck,
    color: 'text-[#16A34A]',
  },
];

export const SimControlsDrawer: React.FC<SimControlsDrawerProps> = ({
  isOpen,
  onClose,
  onResetDemo,
  isResetting,
  onFocusVehicle,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20 backdrop-blur-none select-none">
      <div className="w-[380px] bg-white h-full border-l border-[#E2E8F0] flex flex-col shadow-none">
        {/* Drawer Header */}
        <div className="h-[48px] px-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0 bg-[#F8FAFC]">
          <span className="font-semibold text-[13px] text-[#0F172A] uppercase tracking-wider">
            Simulation Scenarios & Controls
          </span>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-[4px] border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] flex items-center justify-center text-[#64748B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-[12px]">
          {/* Global Reset Card */}
          <div className="p-3.5 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
            <div className="font-semibold text-[#0F172A] text-[13px]">Reset Demo Simulation</div>
            <p className="text-[11px] text-[#64748B] leading-relaxed">
              Resets all 5 vehicles back to their initial corridor origins, restores starting SoC/temperatures, and resets all active dispatch commands on <span className="font-mono">loner_ev_commands</span>.
            </p>
            <button
              onClick={onResetDemo}
              disabled={isResetting}
              className="w-full h-8 rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] text-white font-medium flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
              <span>{isResetting ? 'Resetting Fleet...' : 'Reset All Vehicles'}</span>
            </button>
          </div>

          {/* Pre-scripted Scenarios */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              Corridor Incident Scenarios
            </div>

            {SCENARIOS.map((sc) => {
              const Icon = sc.icon;
              return (
                <div
                  key={sc.assetId}
                  className="p-3 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#CBD5E1] transition-all space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Icon className={`w-4 h-4 ${sc.color}`} />
                      <span className="font-bold text-[#0F172A] font-mono text-[12px]">{sc.assetId}</span>
                    </div>
                    <button
                      onClick={() => {
                        onFocusVehicle(sc.assetId);
                        onClose();
                      }}
                      className="text-[11px] font-semibold text-[#2563EB] hover:underline"
                    >
                      Focus View →
                    </button>
                  </div>

                  <div className="font-medium text-[11px] text-[#0F172A]">{sc.corridor}</div>
                  <p className="text-[11px] text-[#64748B] leading-relaxed">{sc.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
