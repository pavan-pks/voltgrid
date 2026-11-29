import React from 'react';
import { X, RefreshCw, Zap } from 'lucide-react';

interface SimControlsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onResetDemo: () => void;
  isResetting: boolean;
  autopilotEnabled: boolean;
  onToggleAutopilot: () => void;
  onFocusVehicle: (assetId: string) => void;
}

const SCENARIOS = [
  {
    assetId: 'EV_042',
    corridor: 'Outer Ring Road — Silk Board to Marathahalli',
    description:
      'Thermal stress: chiller loop degraded under ambient load. Pack temperature climbs past 45°C, raising a THERMAL_SURGE alert and recommending a Hub 01 (Indiranagar) detour.',
  },
  {
    assetId: 'EV_044',
    corridor: 'Hosur Road — Jayanagar to Electronic City',
    description:
      'Range deficit: starts at 21.5% SoC with 55 km remaining. Rolling consumption triggers a RANGE_DEFICIT alert with a ~28 km shortfall, requiring a Hub 04 (Electronic City) reroute.',
  },
  {
    assetId: 'EV_041',
    corridor: 'Outer Ring Road — Silk Board to Whitefield ITPL',
    description: 'Nominal run: steady transit, healthy thermal profile, ample battery for the corridor.',
  },
];

export const SimControlsDrawer: React.FC<SimControlsDrawerProps> = ({
  isOpen,
  onClose,
  onResetDemo,
  isResetting,
  autopilotEnabled,
  onToggleAutopilot,
  onFocusVehicle,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-sm select-none"
      onClick={onClose}
    >
      <div
        className="w-[380px] max-w-full bg-surface h-full border-l border-line shadow-lift flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-14 px-4 border-b border-line flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-2">
            Simulation
          </span>
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-2 text-ink-3 hover:text-ink flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Autopilot */}
          <div className="px-4 py-4 border-b border-line">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-semibold text-ink flex items-center space-x-1.5">
                  <Zap className="w-3.5 h-3.5" />
                  <span>Autopilot</span>
                </div>
                <p className="text-[11px] text-ink-2 leading-relaxed mt-1">
                  Dispatches every van automatically: routes to the best charging hub on low
                  battery or thermal stress, then resumes the mission. After each delivery the
                  van picks up its next drop from the delivery spot itself.
                </p>
              </div>
            </div>
            <button
              onClick={onToggleAutopilot}
              className={`w-full h-9 mt-3 rounded-xl font-semibold text-[12px] flex items-center justify-center space-x-1.5 transition-all ${
                autopilotEnabled
                  ? 'bg-ok text-canvas hover:opacity-90 shadow-card'
                  : 'bg-surface-2 text-ink-2 hover:bg-line hover:text-ink'
              }`}
            >
              <span>{autopilotEnabled ? 'Autopilot ON — click to disable' : 'Autopilot OFF — click to enable'}</span>
            </button>
          </div>

          {/* Reset */}
          <div className="px-4 py-4 border-b border-line">
            <div className="text-[12px] font-semibold text-ink">Reset simulation</div>
            <p className="text-[11px] text-ink-2 leading-relaxed mt-1">
              Returns all five vans to their corridor origins and starting battery state, and clears
              active dispatch commands on <span className="font-mono">loner_ev_commands</span>.
            </p>
            <button
              onClick={onResetDemo}
              disabled={isResetting}
              className="w-full h-9 mt-3 rounded-xl vg-btn-primary font-semibold text-[12px] flex items-center justify-center space-x-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
              <span>{isResetting ? 'Resetting…' : 'Reset all vehicles'}</span>
            </button>
          </div>

          {/* Scenarios */}
          <div className="px-4 py-4">
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3 mb-2">
              Corridor scenarios
            </div>

            <div className="space-y-2">
              {SCENARIOS.map((sc) => (
                <div
                  key={sc.assetId}
                  className="p-3 rounded-xl border border-line hover:border-line-strong hover:shadow-card transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[12px] text-ink">{sc.assetId}</span>
                    <button
                      onClick={() => {
                        onFocusVehicle(sc.assetId);
                        onClose();
                      }}
                      className="text-[11px] font-semibold text-accent hover:underline"
                    >
                      Focus
                    </button>
                  </div>
                  <div className="text-[11px] font-medium text-ink-2 mt-0.5">{sc.corridor}</div>
                  <p className="text-[11px] text-ink-3 leading-relaxed mt-1">{sc.description}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
