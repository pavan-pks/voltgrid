import React from 'react';
import { Activity, AlertTriangle, RefreshCw, SlidersHorizontal, Zap } from 'lucide-react';
import { EVTelemetry, AlertEvent } from '../types/telemetry';
import { AppView } from './DocumentationView';

interface TopBarProps {
  fleet: Record<string, EVTelemetry>;
  alerts: AlertEvent[];
  wsConnected: boolean;
  onOpenSimControls: () => void;
  onResetDemo: () => void;
  isResetting: boolean;
  showRoster: boolean;
  onToggleRoster: () => void;
  activeView: AppView;
  onChangeView: (view: AppView) => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'console', label: 'Console' },
  { id: 'about', label: 'About' },
  { id: 'method', label: 'Method' },
  { id: 'docs', label: 'Docs' },
];

export const TopBar: React.FC<TopBarProps> = ({
  fleet,
  alerts,
  wsConnected,
  onOpenSimControls,
  onResetDemo,
  isResetting,
  showRoster,
  onToggleRoster,
  activeView,
  onChangeView,
}) => {
  const criticalCount = alerts.filter(a => a.severity === 'CRITICAL').length;
  const watchCount = alerts.filter(a => a.severity === 'WATCH').length;
  const chargingCount = Object.values(fleet).filter(v => v.charging?.is_charging || v.fleet_state === 'CHARGING').length;

  return (
    <header className="h-[48px] bg-white border-b border-[#E2E8F0] px-4 flex items-center justify-between select-none shrink-0 z-30">
      {/* Brand Identity & Section Navigation */}
      <div className="flex items-center space-x-4">
        <button
          type="button"
          onClick={() => onChangeView('console')}
          className="flex items-center space-x-2.5 text-left hover:opacity-90 transition-opacity"
        >
          <div className="w-7 h-7 rounded-[6px] bg-[#0F172A] flex items-center justify-center text-white font-bold text-sm tracking-tight">
            V
          </div>
          <div className="flex items-baseline space-x-2">
            <span className="font-semibold text-[15px] tracking-[-0.02em] text-[#0F172A]">VoltGrid</span>
            <span className="text-[11px] text-[#64748B] tracking-normal font-normal hidden lg:inline">
              Bengaluru Fleet Dispatch
            </span>
          </div>
        </button>

        <nav aria-label="Sections" className="flex items-center space-x-1 pl-2 border-l border-[#E2E8F0]">
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`h-7 px-2.5 rounded-[6px] text-[12px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[#F1F5F9] text-[#0F172A] font-semibold'
                    : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Fleet Live KPI Badges */}
      <div className="flex items-center space-x-2 sm:space-x-3 text-[12px]">
        {/* Stream Link Status */}
        <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#F1F5F9] border border-[#E2E8F0]">
          <span
            className={`w-2 h-2 rounded-full ${
              wsConnected ? 'bg-[#16A34A]' : 'bg-[#DC2626]'
            }`}
          />
          <span className="text-[#475569] font-medium hidden md:inline">
            {wsConnected ? 'Stream Active' : 'Disconnected'}
          </span>
        </div>

        {/* Active Vehicles */}
        <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0]">
          <span className="text-[#64748B]">Fleet:</span>
          <span className="font-semibold tabular-nums text-[#0F172A]">{Object.keys(fleet).length}/5</span>
        </div>

        {/* Charging Badge */}
        {chargingCount > 0 && (
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#DCFCE7] border border-[#86EFAC] text-[#166534]">
            <Zap className="w-3.5 h-3.5" />
            <span className="font-semibold tabular-nums">{chargingCount} Charging</span>
          </div>
        )}

        {/* Alert Summary Pill */}
        {criticalCount > 0 ? (
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] animate-critical-pulse">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span className="font-semibold tabular-nums">{criticalCount} Critical</span>
          </div>
        ) : watchCount > 0 ? (
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E]">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span className="font-semibold tabular-nums">{watchCount} Watch</span>
          </div>
        ) : (
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#16A34A]">
            <Activity className="w-3.5 h-3.5" />
            <span className="font-medium text-[11px]">All Nominal</span>
          </div>
        )}
      </div>

      {/* Action Controls */}
      <div className="flex items-center space-x-1.5 sm:space-x-2">
        {activeView === 'console' && (
          <button
            onClick={onToggleRoster}
            title="Toggle Fleet Roster sidebar"
            className={`h-8 px-2.5 text-[12px] font-medium rounded-[6px] border border-[#E2E8F0] flex items-center space-x-1.5 transition-colors ${
              showRoster ? 'bg-[#0F172A] text-white' : 'bg-white hover:bg-[#F1F5F9] text-[#475569]'
            }`}
          >
            <span className="font-semibold">Roster</span>
            <span className={`text-[10px] px-1 py-0.2 rounded font-mono ${showRoster ? 'bg-white/20' : 'bg-[#E2E8F0]'}`}>
              {Object.keys(fleet).length}
            </span>
          </button>
        )}

        <button
          onClick={onResetDemo}
          disabled={isResetting}
          title="Reset demo simulator to initial corridor states"
          className="h-8 px-2 text-[12px] font-medium rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-[#475569] flex items-center space-x-1.5 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
          <span className="hidden md:inline">Reset Demo</span>
        </button>

        <button
          onClick={onOpenSimControls}
          title="Open Simulation Scenarios Drawer"
          className="h-8 px-2.5 text-[12px] font-medium rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] text-white flex items-center space-x-1.5 transition-colors"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Controls</span>
        </button>
      </div>
    </header>
  );
};
