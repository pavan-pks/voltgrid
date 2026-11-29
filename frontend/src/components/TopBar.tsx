import React from 'react';
import { Github, RefreshCw, SlidersHorizontal, Users, Zap } from 'lucide-react';
import { EVTelemetry, AlertEvent } from '../types/telemetry';
import { AppView } from './DocumentationView';
import { ThemeToggle } from './ThemeToggle';
import { Theme } from '../lib/theme';

interface TopBarProps {
  fleet: Record<string, EVTelemetry>;
  alerts: AlertEvent[];
  wsConnected: boolean;
  autopilotEnabled: boolean;
  onToggleAutopilot: () => void;
  onOpenSimControls: () => void;
  onResetDemo: () => void;
  isResetting: boolean;
  showRoster: boolean;
  onToggleRoster: () => void;
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  theme: Theme;
  onToggleTheme: () => void;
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
  autopilotEnabled,
  onToggleAutopilot,
  onOpenSimControls,
  onResetDemo,
  isResetting,
  showRoster,
  onToggleRoster,
  activeView,
  onChangeView,
  theme,
  onToggleTheme,
}) => {
  const criticalCount = alerts.filter((a) => a.severity === 'CRITICAL').length;
  const watchCount = alerts.filter((a) => a.severity === 'WATCH').length;

  return (
    <header className="h-14 vg-glass border-b border-line px-3 sm:px-5 flex items-center justify-between select-none shrink-0 z-30">
      {/* Brand + section navigation */}
      <div className="flex items-center h-full space-x-3 sm:space-x-6 min-w-0">
        <button
          type="button"
          onClick={() => onChangeView('console')}
          className="flex items-center space-x-2.5 text-left shrink-0"
        >
          <div className="w-7 h-7 rounded-lg vg-btn-primary flex items-center justify-center font-bold text-[13px] tracking-tight">
            V
          </div>
          <span className="hidden sm:inline font-bold text-[16px] tracking-[-0.03em] text-ink">VoltGrid</span>
        </button>

        <nav aria-label="Sections" className="flex items-center h-full space-x-1 sm:space-x-1.5 min-w-0 overflow-hidden">
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`h-8 px-2.5 sm:px-3 rounded-lg text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.08em] transition-colors whitespace-nowrap ${
                  isActive
                    ? 'text-ink bg-surface-2 shadow-card'
                    : 'text-ink-3 hover:text-ink hover:bg-surface-2/60'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Live status strip */}
      <div className="hidden lg:flex items-center space-x-4 font-mono text-[11px] tabular-nums text-ink-2">
        <span className="flex items-center space-x-1.5">
          <span className={`w-1.5 h-1.5 rounded-full ${wsConnected ? 'bg-ok' : 'bg-bad'}`} />
          <span>{wsConnected ? 'Live' : 'Offline'}</span>
        </span>
        <span>
          Fleet <span className="text-ink font-semibold">{Object.keys(fleet).length}/5</span>
        </span>
        {criticalCount > 0 ? (
          <span className="text-bad font-semibold animate-critical-pulse rounded">
            {criticalCount} critical
          </span>
        ) : watchCount > 0 ? (
          <span className="text-warn font-semibold">{watchCount} watch</span>
        ) : (
          <span className="text-ok">All nominal</span>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center space-x-1.5 sm:space-x-2">
        <button
          onClick={onToggleAutopilot}
          title={autopilotEnabled ? 'Autopilot on: vans dispatched automatically' : 'Autopilot off'}
          className={`h-8 px-2 sm:px-2.5 rounded border text-[11px] font-semibold flex items-center space-x-1 transition-colors ${
            autopilotEnabled
              ? 'bg-ok text-canvas border-ok'
              : 'bg-surface text-ink-3 border-line hover:bg-surface-2 hover:text-ink'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Auto</span>
        </button>

        {activeView === 'console' && (
          <button
            onClick={onToggleRoster}
            title="Toggle fleet roster"
            className={`h-8 px-2 sm:px-3 rounded border text-[12px] font-medium transition-colors flex items-center space-x-1.5 ${
              showRoster
                ? 'bg-ink text-canvas border-ink'
                : 'bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink'
            }`}
          >
            <Users className="w-3.5 h-3.5 lg:hidden" />
            <span className="hidden lg:inline">Roster</span>
          </button>
        )}

        <button
          onClick={onResetDemo}
          disabled={isResetting}
          title="Reset demo to initial corridor states"
          className="h-8 px-3 rounded border border-line bg-surface text-ink-2 hover:text-ink hover:bg-surface-2 text-[12px] font-medium flex items-center space-x-1.5 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
          <span className="hidden md:inline">Reset</span>
        </button>

        <button
          onClick={onOpenSimControls}
          title="Open simulation scenarios"
          className="h-8 px-3 rounded bg-ink text-canvas hover:opacity-90 text-[12px] font-medium flex items-center space-x-1.5 transition-opacity"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Simulate</span>
        </button>

        <ThemeToggle theme={theme} onToggle={onToggleTheme} />

        <a
          href="https://github.com/pavan-pks/voltgrid"
          target="_blank"
          rel="noopener noreferrer"
          title="View the VoltGrid repository on GitHub"
          className="h-8 px-2 rounded border border-line bg-surface text-ink-2 hover:text-ink hover:bg-surface-2 text-[12px] font-medium flex items-center space-x-1.5 transition-colors"
        >
          <Github className="w-3.5 h-3.5" />
          <span className="hidden md:inline">GitHub</span>
        </a>
      </div>
    </header>
  );
};
