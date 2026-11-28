import React from 'react';
import { FleetState } from '../types/telemetry';

interface BatteryVanSchematicProps {
  fleetState?: FleetState;
  socPct: number;
  sohPct: number;
  tempMaxC: number;
  isCharging: boolean;
  thermalGated: boolean;
  powerKw: number;
  targetSocPct: number | null;
  thermalWatchEtaMin: number | null;
}

type VisualCase = {
  key: string;
  label: string;
  sublabel: string;
  accentVar: string;
  packFillVar: string;
};

function resolveVisualCase(props: BatteryVanSchematicProps): VisualCase {
  const {
    fleetState,
    socPct,
    sohPct,
    tempMaxC,
    isCharging,
    thermalGated,
    powerKw,
    targetSocPct,
    thermalWatchEtaMin,
  } = props;

  if (isCharging && thermalGated) {
    return {
      key: 'thermal-gate',
      label: 'Pre-conditioning pack',
      sublabel: `Cooling ${tempMaxC.toFixed(1)}°C before fast charge`,
      accentVar: 'var(--warn)',
      packFillVar: 'var(--warn)',
    };
  }
  if (isCharging) {
    const target = targetSocPct != null ? `${targetSocPct.toFixed(0)}%` : '80%';
    return {
      key: 'charging',
      label: 'Active DC fast charge',
      sublabel: `${powerKw.toFixed(0)} kW · target ${target}`,
      accentVar: 'var(--ok)',
      packFillVar: 'var(--ok)',
    };
  }
  if (fleetState === 'CRITICAL_THERMAL') {
    return {
      key: 'critical-thermal',
      label: 'Thermal alert',
      sublabel: `Pack max ${tempMaxC.toFixed(1)}°C — cooling needed`,
      accentVar: 'var(--bad)',
      packFillVar: 'var(--bad)',
    };
  }
  if (fleetState === 'CRITICAL_RANGE') {
    return {
      key: 'critical-range',
      label: 'Critical range',
      sublabel: `${socPct.toFixed(0)}% SoC — route to charger`,
      accentVar: 'var(--bad)',
      packFillVar: 'var(--bad)',
    };
  }
  if (fleetState === 'REROUTING') {
    return {
      key: 'rerouting',
      label: 'En route to charger',
      sublabel: `${socPct.toFixed(0)}% SoC · detour active`,
      accentVar: 'var(--warn)',
      packFillVar: socPct < 20 ? 'var(--bad)' : 'var(--warn)',
    };
  }
  if (fleetState === 'WATCH') {
    return {
      key: 'watch',
      label: 'Watch state',
      sublabel:
        thermalWatchEtaMin != null
          ? `Warming trend · ~${thermalWatchEtaMin.toFixed(0)} min`
          : `${socPct.toFixed(0)}% SoC · monitor range`,
      accentVar: 'var(--warn)',
      packFillVar: 'var(--warn)',
    };
  }
  return {
    key: 'healthy',
    label: 'Pack nominal',
    sublabel: `${socPct.toFixed(0)}% SoC · ${sohPct.toFixed(0)}% SoH`,
    accentVar: 'var(--ok)',
    packFillVar: socPct < 25 ? 'var(--warn)' : 'var(--ok)',
  };
}

export const BatteryVanSchematic: React.FC<BatteryVanSchematicProps> = (props) => {
  const vc = resolveVisualCase(props);
  const clampedSoc = Math.max(0, Math.min(100, props.socPct));
  const packWidth = 104;
  const fillWidth = Math.max(3, Math.round((clampedSoc / 100) * packWidth));
  const showHeatWaves =
    vc.key === 'critical-thermal' || vc.key === 'thermal-gate' || props.tempMaxC >= 42;
  const showPlug = vc.key === 'charging' || vc.key === 'thermal-gate';
  const showDetourArrow = vc.key === 'rerouting';

  return (
    <div className="border border-line rounded bg-surface-2 p-3">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: vc.accentVar }}
          />
          <span className="text-[11px] font-semibold text-ink truncate">{vc.label}</span>
        </div>
        <span className="font-mono text-[10px] tabular-nums text-ink-3 shrink-0">
          {clampedSoc.toFixed(0)}%
        </span>
      </div>

      {/* Architectural side-profile EV van outline with underbody battery pack */}
      <svg
        viewBox="0 0 260 110"
        className="w-full h-24 block"
        role="img"
        aria-label={`Van battery schematic: ${vc.label}, ${vc.sublabel}`}
      >
        {/* Road baseline */}
        <line
          x1="12"
          y1="94"
          x2="248"
          y2="94"
          stroke="var(--line-strong)"
          strokeWidth="1"
          strokeDasharray={showDetourArrow ? '4 3' : undefined}
        />

        {/* Van body outline (cargo bay + cab) */}
        <path
          d="M 42 82 L 42 28 Q 42 22 48 22 L 154 22 Q 162 22 168 30 L 188 48 L 210 54 Q 218 56 218 64 L 218 82 L 198 82 A 14 14 0 0 0 170 82 L 96 82 A 14 14 0 0 0 68 82 Z"
          fill="var(--surface)"
          stroke="var(--ink)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />

        {/* Cab windshield */}
        <path
          d="M 156 28 L 165 28 L 184 47 L 156 47 Z"
          fill="var(--surface-2)"
          stroke="var(--line-strong)"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />

        {/* Cargo bay structural rib */}
        <line
          x1="146"
          y1="22"
          x2="146"
          y2="68"
          stroke="var(--line)"
          strokeWidth="1"
        />

        {/* Wheels */}
        <circle
          cx="82"
          cy="82"
          r="11"
          fill="var(--surface-2)"
          stroke="var(--ink)"
          strokeWidth="1.5"
        />
        <circle cx="82" cy="82" r="4" fill="var(--ink-3)" />
        <circle
          cx="184"
          cy="82"
          r="11"
          fill="var(--surface-2)"
          stroke="var(--ink)"
          strokeWidth="1.5"
        />
        <circle cx="184" cy="82" r="4" fill="var(--ink-3)" />

        {/* Underbody skateboard battery pack housing */}
        <rect
          x="74"
          y="58"
          width={packWidth + 4}
          height="16"
          rx="2"
          fill="var(--surface-2)"
          stroke={vc.accentVar}
          strokeWidth="1.4"
        />
        {/* Live SoC fill bar inside pack */}
        <rect
          x="76"
          y="60"
          width={fillWidth}
          height="12"
          rx="1"
          fill={vc.packFillVar}
        />
        {/* Cell module dividers */}
        {[102, 128, 154].map((x) => (
          <line
            key={x}
            x1={x}
            y1="60"
            x2={x}
            y2="72"
            stroke="var(--surface)"
            strokeWidth="1"
          />
        ))}

        {/* Charging cable & port indicator when plugged in */}
        {showPlug && (
          <g>
            <path
              d="M 218 62 L 236 62 Q 244 62 244 70 L 244 94"
              fill="none"
              stroke={vc.accentVar}
              strokeWidth="2"
              strokeLinecap="round"
            />
            <rect
              x="213"
              y="58"
              width="7"
              height="8"
              rx="1"
              fill={vc.accentVar}
            />
            {!props.thermalGated && (
              <path
                d="M 232 45 L 227 52 L 232 52 L 229 58"
                fill="none"
                stroke="var(--ok)"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </g>
        )}

        {/* Thermal / cooling waves above pack when hot or pre-conditioning */}
        {showHeatWaves && (
          <g
            stroke={props.thermalGated ? 'var(--accent)' : 'var(--bad)'}
            strokeWidth="1.3"
            fill="none"
            strokeLinecap="round"
          >
            <path d="M 102 52 Q 99 47 102 42" />
            <path d="M 126 52 Q 123 47 126 42" />
            <path d="M 150 52 Q 147 47 150 42" />
          </g>
        )}

        {/* Rerouting directional chevron ahead of cab */}
        {showDetourArrow && (
          <path
            d="M 228 58 L 238 64 L 228 70"
            fill="none"
            stroke="var(--warn)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      <div className="mt-1.5 text-[10px] font-mono text-ink-3 truncate">{vc.sublabel}</div>
    </div>
  );
};
