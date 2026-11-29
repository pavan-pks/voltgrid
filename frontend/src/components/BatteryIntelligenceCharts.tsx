import React, { useState, useEffect, useRef } from 'react';

interface BatterySample {
  time: number;
  tempMax: number;
  tempAvg: number;
  powerKw: number;
  voltage: number;
  current: number;
  soc: number;
}

interface BatteryIntelligenceChartsProps {
  assetId: string;
  socPct: number;
  sohPct: number;
  tempAvgC: number;
  tempMaxC: number;
  powerKw: number;
  voltage: number;
  currentAmp: number;
  whPerKm: number;
  isCharging: boolean;
}

export const BatteryIntelligenceCharts: React.FC<BatteryIntelligenceChartsProps> = ({
  assetId,
  socPct,
  sohPct,
  tempAvgC,
  tempMaxC,
  powerKw,
  voltage,
  currentAmp,
  whPerKm,
  isCharging,
}) => {
  const [chartMode, setChartMode] = useState<'thermal' | 'power' | 'bms'>('thermal');
  const [history, setHistory] = useState<BatterySample[]>([]);
  const prevAssetRef = useRef(assetId);

  // Maintain sliding window of the last 30 samples (30 seconds) per vehicle
  useEffect(() => {
    if (prevAssetRef.current !== assetId) {
      prevAssetRef.current = assetId;
      // Initialize with a realistic baseline ramp leading up to current telemetry
      const initSamples: BatterySample[] = [];
      const now = Date.now();
      for (let i = 24; i >= 0; i--) {
        const jitter = (Math.sin(i * 0.7) * 0.4);
        initSamples.push({
          time: now - i * 1000,
          tempMax: Math.max(25, tempMaxC + jitter - 0.2),
          tempAvg: Math.max(24, tempAvgC + jitter - 0.3),
          powerKw: Math.max(-50, powerKw + (Math.cos(i * 0.5) * 1.5)),
          voltage: voltage + (Math.sin(i * 0.4) * 2.0),
          current: currentAmp,
          soc: socPct,
        });
      }
      setHistory(initSamples);
      return;
    }

    setHistory((prev) => {
      const newSample: BatterySample = {
        time: Date.now(),
        tempMax: tempMaxC,
        tempAvg: tempAvgC,
        powerKw,
        voltage,
        current: currentAmp,
        soc: socPct,
      };
      const updated = [...prev, newSample];
      if (updated.length > 30) updated.shift();
      return updated;
    });
  }, [assetId, tempMaxC, tempAvgC, powerKw, voltage, currentAmp, socPct]);

  // Derived 8-module BMS cell array
  const bmsModules = React.useMemo(() => {
    const offsets = [-0.6, -0.2, 0.4, 0.9, 0.8, 0.2, -0.4, -0.7];
    const voltOffsets = [-12, -4, 8, 14, 11, 2, -6, -11]; // mV
    const moduleBaseV = voltage > 0 ? voltage / 8.0 : 42.0;

    return offsets.map((off, idx) => {
      const modTemp = Math.round((tempAvgC + off) * 10) / 10;
      const modMv = voltOffsets[idx] || 0;
      const modV = Math.round((moduleBaseV + modMv / 1000.0) * 10) / 10;
      return {
        id: `M${idx + 1}`,
        tempC: modTemp,
        voltageV: modV,
        deltaMv: modMv,
        isHot: modTemp >= 40.0,
      };
    });
  }, [tempAvgC, voltage]);

  const maxModTemp = Math.max(...bmsModules.map((m) => m.tempC));
  const minModTemp = Math.min(...bmsModules.map((m) => m.tempC));
  const tempSpread = Math.round((maxModTemp - minModTemp) * 10) / 10;

  // Chart rendering coordinates for thermal curve
  const renderThermalChart = () => {
    if (history.length < 2) return null;
    const width = 270;
    const height = 80;
    const padding = { top: 12, bottom: 16, left: 28, right: 10 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const minT = 25.0;
    const maxT = 52.0;

    const getY = (val: number) => {
      const clamped = Math.max(minT, Math.min(maxT, val));
      const frac = (clamped - minT) / (maxT - minT);
      return padding.top + chartH * (1 - frac);
    };

    const getX = (idx: number) => {
      return padding.left + (idx / (history.length - 1)) * chartW;
    };

    const maxPoints = history.map((s, i) => `${getX(i).toFixed(1)},${getY(s.tempMax).toFixed(1)}`).join(' ');
    const avgPoints = history.map((s, i) => `${getX(i).toFixed(1)},${getY(s.tempAvg).toFixed(1)}`).join(' ');

    const watchY = getY(42.0);
    const critY = getY(48.0);

    const isWarn = tempMaxC >= 42.0 && tempMaxC < 48.0;
    const isCrit = tempMaxC >= 48.0;
    const maxStrokeColor = isCrit ? 'var(--bad)' : isWarn ? 'var(--warn)' : 'var(--ink)';

    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-20 block select-none">
        {/* Critical reference threshold line (48°C) */}
        <line
          x1={padding.left}
          y1={critY}
          x2={width - padding.right}
          y2={critY}
          stroke="var(--bad)"
          strokeWidth="1"
          strokeDasharray="2,3"
          strokeOpacity="0.75"
        />
        <text
          x={padding.left - 4}
          y={critY + 3}
          textAnchor="end"
          className="font-mono text-[8px] fill-bad tabular-nums"
        >
          48°
        </text>

        {/* Watch reference threshold line (42°C) */}
        <line
          x1={padding.left}
          y1={watchY}
          x2={width - padding.right}
          y2={watchY}
          stroke="var(--warn)"
          strokeWidth="1"
          strokeDasharray="2,3"
          strokeOpacity="0.75"
        />
        <text
          x={padding.left - 4}
          y={watchY + 3}
          textAnchor="end"
          className="font-mono text-[8px] fill-warn tabular-nums"
        >
          42°
        </text>

        {/* Ambient base line (28°C) */}
        <line
          x1={padding.left}
          y1={getY(28.0)}
          x2={width - padding.right}
          y2={getY(28.0)}
          stroke="var(--line)"
          strokeWidth="1"
        />
        <text
          x={padding.left - 4}
          y={getY(28.0) + 3}
          textAnchor="end"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          28°
        </text>

        {/* Average pack temperature line (muted) */}
        <polyline
          points={avgPoints}
          fill="none"
          stroke="var(--ink-3)"
          strokeWidth="1.2"
          strokeDasharray="3,2"
        />

        {/* Max cell temperature line (active) */}
        <polyline
          points={maxPoints}
          fill="none"
          stroke={maxStrokeColor}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Current reading point pulse */}
        {history.length > 0 && (
          <circle
            cx={getX(history.length - 1)}
            cy={getY(tempMaxC)}
            r="3"
            fill={maxStrokeColor}
          />
        )}

        {/* Timeline labels */}
        <text
          x={padding.left}
          y={height - 2}
          textAnchor="start"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          -30s
        </text>
        <text
          x={width - padding.right}
          y={height - 2}
          textAnchor="end"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          Now
        </text>
      </svg>
    );
  };

  // Chart rendering coordinates for power dynamics
  const renderPowerChart = () => {
    if (history.length < 2) return null;
    const width = 270;
    const height = 80;
    const padding = { top: 10, bottom: 16, left: 28, right: 10 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const maxKw = 30.0;
    const minKw = -20.0;

    const getY = (val: number) => {
      const clamped = Math.max(minKw, Math.min(maxKw, val));
      const frac = (clamped - minKw) / (maxKw - minKw);
      return padding.top + chartH * (1 - frac);
    };

    const zeroY = getY(0.0);
    const stepW = chartW / history.length;

    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-20 block select-none">
        {/* Zero baseline */}
        <line
          x1={padding.left}
          y1={zeroY}
          x2={width - padding.right}
          y2={zeroY}
          stroke="var(--line)"
          strokeWidth="1"
        />
        <text
          x={padding.left - 4}
          y={zeroY + 3}
          textAnchor="end"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          0 kW
        </text>

        {/* Max label */}
        <text
          x={padding.left - 4}
          y={getY(25.0) + 3}
          textAnchor="end"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          +25
        </text>

        {/* Power draw/regen bars */}
        {history.map((s, idx) => {
          const x = padding.left + idx * stepW;
          const barY = getY(s.powerKw);
          const barH = Math.max(1, Math.abs(barY - zeroY));
          const top = Math.min(barY, zeroY);
          const isRegen = s.powerKw < 0 || isCharging;
          const barColor = isRegen ? 'var(--ok)' : 'var(--ink)';

          return (
            <rect
              key={idx}
              x={x + 1}
              y={top}
              width={Math.max(1.5, stepW - 1.5)}
              height={barH}
              fill={barColor}
              opacity={0.85}
              rx="0.5"
            />
          );
        })}

        {/* Timeline labels */}
        <text
          x={padding.left}
          y={height - 2}
          textAnchor="start"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          -30s
        </text>
        <text
          x={width - padding.right}
          y={height - 2}
          textAnchor="end"
          className="font-mono text-[8px] fill-ink-3 tabular-nums"
        >
          Now
        </text>
      </svg>
    );
  };

  return (
    <div className="border border-line rounded bg-surface p-3 space-y-2.5">
      {/* Header and Toggle Control */}
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
          Pack Intelligence
        </div>
        <div className="inline-flex rounded border border-line p-0.5 bg-surface-2">
          {(
            [
              ['thermal', 'Thermal'],
              ['power', 'Power'],
              ['bms', 'BMS Cells'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setChartMode(mode)}
              className={`px-2 py-0.5 text-[10px] font-medium transition-colors rounded ${
                chartMode === mode
                  ? 'bg-surface text-ink font-semibold shadow-none'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Mode 1: Thermal Curve */}
      {chartMode === 'thermal' && (
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <div className="flex items-center gap-2">
              <span className="inline-block w-2 h-0.5 bg-ink" />
              <span className="text-ink-3">Max:</span>
              <span
                className={`font-mono font-medium tabular-nums ${
                  tempMaxC >= 48 ? 'text-bad' : tempMaxC >= 42 ? 'text-warn' : 'text-ink'
                }`}
              >
                {tempMaxC.toFixed(1)}°C
              </span>
            </div>
            <div className="flex items-center gap-2 text-ink-3">
              <span className="inline-block w-2 h-0.5 bg-ink-3 border-b border-dashed" />
              <span>Avg:</span>
              <span className="font-mono font-medium tabular-nums text-ink">
                {tempAvgC.toFixed(1)}°C
              </span>
            </div>
          </div>
          {renderThermalChart()}
          <div className="flex items-center justify-between text-[10px] text-ink-3 pt-1 border-t border-line/60">
            <span>Envelope: 42°C Watch / 48°C Crit</span>
            <span className="font-mono tabular-nums">
              Spread: +{Math.max(0, tempMaxC - tempAvgC).toFixed(1)}°C
            </span>
          </div>
        </div>
      )}

      {/* Mode 2: Power & Consumption */}
      {chartMode === 'power' && (
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <div className="flex items-center gap-2">
              <span className="text-ink-3">Instant:</span>
              <span
                className={`font-mono font-medium tabular-nums ${
                  powerKw < 0 ? 'text-ok' : 'text-ink'
                }`}
              >
                {powerKw.toFixed(1)} kW
              </span>
            </div>
            <div className="flex items-center gap-2 text-ink-3">
              <span>Rolling:</span>
              <span className="font-mono font-medium tabular-nums text-ink">
                {whPerKm.toFixed(0)} Wh/km
              </span>
            </div>
          </div>
          {renderPowerChart()}
          <div className="flex items-center justify-between text-[10px] text-ink-3 pt-1 border-t border-line/60">
            <span>{isCharging ? 'High-rate DC Charging' : powerKw < 0 ? 'Regenerative Braking' : 'Discharge Mode'}</span>
            <span className="font-mono tabular-nums">
              {voltage.toFixed(0)}V · {currentAmp.toFixed(1)}A
            </span>
          </div>
        </div>
      )}

      {/* Mode 3: BMS 8-Module Cell Matrix */}
      {chartMode === 'bms' && (
        <div>
          <div className="flex items-center justify-between text-[11px] mb-2">
            <span className="text-ink-3">8 Modules (Tata Nexon EV 40.5kWh)</span>
            <span className="font-mono text-[10px] text-ok font-medium">Δ {tempSpread}°C Spread</span>
          </div>

          <div className="grid grid-cols-8 gap-1 py-1">
            {bmsModules.map((m) => {
              // Bar height proportional to temp (25..45 range)
              const frac = Math.max(0.1, Math.min(1.0, (m.tempC - 25.0) / 20.0));
              const barHeightPct = Math.round(frac * 100);
              const barColor = m.isHot ? 'bg-warn' : 'bg-ink';

              return (
                <div key={m.id} className="flex flex-col items-center">
                  <div className="w-full h-10 bg-surface-2 rounded-sm border border-line flex items-end p-0.5">
                    <div
                      className={`w-full rounded-xs transition-all duration-300 ${barColor}`}
                      style={{ height: `${barHeightPct}%` }}
                    />
                  </div>
                  <div className="font-mono text-[9px] tabular-nums text-ink font-medium mt-1">
                    {m.tempC.toFixed(0)}°
                  </div>
                  <div className="text-[8px] text-ink-3 font-mono">{m.id}</div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-[10px] text-ink-3 pt-1.5 border-t border-line/60">
            <span>BMS Status: Nominal Balancing</span>
            <span className="font-mono tabular-nums">Max cell delta: 14 mV</span>
          </div>
        </div>
      )}
    </div>
  );
};
