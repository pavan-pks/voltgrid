import React, { useEffect, useState, useCallback, useRef } from 'react';
import { TopBar } from './components/TopBar';
import { FleetRoster } from './components/FleetRoster';
import { VehicleInspector } from './components/VehicleInspector';
import { BengaluruMap25D } from './components/BengaluruMap25D';
import { SimControlsDrawer } from './components/SimControlsDrawer';
import { DocumentationView, AppView } from './components/DocumentationView';
import {
  EVTelemetry,
  AlertEvent,
  ChargingHub,
  DeliverySpot,
  VehicleDetailResponse,
  RoutePolylines,
} from './types/telemetry';
import { useTheme } from './lib/theme';

const getViewFromHash = (): AppView => {
  const h = window.location.hash.replace('#', '').toLowerCase();
  if (h === 'about' || h === 'method' || h === 'docs') return h;
  return 'console';
};

const isAtRiskState = (state?: string): boolean =>
  !!state && (state.startsWith('CRITICAL') || state === 'WATCH' || state === 'REROUTING');

function playDeliveryChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25]; // C5 -> E5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.06, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
    window.setTimeout(() => void ctx.close(), 600);
  } catch {
    // Ignore autoplay-blocked audio errors
  }
}

export const App: React.FC = () => {
  const [fleet, setFleet] = useState<Record<string, EVTelemetry>>({});
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [hubs, setHubs] = useState<ChargingHub[]>([]);
  const [destinations, setDestinations] = useState<DeliverySpot[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<VehicleDetailResponse | null>(null);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [simControlsOpen, setSimControlsOpen] = useState<boolean>(false);
  const [showRoster, setShowRoster] = useState<boolean>(
    () => typeof window === 'undefined' || window.innerWidth >= 1024,
  );
  const [activeView, setActiveView] = useState<AppView>(getViewFromHash);
  const [isResetting, setIsResetting] = useState<boolean>(false);
  const [isRerouting, setIsRerouting] = useState<boolean>(false);
  const [autopilotEnabled, setAutopilotEnabled] = useState<boolean>(true);
  const { theme, toggleTheme } = useTheme();

  const handleChangeView = useCallback((view: AppView) => {
    setActiveView(view);
    const nextHash = view === 'console' ? '' : `#${view}`;
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, '', nextHash || window.location.pathname + window.location.search);
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => setActiveView(getViewFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const selectedAssetIdRef = useRef<string | null>(null);
  // A hub the operator is manually previewing. Auto-refreshes keep showing it
  // (instead of yanking the view back to the auto plan) until the operator
  // dispatches, switches vehicle, or the van actually starts a charging leg.
  const previewHubRef = useRef<string | null>(null);
  const fleetStateRef = useRef<Record<string, string | undefined>>({});
  const prevRemainingKmRef = useRef<Record<string, number>>({});
  const prevMissionCountRef = useRef<Record<string, number | undefined>>({});

  // Keep refs in sync with state so the long-lived WebSocket handler can read
  // current values without re-creating the connection on every change.
  useEffect(() => {
    selectedAssetIdRef.current = selectedAssetId;
  }, [selectedAssetId]);

  // Fetch initial charging hubs
  useEffect(() => {
    fetch('/api/hubs')
      .then((res) => res.json())
      .then((data) => {
        if (data.hubs) setHubs(data.hubs);
        if (data.destinations) setDestinations(data.destinations);
      })
      .catch((err) => console.error('Failed to fetch hubs:', err));

    fetch('/api/alerts')
      .then((res) => res.json())
      .then((data) => {
        if (data.active_alerts) setAlerts(data.active_alerts);
      })
      .catch((err) => console.error('Failed to fetch initial alerts:', err));

    fetch('/api/autopilot')
      .then((res) => res.json())
      .then((data) => {
        if (typeof data.enabled === 'boolean') setAutopilotEnabled(data.enabled);
      })
      .catch((err) => console.error('Failed to fetch autopilot status:', err));
  }, []);

  const handleToggleAutopilot = useCallback(async () => {
    const next = !autopilotEnabled;
    setAutopilotEnabled(next);
    try {
      await fetch('/api/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      });
    } catch (err) {
      console.error('Failed to toggle autopilot:', err);
    }
  }, [autopilotEnabled]);

  // Fetch detail for selected vehicle (optionally previewing a specific charging hub)
  const fetchVehicleDetail = useCallback(async (assetId: string, hubId?: string) => {
    try {
      const qs = hubId ? `?hub_id=${encodeURIComponent(hubId)}` : '';
      const res = await fetch(`/api/fleet/${assetId}${qs}`);
      if (res.ok) {
        const data: VehicleDetailResponse = await res.json();
        setSelectedDetail(data);
      }
    } catch (err) {
      console.error('Failed to fetch vehicle detail:', err);
    }
  }, []);

  const handleSelectVehicle = useCallback(
    (assetId: string | null) => {
      previewHubRef.current = null;
      setSelectedAssetId(assetId);
      // On small screens the roster overlays the map; close it when diving into
      // a vehicle so the map + inspector stay visible.
      if (assetId && window.innerWidth < 1024) {
        setShowRoster(false);
      }
      if (assetId) {
        fetchVehicleDetail(assetId);
      } else {
        setSelectedDetail(null);
      }
    },
    [fetchVehicleDetail],
  );

  // Route previews for at-risk vehicles: their charging branch shows on the map
  // (thin lines) even before the operator selects them.
  const [routePreviews, setRoutePreviews] = useState<Record<string, RoutePolylines>>({});

  const syncRoutePreview = useCallback(async (assetId: string) => {
    try {
      const res = await fetch(`/api/fleet/${assetId}`);
      if (res.ok) {
        const data: VehicleDetailResponse = await res.json();
        if (data.polylines) {
          setRoutePreviews((prev) => ({ ...prev, [assetId]: data.polylines }));
        }
      }
    } catch (err) {
      console.error('Failed to fetch route preview:', err);
    }
  }, []);

  const clearRoutePreview = useCallback((assetId: string) => {
    setRoutePreviews((prev) => {
      if (!(assetId in prev)) return prev;
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  }, []);

  // Keep selected vehicle's live route polylines and hub ETAs synced
  useEffect(() => {
    if (!selectedAssetId) return;
    const id = window.setInterval(() => {
      fetchVehicleDetail(selectedAssetId, previewHubRef.current ?? undefined);
    }, 3000);
    return () => window.clearInterval(id);
  }, [selectedAssetId, fetchVehicleDetail]);

  // Establish WebSocket connection with auto-reconnect (created exactly once;
  // handlers read current state via refs instead of re-creating the socket)
  useEffect(() => {
    let disposed = false;

    const connectWs = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/fleet`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        console.log('[VoltGrid] Connected to telemetry WebSocket');
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'snapshot') {
            const initialFleet: Record<string, EVTelemetry> = {};
            (payload.fleet || []).forEach((v: EVTelemetry) => {
              if (v && v.asset_id) initialFleet[v.asset_id] = v;
            });
            fleetStateRef.current = Object.fromEntries(
              Object.entries(initialFleet).map(([id, v]) => [id, v.fleet_state]),
            );
            prevRemainingKmRef.current = Object.fromEntries(
              Object.entries(initialFleet).map(([id, v]) => [id, v.location?.remaining_route_km ?? 0]),
            );
            prevMissionCountRef.current = Object.fromEntries(
              Object.entries(initialFleet).map(([id, v]) => [id, v.location?.mission_count]),
            );
            setFleet(initialFleet);
            if (payload.hubs) setHubs(payload.hubs);
            if (payload.active_alerts) setAlerts(payload.active_alerts);
            Object.entries(initialFleet).forEach(([id, v]) => {
              if (isAtRiskState(v.fleet_state)) syncRoutePreview(id);
            });
          } else if (payload.type === 'telemetry') {
            const assetId = payload.asset_id;
            const data: EVTelemetry = payload.data;
            const previousState = fleetStateRef.current[assetId];
            fleetStateRef.current[assetId] = data.fleet_state;
            const prevRem = prevRemainingKmRef.current[assetId] ?? 0;
            const nextRem = data.location?.remaining_route_km ?? 0;
            const routeJumped = Math.abs(nextRem - prevRem) > 0.5;
            prevRemainingKmRef.current[assetId] = nextRem;

            const prevMission = prevMissionCountRef.current[assetId];
            const nextMission = data.location?.mission_count;
            const missionChanged =
              prevMission !== undefined && nextMission !== undefined && prevMission !== nextMission;
            prevMissionCountRef.current[assetId] = nextMission;
            if (missionChanged) {
              playDeliveryChime();
            }

            setFleet((prev) => ({
              ...prev,
              [assetId]: data,
            }));
            // An active charging leg takes over the display from any manual preview.
            if (data.fleet_state === 'REROUTING' || data.fleet_state === 'CHARGING') {
              previewHubRef.current = null;
            }
            // Refresh geometry immediately on state transition OR new chained route
            if (previousState !== data.fleet_state || routeJumped || missionChanged) {
              if (assetId === selectedAssetIdRef.current) {
                fetchVehicleDetail(assetId, previewHubRef.current ?? undefined);
              }
              // Mirror the charging branch on the map for at-risk vehicles
              if (isAtRiskState(data.fleet_state)) {
                syncRoutePreview(assetId);
              } else {
                clearRoutePreview(assetId);
              }
            }
          } else if (payload.type === 'alert') {
            const alertData: AlertEvent = payload.data;
            setAlerts((prev) => [alertData, ...prev.filter((a) => a.alert_id !== alertData.alert_id)]);
            // If alert belongs to selected vehicle, refresh detail once
            if (alertData.asset_id === selectedAssetIdRef.current) {
              fetchVehicleDetail(alertData.asset_id);
            }
          } else if (payload.type === 'alert_clear') {
            const clearedAssetId: string = payload.asset_id;
            const clearedType: string = payload.alert_type;
            setAlerts((prev) =>
              prev.filter((a) => !(a.asset_id === clearedAssetId && a.alert_type === clearedType)),
            );
            if (clearedAssetId === selectedAssetIdRef.current) {
              fetchVehicleDetail(clearedAssetId);
            }
          }
        } catch (err) {
          console.error('[VoltGrid] Error processing WebSocket message:', err);
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (disposed) return;
        console.log('[VoltGrid] WebSocket disconnected, reconnecting in 2s...');
        reconnectTimeoutRef.current = window.setTimeout(connectWs, 2000);
      };

      ws.onerror = (err) => {
        console.warn('[VoltGrid] WebSocket error:', err);
        ws.close();
      };
    };

    connectWs();

    // Heartbeat ping
    const pingInterval = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send('ping');
      }
    }, 15000);

    return () => {
      disposed = true;
      clearInterval(pingInterval);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [fetchVehicleDetail, syncRoutePreview, clearRoutePreview]);

  // Dispatch operator charger reroute
  const handleApproveReroute = async (assetId: string, targetHubId: string) => {
    setIsRerouting(true);
    try {
      const res = await fetch('/api/reroute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_id: assetId,
          target_hub_id: targetHubId,
          reason: 'Operator approved charging reroute via Console',
        }),
      });

      if (!res.ok) {
        throw new Error(`Reroute request failed: ${res.statusText}`);
      }

      // The dispatched leg is now the active path — drop any hub preview.
      previewHubRef.current = null;
      await fetchVehicleDetail(assetId);
    } catch (err) {
      console.error('Failed to dispatch reroute:', err);
      alert('Failed to dispatch reroute command to Kafka.');
    } finally {
      setIsRerouting(false);
    }
  };

  // Dispatch simulation reset
  const handleResetDemo = async () => {
    setIsResetting(true);
    try {
      const res = await fetch('/api/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!res.ok) {
        throw new Error(`Reset request failed: ${res.statusText}`);
      }

      if (selectedAssetId) {
        await fetchVehicleDetail(selectedAssetId);
      }
    } catch (err) {
      console.error('Failed to dispatch reset command:', err);
      alert('Failed to dispatch reset command to Kafka.');
    } finally {
      setIsResetting(false);
    }
  };

  const currentPolylines: RoutePolylines | null = selectedDetail?.polylines || null;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-canvas">
      {/* Top Bar */}
      <TopBar
        fleet={fleet}
        alerts={alerts}
        wsConnected={wsConnected}
        autopilotEnabled={autopilotEnabled}
        onToggleAutopilot={handleToggleAutopilot}
        onOpenSimControls={() => setSimControlsOpen(true)}
        onResetDemo={handleResetDemo}
        isResetting={isResetting}
        showRoster={showRoster}
        onToggleRoster={() => setShowRoster((prev) => !prev)}
        activeView={activeView}
        onChangeView={handleChangeView}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* Main Operational Stage or In-App Documentation */}
      {activeView !== 'console' ? (
        <DocumentationView
          section={activeView}
          onNavigate={handleChangeView}
          onFocusVehicle={(assetId) => {
            handleChangeView('console');
            handleSelectVehicle(assetId);
          }}
        />
      ) : (
        <div className="flex-1 flex overflow-hidden relative">
          {/* Left Fleet Roster: docked on large screens, overlay drawer below */}
          {showRoster && (
            <>
              <div
                className="lg:hidden fixed inset-0 z-30 bg-black/30"
                onClick={() => setShowRoster(false)}
              />
              <div className="z-40 h-full flex shrink-0 absolute left-0 top-0 bottom-0 shadow-xl lg:static lg:z-20 lg:shadow-none">
                <FleetRoster
                  fleet={fleet}
                  selectedAssetId={selectedAssetId}
                  onSelectVehicle={handleSelectVehicle}
                />
              </div>
            </>
          )}

          {/* Center 2.5D Bengaluru Map */}
          <BengaluruMap25D
            fleet={fleet}
            hubs={hubs}
            destinations={destinations}
            selectedAssetId={selectedAssetId}
            polylines={currentPolylines}
            previewPolylines={routePreviews}
            onSelectVehicle={handleSelectVehicle}
            theme={theme}
          />

          {/* Right Vehicle Inspector (Responsive overlay drawer on small screens) */}
          {selectedAssetId && (
            <div className="z-30 h-full flex shrink-0 w-full sm:w-[340px] absolute right-0 top-0 shadow-xl sm:relative sm:shadow-none">
              <VehicleInspector
                assetId={selectedAssetId}
                detail={selectedDetail}
                telemetry={fleet[selectedAssetId]}
                onClose={() => {
                  setSelectedAssetId(null);
                  setSelectedDetail(null);
                }}
                onApproveReroute={handleApproveReroute}
                onPreviewHub={(hubId) => {
                  if (selectedAssetId) {
                    previewHubRef.current = hubId;
                    fetchVehicleDetail(selectedAssetId, hubId);
                  }
                }}
                onRescanJourney={async () => {
                  if (selectedAssetId) {
                    await fetchVehicleDetail(selectedAssetId, previewHubRef.current ?? undefined);
                  }
                }}
                isRerouting={isRerouting}
              />
            </div>
          )}
        </div>
      )}

      {/* Simulation Controls Slide-over */}
      <SimControlsDrawer
        autopilotEnabled={autopilotEnabled}
        onToggleAutopilot={handleToggleAutopilot}
        isOpen={simControlsOpen}
        onClose={() => setSimControlsOpen(false)}
        onResetDemo={handleResetDemo}
        isResetting={isResetting}
        onFocusVehicle={(assetId) => {
          handleChangeView('console');
          handleSelectVehicle(assetId);
        }}
      />
    </div>
  );
};

export default App;
