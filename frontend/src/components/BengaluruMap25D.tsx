import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';
import { Box, Crosshair, Layers, Users } from 'lucide-react';
import { EVTelemetry, ChargingHub, DeliverySpot, RoutePolylines } from '../types/telemetry';
import { sanitizeLatLng, toMaplibreLine, positionAlongPath, haversineKm, LatLng } from '../lib/geo';
import { Theme } from '../lib/theme';

const BASEMAP_STYLES: Record<Theme, string> = {
  light: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
};

type ViewMode = '2d' | '3d' | 'drone';

const VIEW_CAMERA: Record<ViewMode, { pitch: number; bearing: number; zoom: number }> = {
  '2d': { pitch: 0, bearing: 0, zoom: 11.9 },
  '3d': { pitch: 50, bearing: -12, zoom: 12.2 },
  drone: { pitch: 60, bearing: -12, zoom: 12.8 },
};

const VIEW_LABELS: Record<ViewMode, string> = {
  '2d': '2D',
  '3d': '3D',
  drone: 'Drone',
};

interface BengaluruMap25DProps {
  fleet: Record<string, EVTelemetry>;
  hubs: ChargingHub[];
  destinations?: DeliverySpot[];
  selectedAssetId: string | null;
  polylines: RoutePolylines | null;
  previewPolylines: Record<string, RoutePolylines>;
  onSelectVehicle: (assetId: string | null) => void;
  theme: Theme;
}

interface AnimatedVehicleState {
  startLng: number;
  startLat: number;
  startBearing: number;
  currentLng: number;
  currentLat: number;
  currentBearing: number;
  targetLng: number;
  targetLat: number;
  targetBearing: number;
  animStartMs: number;
  path: LatLng[] | null;
  statusColor: string;
  isSelected: boolean;
}

/**
 * Procedural 3D EV delivery van (forward = +Y, up = +Z, right = +X).
 * Clean white body with dark glass, wheels, lights, and a roof status beacon.
 */
function buildDeliveryVanMesh(): { group: THREE.Group; statusBeacon: THREE.Mesh } {
  const group = new THREE.Group();

  const whitePaint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.1 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xd9dde3, roughness: 0.5, metalness: 0.2 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.55, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2b3a52, roughness: 0.18, metalness: 0.55 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.3, metalness: 0.5 });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0xbfe3ff });
  const taillightMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x16a34a });

  const add = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  // Soft ground shadow footprint
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(2.6, 28),
    new THREE.MeshBasicMaterial({ color: 0x101013, transparent: true, opacity: 0.16, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(0.62, 1, 1);
  shadow.position.set(0, -0.2, 0.02);
  group.add(shadow);

  // Cargo box + roof cap
  add(new THREE.BoxGeometry(2.3, 3.3, 2.05), whitePaint, 0, -0.95, 1.62);
  add(new THREE.BoxGeometry(2.12, 3.05, 0.18), trimMat, 0, -0.95, 2.7);
  // Rear door seam
  add(new THREE.BoxGeometry(0.06, 0.06, 1.7), darkMat, 0, -2.62, 1.62);

  // Cabin + windshield + side glass
  add(new THREE.BoxGeometry(2.12, 1.75, 1.45), whitePaint, 0, 1.45, 1.28);
  const windshield = add(new THREE.BoxGeometry(1.86, 0.14, 0.78), glassMat, 0, 2.26, 1.62);
  windshield.rotation.x = -0.32;
  add(new THREE.BoxGeometry(0.08, 1.15, 0.62), glassMat, 1.06, 1.45, 1.66);
  add(new THREE.BoxGeometry(0.08, 1.15, 0.62), glassMat, -1.06, 1.45, 1.66);

  // Front bumper, grille, lights
  add(new THREE.BoxGeometry(2.18, 0.28, 0.42), darkMat, 0, 2.34, 0.72);
  add(new THREE.BoxGeometry(1.2, 0.12, 0.3), trimMat, 0, 2.38, 1.02);
  add(new THREE.BoxGeometry(0.52, 0.12, 0.24), headlightMat, 0.78, 2.36, 1.18);
  add(new THREE.BoxGeometry(0.52, 0.12, 0.24), headlightMat, -0.78, 2.36, 1.18);
  add(new THREE.BoxGeometry(0.34, 0.1, 0.52), taillightMat, 0.86, -2.6, 1.55);
  add(new THREE.BoxGeometry(0.34, 0.1, 0.52), taillightMat, -0.86, -2.6, 1.55);

  // Rocker panels + mirrors
  add(new THREE.BoxGeometry(0.07, 3.6, 0.34), trimMat, 1.14, -0.35, 0.66);
  add(new THREE.BoxGeometry(0.07, 3.6, 0.34), trimMat, -1.14, -0.35, 0.66);
  add(new THREE.BoxGeometry(0.26, 0.1, 0.2), darkMat, 1.32, 2.02, 1.82);
  add(new THREE.BoxGeometry(0.26, 0.1, 0.2), darkMat, -1.32, 2.02, 1.82);

  // Wheels
  const tireGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.3, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.32, 18);
  rimGeo.rotateZ(Math.PI / 2);
  for (const [wx, wy] of [
    [1.06, 1.55],
    [-1.06, 1.55],
    [1.06, -1.5],
    [-1.06, -1.5],
  ]) {
    add(tireGeo, tireMat, wx, wy, 0.52);
    add(rimGeo, rimMat, wx, wy, 0.52);
  }

  // Roof status beacon
  const statusBeacon = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.44, 0.16), beaconMat);
  statusBeacon.position.set(0, 0.35, 2.86);
  group.add(statusBeacon);

  return { group, statusBeacon };
}

/**
 * Compact 3D EV charging station: two DC fast-charger pedestals with screens
 * and cable holsters under a slim canopy.
 */
function buildChargingHubModel(): THREE.Group {
  const group = new THREE.Group();

  const padMat = new THREE.MeshStandardMaterial({ color: 0xb7bcc4, roughness: 0.85, metalness: 0.05 });
  const whitePaint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.55, metalness: 0.25 });
  const screenMat = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.2, metalness: 0.6 });
  const greenMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.45, metalness: 0.1 });

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  // Ground slab
  add(new THREE.BoxGeometry(2.5, 1.8, 0.12), padMat, 0, 0, 0.06);

  // Two DC fast-charger pedestals with screens, status bands, and cable holsters
  for (const px of [0.72, -0.72]) {
    add(new THREE.BoxGeometry(0.52, 0.38, 1.32), whitePaint, px, 0.18, 0.78);
    add(new THREE.BoxGeometry(0.36, 0.05, 0.42), screenMat, px, 0.38, 1.02);
    add(new THREE.BoxGeometry(0.42, 0.07, 0.12), greenMat, px, 0.38, 1.32);
    add(new THREE.BoxGeometry(0.09, 0.12, 0.5), darkMat, px + (px > 0 ? 0.3 : -0.3), 0.18, 0.92);
    add(new THREE.BoxGeometry(0.14, 0.1, 0.12), darkMat, px + (px > 0 ? 0.36 : -0.36), 0.18, 0.66);
  }

  // Slim canopy on two rear posts
  add(new THREE.BoxGeometry(0.12, 0.12, 2.05), darkMat, 1.02, -0.62, 1.05);
  add(new THREE.BoxGeometry(0.12, 0.12, 2.05), darkMat, -1.02, -0.62, 1.05);
  add(new THREE.BoxGeometry(2.35, 1.55, 0.12), whitePaint, 0, -0.05, 2.12);
  add(new THREE.BoxGeometry(2.35, 0.1, 0.16), greenMat, 0, 0.68, 2.12);

  return group;
}

/**
 * 3D delivery-dock model: platform, gate arch, parcels, and an accent flag.
 */
function buildDeliveryDockModel(): THREE.Group {
  const group = new THREE.Group();

  const padMat = new THREE.MeshStandardMaterial({ color: 0xb7bcc4, roughness: 0.85, metalness: 0.05 });
  const whitePaint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1 });
  const parcelMat = new THREE.MeshStandardMaterial({ color: 0xcbb28a, roughness: 0.8, metalness: 0.02 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.5, metalness: 0.1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.55, metalness: 0.25 });

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  // Platform + gate arch
  add(new THREE.BoxGeometry(3.7, 2.7, 0.18), padMat, 0, 0, 0.09);
  add(new THREE.BoxGeometry(0.28, 0.28, 2.25), whitePaint, 1.42, 0, 1.12);
  add(new THREE.BoxGeometry(0.28, 0.28, 2.25), whitePaint, -1.42, 0, 1.12);
  add(new THREE.BoxGeometry(3.25, 0.32, 0.32), whitePaint, 0, 0, 2.32);
  add(new THREE.BoxGeometry(1.5, 0.12, 0.34), accentMat, 0, 0, 2.34);

  // Parcels
  add(new THREE.BoxGeometry(0.85, 0.85, 0.72), parcelMat, -0.75, 0.55, 0.55);
  add(new THREE.BoxGeometry(0.62, 0.62, 0.52), parcelMat, 0.25, 0.72, 0.45);
  add(new THREE.BoxGeometry(0.5, 0.5, 0.42), parcelMat, -0.28, -0.5, 0.4);

  // Flag
  add(new THREE.BoxGeometry(0.07, 0.07, 2.9), darkMat, 1.95, -1.05, 1.45);
  add(new THREE.BoxGeometry(0.85, 0.05, 0.5), accentMat, 2.4, -1.05, 2.6);

  return group;
}

function createDestinationDockHTML(): string {
  return `
    <div style="display:flex; flex-direction:column; align-items:center; transform:translateY(-6px);">
      <div style="
        background:var(--ink);
        color:var(--canvas);
        border:1.5px solid var(--accent);
        border-radius:4px;
        padding:3px 8px;
        font-family:'Inter', sans-serif;
        font-size:10px;
        font-weight:700;
        display:flex;
        align-items:center;
        gap:5px;
        white-space:nowrap;
      ">
        <span style="display:inline-flex; align-items:center; justify-content:center; width:14px; height:14px; border-radius:3px; background:var(--accent); color:#FFFFFF; font-size:9px; font-weight:800;">D</span>
        <span>DELIVERY DOCK</span>
      </div>
      <div style="width:2px; height:8px; background:var(--accent);"></div>
      <div style="width:10px; height:10px; border-radius:2px; background:var(--accent); border:2px solid var(--surface);"></div>
    </div>
  `;
}

function createChargingStationHTML(hubId: string, name: string, ports: number, powerKw: number): string {
  return `
    <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer; transform:translateY(-8px);">
      <div style="
        background:var(--surface);
        color:var(--ink);
        border:1.5px solid var(--ok);
        border-radius:4px;
        padding:2px 5px;
        font-family:'Inter', sans-serif;
        font-size:9px;
        font-weight:700;
        display:flex;
        align-items:center;
        gap:4px;
        white-space:nowrap;
      ">
        <span style="display:inline-flex; align-items:center; justify-content:center; width:11px; height:11px; border-radius:2px; background:var(--ok); color:#FFFFFF; font-size:8px; font-weight:800;">EV</span>
        <span>${hubId}</span>
        <span style="color:var(--ink-3); font-family:'JetBrains Mono', monospace; font-size:8px;">${powerKw}kW · ${ports} free</span>
      </div>
      <div style="width:2px; height:6px; background:var(--ok);"></div>
      <div style="width:6px; height:6px; border-radius:50%; background:var(--ok); border:2px solid var(--surface);"></div>
    </div>
  `;
}

export const BengaluruMap25D: React.FC<BengaluruMap25DProps> = ({
  fleet,
  hubs,
  destinations = [],
  selectedAssetId,
  polylines,
  previewPolylines,
  onSelectVehicle,
  theme,
}) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const hubsRef = useRef<ChargingHub[]>(hubs);
  const destLngLatRef = useRef<[number, number] | null>(null);
  const vanHitPositionsRef = useRef<Record<string, { x: number; y: number }>>({});
  const onSelectRef = useRef(onSelectVehicle);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const fleetRef = useRef<Record<string, EVTelemetry>>(fleet);
  const vehicleLabelsRef = useRef<Record<string, maplibregl.Marker>>({});
  const hubMarkersRef = useRef<Record<string, maplibregl.Marker>>({});
  const deliverySpotMarkersRef = useRef<Record<string, maplibregl.Marker>>({});
  const destDockMarkerRef = useRef<maplibregl.Marker | null>(null);
  const animStatesRef = useRef<Record<string, AnimatedVehicleState>>({});
  const vanPrevPosRef = useRef<Record<string, { lat: number; lon: number }>>({});
  const selectedAssetRef = useRef<string | null>(selectedAssetId);

  const detourAnimFrameRef = useRef<number | null>(null);
  const lastDetourKeyRef = useRef<string>('');
  // Marching-ants flow along the charging branch (detour + continuation).
  const branchFlowRef = useRef<number | null>(null);

  const stopBranchFlow = () => {
    if (branchFlowRef.current !== null) {
      cancelAnimationFrame(branchFlowRef.current);
      branchFlowRef.current = null;
    }
  };

  const startBranchFlow = () => {
    const map = mapRef.current;
    if (!map || branchFlowRef.current !== null) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now();
    const tick = (t: number) => {
      // [2, 2] dash pattern repeats every 4 units; drift one unit per ~55 ms.
      const offset = -(((t - t0) / 55) % 4);
      try {
        map.setPaintProperty('layer-route-detour', 'line-dashoffset', offset as any);
        map.setPaintProperty('layer-route-continuation', 'line-dashoffset', offset as any);
      } catch {
        /* layers not ready yet */
      }
      branchFlowRef.current = requestAnimationFrame(tick);
    };
    branchFlowRef.current = requestAnimationFrame(tick);
  };

  // "⚡ Charge stop · auto-routed" badge pinned to the hub at the branch end.
  const journeyBadgeRef = useRef<maplibregl.Marker | null>(null);

  const removeJourneyBadge = () => {
    journeyBadgeRef.current?.remove();
    journeyBadgeRef.current = null;
  };

  const updateJourneyBadge = (detourCoords: [number, number][]) => {
    const map = mapRef.current;
    if (!map) return;
    if (detourCoords.length < 2) {
      removeJourneyBadge();
      return;
    }
    // Both the planned branch and the driven detour end at the charge hub.
    const at = detourCoords[detourCoords.length - 1];
    if (!journeyBadgeRef.current) {
      const el = document.createElement('div');
      el.className = 'vg-journey-badge';
      el.textContent = 'Charge stop';
      journeyBadgeRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([at[1], at[0]])
        .addTo(map);
    } else {
      journeyBadgeRef.current.setLngLat([at[1], at[0]]);
    }
  };

  const [viewMode, setViewMode] = useState<ViewMode>('3d');
  const viewModeRef = useRef<ViewMode>('3d');

  useEffect(() => {
    selectedAssetRef.current = selectedAssetId;
  }, [selectedAssetId]);

  useEffect(() => {
    hubsRef.current = hubs;
  }, [hubs]);

  useEffect(() => {
    fleetRef.current = fleet;
  }, [fleet]);

  useEffect(() => {
    onSelectRef.current = onSelectVehicle;
  }, [onSelectVehicle]);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  // Initialize MapLibre GL with Google-Maps-like Voyager style + Three.js 3D Vans Layer
  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: BASEMAP_STYLES[theme],
      center: [77.6100, 12.9550],
      zoom: 12.2,
      pitch: 45,
      bearing: -10,
      maxPitch: 65,
      minPitch: 0,
      antialias: true,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, showZoom: true }), 'top-right');

    // Independent Three.js Overlay Renderer (zero shared WebGL state with MapLibre)
    const vanMeshes: Record<
      string,
      { tiltGroup: THREE.Group; yawGroup: THREE.Group; statusBeacon: THREE.Mesh }
    > = {};
    let overlayAnimId: number | null = null;
    let overlayRenderer: THREE.WebGLRenderer | null = null;
    let overlayScene: THREE.Scene | null = null;
    let overlayCamera: THREE.OrthographicCamera | null = null;

    const createOverlayVanInstance = () => {
      const tiltGroup = new THREE.Group();
      const yawGroup = new THREE.Group();
      tiltGroup.add(yawGroup);

      const van = buildDeliveryVanMesh();
      yawGroup.add(van.group);
      return { tiltGroup, yawGroup, statusBeacon: van.statusBeacon };
    };

    // Static 3D POI models: charging hubs and the delivery dock
    const hubMeshes: Record<string, THREE.Group> = {};
    const dockMesh = buildDeliveryDockModel();
    dockMesh.visible = false;

    if (overlayCanvasRef.current) {
      const canvas = overlayCanvasRef.current;
      const w = mapContainer.current.clientWidth || 800;
      const h = mapContainer.current.clientHeight || 600;

      overlayRenderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
      });
      overlayRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      overlayRenderer.setSize(w, h, false);
      overlayRenderer.setClearColor(0x000000, 0);

      overlayScene = new THREE.Scene();
      overlayCamera = new THREE.OrthographicCamera(0, w, 0, -h, -500, 500);
      overlayScene.add(dockMesh);

      const ambient = new THREE.AmbientLight(0xffffff, 1.4);
      overlayScene.add(ambient);

      const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
      keyLight.position.set(120, 180, 250);
      overlayScene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.65);
      rimLight.position.set(-150, -100, 160);
      overlayScene.add(rimLight);

      const renderOverlay = () => {
        if (overlayRenderer && overlayScene && overlayCamera && mapRef.current && mapContainer.current) {
          const cw = mapContainer.current.clientWidth;
          const ch = mapContainer.current.clientHeight;
          if (cw > 0 && ch > 0) {
            if (canvas.width !== Math.floor(cw * Math.min(window.devicePixelRatio || 1, 2)) ||
                canvas.height !== Math.floor(ch * Math.min(window.devicePixelRatio || 1, 2))) {
              overlayRenderer.setSize(cw, ch, false);
              overlayCamera.right = cw;
              overlayCamera.bottom = -ch;
              overlayCamera.updateProjectionMatrix();
            }

            const currentZoom = mapRef.current.getZoom();
            const pitchRad = (mapRef.current.getPitch() * Math.PI) / 180;
            const mapBearing = mapRef.current.getBearing();
            // Shrink van neatly as user zooms in to street/drone level so it fits cleanly in-lane
            const pixelScale = Math.max(5.5, Math.min(12.5, 12.5 - (currentZoom - 12) * 1.6));

            const nowMs = performance.now();
            const activeSelected = selectedAssetRef.current;
            const anims = animStatesRef.current;

            Object.entries(anims).forEach(([assetId, anim]) => {
              const t = Math.min(1.0, (nowMs - anim.animStartMs) / 1000.0);
              if (anim.path) {
                const { point, bearing } = positionAlongPath(anim.path, t);
                anim.currentLat = point[0];
                anim.currentLng = point[1];
                anim.currentBearing = bearing;
              } else {
                anim.currentLng = anim.targetLng;
                anim.currentLat = anim.targetLat;
                anim.currentBearing = anim.targetBearing;
              }
              const labelMarker = vehicleLabelsRef.current[assetId];
              if (labelMarker) {
                labelMarker.setLngLat([anim.currentLng, anim.currentLat]);
              }

              if (!vanMeshes[assetId]) {
                const built = createOverlayVanInstance();
                vanMeshes[assetId] = built;
                overlayScene!.add(built.tiltGroup);
              }

              const { tiltGroup, yawGroup, statusBeacon } = vanMeshes[assetId];
              // Focus mode: hide other vans while one is selected
              const isVisible = !activeSelected || activeSelected === assetId;
              tiltGroup.visible = isVisible;

              (statusBeacon.material as THREE.MeshBasicMaterial).color.set(anim.statusColor);

              const screenPt = mapRef.current!.project([anim.currentLng, anim.currentLat]);
              if (isVisible) {
                vanHitPositionsRef.current[assetId] = { x: screenPt.x, y: screenPt.y };
              } else {
                delete vanHitPositionsRef.current[assetId];
                return;
              }
              const selectedBoost = anim.isSelected ? 1.15 : 1.0;
              const s = pixelScale * selectedBoost;

              tiltGroup.position.set(screenPt.x, -screenPt.y, 0);
              tiltGroup.scale.set(s, s, s);
              tiltGroup.rotation.set(-pitchRad, 0, 0);

              const relBearingRad = ((anim.currentBearing - mapBearing) * Math.PI) / 180;
              yawGroup.rotation.set(0, 0, -relBearingRad);
            });

            // Keep 3D charging-station models planted under their map pins
            hubsRef.current.forEach((hub) => {
              let mesh = hubMeshes[hub.hub_id];
              if (!mesh) {
                mesh = buildChargingHubModel();
                hubMeshes[hub.hub_id] = mesh;
                overlayScene!.add(mesh);
              }
              const hp = mapRef.current!.project([hub.longitude, hub.latitude]);
              const hs = pixelScale * 1.0;
              mesh.position.set(hp.x, -hp.y, 0);
              mesh.scale.set(hs, hs, hs);
              mesh.rotation.x = -pitchRad;
            });

            // Keep the 3D delivery-dock model at the selected vehicle's destination
            const dest = destLngLatRef.current;
            if (dest) {
              const dp = mapRef.current!.project(dest);
              const ds = pixelScale * 1.15;
              dockMesh.visible = true;
              dockMesh.position.set(dp.x, -dp.y, 0);
              dockMesh.scale.set(ds, ds, ds);
              dockMesh.rotation.x = -pitchRad;
            } else {
              dockMesh.visible = false;
            }

            overlayRenderer.render(overlayScene, overlayCamera);
          }
        }
        overlayAnimId = requestAnimationFrame(renderOverlay);
      };

      overlayAnimId = requestAnimationFrame(renderOverlay);
    }

    // Click-to-select: hit-test 3D van positions so clicking a van selects it
    const hitTestVan = (x: number, y: number): string | null => {
      let best: string | null = null;
      let bestDist = 36;
      Object.entries(vanHitPositionsRef.current).forEach(([assetId, pos]) => {
        const d = Math.hypot(pos.x - x, pos.y - y);
        if (d < bestDist) {
          bestDist = d;
          best = assetId;
        }
      });
      return best;
    };

    map.on('click', (e) => {
      const hit = hitTestVan(e.point.x, e.point.y);
      // Click a van to select it; click empty map space to deselect.
      onSelectRef.current(hit);
    });

    map.on('mousemove', (e) => {
      map.getCanvas().style.cursor = hitTestVan(e.point.x, e.point.y) ? 'pointer' : '';
    });

    map.on('load', () => {
      // Subtle 3D white building extrusions
      try {
        if (map.getSource('protomaps')) {
          map.addLayer({
            id: '3d-buildings',
            source: 'protomaps',
            'source-layer': 'buildings',
            type: 'fill-extrusion',
            minzoom: 13.5,
            paint: {
              'fill-extrusion-color': '#F8FAFC',
              'fill-extrusion-height': [
                'interpolate',
                ['linear'],
                ['zoom'],
                13.5,
                0,
                15.5,
                ['case', ['has', 'height'], ['get', 'height'], 14],
              ],
              'fill-extrusion-base': 0,
              'fill-extrusion-opacity': 0.55,
            },
          });
        }
      } catch (err) {
        console.warn('3D buildings skipped:', err);
      }

      const emptyGeoJSON = { type: 'FeatureCollection', features: [] };

      map.addSource('route-reachable', { type: 'geojson', data: emptyGeoJSON as any });
      map.addSource('route-shortfall', { type: 'geojson', data: emptyGeoJSON as any });
      map.addSource('route-detour', { type: 'geojson', data: emptyGeoJSON as any });
      map.addSource('route-continuation', { type: 'geojson', data: emptyGeoJSON as any });

      // Route casing + inner fill layers. Selected routes draw bold; at-risk
      // previews (charging branch shown before selection) draw thinner.
      const selWidth = (w: number) => ['case', ['get', 'selected'], w, w * 0.45] as any;
      const selOpacity = (o: number) => ['case', ['get', 'selected'], o, o * 0.6] as any;

      map.addLayer({
        id: 'layer-route-shortfall',
        type: 'line',
        source: 'route-shortfall',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#64748B',
          'line-width': selWidth(4),
          'line-dasharray': [2, 2],
          'line-opacity': selOpacity(0.85),
        },
      });

      map.addLayer({
        id: 'layer-route-reachable-casing',
        type: 'line',
        source: 'route-reachable',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1E40AF', 'line-width': selWidth(8), 'line-opacity': selOpacity(0.9) },
      });
      map.addLayer({
        id: 'layer-route-reachable',
        type: 'line',
        source: 'route-reachable',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#3B82F6', 'line-width': selWidth(5), 'line-opacity': selOpacity(1.0) },
      });

      map.addLayer({
        id: 'layer-route-continuation-casing',
        type: 'line',
        source: 'route-continuation',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#166534', 'line-width': selWidth(7), 'line-opacity': selOpacity(0.85) },
      });
      map.addLayer({
        id: 'layer-route-continuation',
        type: 'line',
        source: 'route-continuation',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#22C55E', 'line-width': selWidth(4.5), 'line-opacity': selOpacity(0.95), 'line-dasharray': [2, 2] },
      });

      map.addLayer({
        id: 'layer-route-detour-casing',
        type: 'line',
        source: 'route-detour',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#92400E', 'line-width': selWidth(8), 'line-opacity': selOpacity(0.9) },
      });
      map.addLayer({
        id: 'layer-route-detour',
        type: 'line',
        source: 'route-detour',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#F59E0B', 'line-width': selWidth(5), 'line-opacity': selOpacity(1.0), 'line-dasharray': [2, 2] },
      });

      // Routes added above basemap; 3D vans render cleanly in isolated overlay canvas
    });

    mapRef.current = map;

    return () => {
      if (overlayAnimId) cancelAnimationFrame(overlayAnimId);
      if (overlayRenderer) overlayRenderer.dispose();
      if (detourAnimFrameRef.current) cancelAnimationFrame(detourAnimFrameRef.current);
      if (branchFlowRef.current) cancelAnimationFrame(branchFlowRef.current);
      journeyBadgeRef.current?.remove();
      journeyBadgeRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [theme]);

  const changeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    const map = mapRef.current;
    // When a vehicle is selected the framing effect below re-frames the camera;
    // otherwise ease to the new perspective in place.
    if (!map || selectedAssetRef.current) return;
    const cam = VIEW_CAMERA[mode];
    map.easeTo({ pitch: cam.pitch, bearing: cam.bearing, duration: 500 });
  };

  const handleResetToFleetView = () => {
    onSelectVehicle(null);
    const map = mapRef.current;
    if (map) {
      const cam = VIEW_CAMERA[viewModeRef.current];
      map.flyTo({
        center: [77.6100, 12.9550],
        zoom: cam.zoom,
        pitch: cam.pitch,
        bearing: cam.bearing,
        duration: 500,
      });
    }
  };

  // Charging Hub Pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hubs.length === 0) return;

    hubs.forEach((hub) => {
      if (hubMarkersRef.current[hub.hub_id]) return;
      const hubPos = sanitizeLatLng(hub.latitude, hub.longitude);
      if (!hubPos) return;

      const el = document.createElement('div');
      el.className = 'hub-marker select-none';
      el.innerHTML = createChargingStationHTML(hub.hub_id, hub.name, hub.available_ports, hub.max_power_kw);

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([hubPos[1], hubPos[0]])
        .addTo(map);

      hubMarkersRef.current[hub.hub_id] = marker;
    });
  }, [hubs]);

  // Permanent Delivery Spot Pins (always visible)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || destinations.length === 0) return;

    destinations.forEach((spot) => {
      if (deliverySpotMarkersRef.current[spot.name]) return;
      const pos = sanitizeLatLng(spot.latitude, spot.longitude);
      if (!pos) return;

      const el = document.createElement('div');
      el.className = 'delivery-spot-marker select-none';
      el.style.pointerEvents = 'none';
      el.innerHTML = `
        <div style="display:flex;align-items:center;gap:4px;padding:2px 6px;border-radius:3px;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink-2);font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:600;white-space:nowrap;">
          <span style="display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;border-radius:2px;background:var(--surface-2);color:var(--ink);font-size:8px;">D</span>
          <span>${spot.name}</span>
        </div>
      `;

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([pos[1], pos[0]])
        .addTo(map);

      deliverySpotMarkersRef.current[spot.name] = marker;
    });
  }, [destinations]);

  // Update Vehicle Animation Targets & Upright Clickable Label Badges
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    Object.entries(fleet).forEach(([assetId, telemetry]) => {
      const loc = telemetry.location;
      const sanitized = loc ? sanitizeLatLng(loc.latitude, loc.longitude) : null;
      if (!sanitized) return;

      const [targetLat, targetLng] = sanitized;
      // Heading source of truth: the actual direction of travel. heading_deg is
      // used only when it agrees with the motion; a pipeline race that flips it
      // can never make a van render backwards again.
      let targetBearing = Number.isFinite(loc!.heading_deg) ? loc!.heading_deg || 0 : 0;
      const prevPos = vanPrevPosRef.current[assetId];
      if (prevPos) {
        const dLat = targetLat - prevPos.lat;
        const dLng = targetLng - prevPos.lon;
        const movedM = Math.hypot(dLat * 111000, dLng * 98000);
        if (movedM > 2) {
          const phi1 = (prevPos.lat * Math.PI) / 180;
          const phi2 = (targetLat * Math.PI) / 180;
          const dLam = (dLng * Math.PI) / 180;
          const y = Math.sin(dLam) * Math.cos(phi2);
          const x =
            Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
          const motionBearing = (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
          const disagree = ((targetBearing - motionBearing + 540) % 360) - 180;
          if (Math.abs(disagree) > 120) {
            targetBearing = motionBearing;
          }
        }
      }
      vanPrevPosRef.current[assetId] = { lat: targetLat, lon: targetLng };

      const isSelected = selectedAssetId === assetId;
      const isCharging = telemetry.charging?.is_charging || telemetry.fleet_state === 'CHARGING';
      const isCritical = telemetry.fleet_state?.startsWith('CRITICAL');
      const isWatch = telemetry.fleet_state === 'WATCH' || telemetry.fleet_state === 'REROUTING';

      const statusColor = isCritical
        ? '#DC2626'
        : isWatch
        ? '#D97706'
        : isCharging
        ? '#16A34A'
        : '#16A34A';

      if (!animStatesRef.current[assetId]) {
        animStatesRef.current[assetId] = {
          startLng: targetLng,
          startLat: targetLat,
          startBearing: targetBearing,
          currentLng: targetLng,
          currentLat: targetLat,
          currentBearing: targetBearing,
          targetLng,
          targetLat,
          targetBearing,
          animStartMs: performance.now(),
          path: null,
          statusColor,
          isSelected,
        };
      } else {
        const st = animStatesRef.current[assetId];
        if (st.targetLng !== targetLng || st.targetLat !== targetLat) {
          // Only animate when the update includes every traversed vertex and
          // starts at the preceding telemetry sample. Otherwise snap rather
          // than inventing a straight line across a block.
          const rawPath = loc?.traversed_path;
          const path = Array.isArray(rawPath) && rawPath.length >= 2
            ? rawPath.map(p => Array.isArray(p) && p.length === 2 ? sanitizeLatLng(p[0], p[1]) : null)
            : [];
          const valid = path.length >= 2 && path.every((p): p is LatLng => p !== null)
            && haversineKm(path[0]!, [st.targetLat, st.targetLng]) < 0.002
            && haversineKm(path[path.length - 1]!, [targetLat, targetLng]) < 0.002;
          st.path = valid ? path as LatLng[] : null;
          st.startLat = valid ? path[0]![0] : targetLat;
          st.startLng = valid ? path[0]![1] : targetLng;
          st.currentLat = st.startLat;
          st.currentLng = st.startLng;
          st.startBearing = st.currentBearing;
          st.targetLng = targetLng;
          st.targetLat = targetLat;
          st.animStartMs = performance.now();
        }
        // Bearing must refresh even when the position is unchanged (a frozen
        // heading renders the van backwards after mission chains).
        st.targetBearing = targetBearing;
        st.statusColor = statusColor;
        st.isSelected = isSelected;
      }

      let labelMarker = vehicleLabelsRef.current[assetId];
      if (!labelMarker) {
        const el = document.createElement('div');
        el.className = 'vehicle-label-marker cursor-pointer select-none';
        el.onclick = () => onSelectVehicle(assetId);

        labelMarker = new maplibregl.Marker({
          element: el,
          anchor: 'bottom',
          offset: [0, -24],
        })
          .setLngLat([targetLng, targetLat])
          .addTo(map);

        vehicleLabelsRef.current[assetId] = labelMarker;
      }

      const el = labelMarker.getElement();
      el.style.display = selectedAssetId && selectedAssetId !== assetId ? 'none' : 'block';

      const soc = (telemetry.battery?.state_of_charge_pct ?? 0).toFixed(0);
      const stateText = isCritical
        ? 'Needs Charge'
        : isWatch
        ? 'Low / Watch'
        : isCharging
        ? 'Charging'
        : 'On Route';

      el.innerHTML = `
        <div style="
          background:${isSelected ? 'var(--ink)' : 'var(--surface)'};
          color:${isSelected ? 'var(--canvas)' : 'var(--ink)'};
          border:1.5px solid ${statusColor};
          border-radius:4px;
          padding:2px 7px;
          font-family:'JetBrains Mono', monospace;
          font-size:10px;
          font-weight:700;
          display:flex;
          align-items:center;
          gap:5px;
          white-space:nowrap;
        ">
          <span style="width:7px; height:7px; border-radius:50%; background:${statusColor}; display:inline-block;"></span>
          <span>${assetId}</span>
          <span style="color:${isSelected ? 'var(--accent)' : 'var(--accent)'};">${soc}%</span>
          ${isSelected ? `<span style="font-family:'Inter', sans-serif; font-size:9px; color:var(--ink-2); font-weight:500;">· ${stateText}</span>` : ''}
        </div>
      `;
    });
  }, [fleet, selectedAssetId, onSelectVehicle]);

  // Smooth Camera FlyTo + 60 FPS Drone Chase Camera when selecting a vehicle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedAssetId) return;

    const cam = VIEW_CAMERA[viewMode];
    const selectedVehicle = fleetRef.current[selectedAssetId];
    const selectedLoc = selectedVehicle?.location
      ? sanitizeLatLng(selectedVehicle.location.latitude, selectedVehicle.location.longitude)
      : null;
    if (selectedLoc) {
      map.flyTo({
        center: [selectedLoc[1], selectedLoc[0]],
        zoom: viewMode === 'drone' ? 16.0 : viewMode === '3d' ? 15.0 : 14.5,
        pitch: viewMode === 'drone' ? 62 : cam.pitch,
        bearing: viewMode === 'drone' ? selectedVehicle.location.heading_deg || 0 : cam.bearing,
        duration: 600,
      });
    }

    if (viewMode !== 'drone') return;

    let droneFrameId: number | null = null;
    let droneActive = false;
    const startDelay = window.setTimeout(() => {
      droneActive = true;
    }, 650);

    const trackDrone = () => {
      if (droneActive && viewModeRef.current === 'drone' && selectedAssetRef.current === selectedAssetId) {
        const anim = animStatesRef.current[selectedAssetId];
        if (anim && mapRef.current) {
          // Smoothly chase right behind the 3D van
          const curBear = mapRef.current.getBearing();
          const diffB = ((anim.currentBearing - curBear + 540) % 360) - 180;
          mapRef.current.jumpTo({
            center: [anim.currentLng, anim.currentLat],
            bearing: curBear + diffB * 0.06,
            pitch: 62,
          });
        }
      }
      droneFrameId = requestAnimationFrame(trackDrone);
    };

    droneFrameId = requestAnimationFrame(trackDrone);

    return () => {
      window.clearTimeout(startDelay);
      if (droneFrameId) cancelAnimationFrame(droneFrameId);
    };
  }, [selectedAssetId, viewMode]);

  // Update Route Polylines & Growing Detour Animation
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const emptyGeoJSON = { type: 'FeatureCollection', features: [] };

    const setLayerData = (
      sourceId: string,
      features: { coordinates: [number, number][]; selected: boolean }[],
    ) => {
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (!source) return;

      const geoFeatures = features
        .filter((f) => f.coordinates && f.coordinates.length >= 2)
        .map((f) => ({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: toMaplibreLine(f.coordinates) },
          properties: { selected: f.selected },
        }));

      if (geoFeatures.length === 0) {
        source.setData(emptyGeoJSON as any);
        return;
      }
      source.setData({ type: 'FeatureCollection', features: geoFeatures } as any);
    };

    // Selected vehicle draws bold; at-risk vehicles preview their charging
    // branch (thin) before selection. While something is selected, only that
    // vehicle's route is shown.
    const layerFeatures = (segment: keyof RoutePolylines) => {
      const features: { coordinates: [number, number][]; selected: boolean }[] = [];
      if (selectedAssetId && polylines && polylines[segment]?.coordinates?.length >= 2) {
        features.push({ coordinates: polylines[segment].coordinates as [number, number][], selected: true });
        return features;
      }
      Object.entries(previewPolylines || {}).forEach(([assetId, preview]) => {
        const seg = preview[segment];
        if (seg?.coordinates?.length >= 2) {
          features.push({ coordinates: seg.coordinates as [number, number][], selected: false });
        }
      });
      return features;
    };

    if (!selectedAssetId || !polylines) {
      // No selection: still preview charging branches for at-risk vehicles.
      setLayerData('route-reachable', layerFeatures('reachable'));
      setLayerData('route-shortfall', layerFeatures('shortfall'));
      setLayerData('route-detour', layerFeatures('detour'));
      setLayerData('route-continuation', layerFeatures('continuation'));
      lastDetourKeyRef.current = '';
      if (detourAnimFrameRef.current) cancelAnimationFrame(detourAnimFrameRef.current);
      const previewHasBranch = Object.values(previewPolylines ?? {}).some(
        (p) => (p?.detour?.coordinates?.length ?? 0) >= 2 || (p?.continuation?.coordinates?.length ?? 0) >= 2,
      );
      if (previewHasBranch) {
        startBranchFlow();
      } else {
        stopBranchFlow();
      }
      removeJourneyBadge();
      if (destDockMarkerRef.current) {
        destDockMarkerRef.current.remove();
        destDockMarkerRef.current = null;
      }
      destLngLatRef.current = null;
      return;
    }

    // Place Delivery Docking Station marker at the TRUE journey end: the end of
    // the shortfall leg (dock beyond the range split) or the continuation (hub ->
    // dock) or, when the whole route is reachable, the end of the reachable leg.
    // Never the range-split point itself.
    const endOf = (seg?: { coordinates?: [number, number][] }) =>
      seg?.coordinates && seg.coordinates.length > 0
        ? seg.coordinates[seg.coordinates.length - 1]
        : null;
    const destEnd = endOf(polylines.shortfall) || endOf(polylines.continuation) || endOf(polylines.reachable);
    if (destEnd) {
      const destPt = sanitizeLatLng(destEnd[0], destEnd[1]);
      if (destPt) {
        destLngLatRef.current = [destPt[1], destPt[0]];
        if (!destDockMarkerRef.current) {
          const dockEl = document.createElement('div');
          dockEl.className = 'dest-dock-marker select-none';
          dockEl.innerHTML = createDestinationDockHTML();
          destDockMarkerRef.current = new maplibregl.Marker({ element: dockEl, anchor: 'bottom' })
            .setLngLat([destPt[1], destPt[0]])
            .addTo(map);
        } else {
          destDockMarkerRef.current.setLngLat([destPt[1], destPt[0]]);
        }
      }
    } else {
      // No known dock end (e.g. mid-reroute with no onward leg yet): remove the
      // marker instead of leaving it stale at its previous position.
      if (destDockMarkerRef.current) {
        destDockMarkerRef.current.remove();
        destDockMarkerRef.current = null;
      }
      destLngLatRef.current = null;
    }

    setLayerData('route-reachable', layerFeatures('reachable'));
    setLayerData('route-shortfall', layerFeatures('shortfall'));
    setLayerData('route-continuation', layerFeatures('continuation'));

    const detourCoords = polylines.detour?.coordinates || [];
    const contCoords = polylines.continuation?.coordinates || [];
    updateJourneyBadge(detourCoords);
    if (detourCoords.length < 2) {
      setLayerData('route-detour', layerFeatures('detour'));
      lastDetourKeyRef.current = '';
      if (detourAnimFrameRef.current) {
        cancelAnimationFrame(detourAnimFrameRef.current);
        detourAnimFrameRef.current = null;
      }
      if (contCoords.length >= 2) {
        startBranchFlow();
      } else {
        stopBranchFlow();
      }
      return;
    }

    // The charging branch flows (marching ants) while it is on screen.
    startBranchFlow();

    // Key the growth animation strictly by the charging hub endpoint, NOT the
    // vehicle's moving coordinate. This prevents the animation from restarting
    // every second as the vehicle drives along the detour.
    const detourEnd = detourCoords[detourCoords.length - 1];
    const currentDetourKey = detourEnd
      ? `${selectedAssetId}:${detourEnd[0].toFixed(4)},${detourEnd[1].toFixed(4)}`
      : `${selectedAssetId}:active`;

    if (currentDetourKey !== lastDetourKeyRef.current) {
      lastDetourKeyRef.current = currentDetourKey;
      if (detourAnimFrameRef.current) cancelAnimationFrame(detourAnimFrameRef.current);

      const startTime = performance.now();
      const durationMs = 1100;
      const maplibreDetour = toMaplibreLine(detourCoords);
      if (maplibreDetour.length < 2) return;

      const animatePathGrowth = (currentTime: number) => {
        const progress = Math.min(1.0, (currentTime - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        const totalSegments = maplibreDetour.length - 1;
        const targetProgress = eased * totalSegments;
        const fullIndex = Math.min(Math.floor(targetProgress), totalSegments - 1);
        const segmentFrac = targetProgress - fullIndex;

        const currentSlice = maplibreDetour.slice(0, fullIndex + 1);
        const p1 = maplibreDetour[fullIndex];
        const p2 = maplibreDetour[fullIndex + 1];
        if (p1 && p2) {
          currentSlice.push([
            p1[0] + (p2[0] - p1[0]) * segmentFrac,
            p1[1] + (p2[1] - p1[1]) * segmentFrac,
          ]);
        }

        const detourSource = map.getSource('route-detour') as maplibregl.GeoJSONSource | undefined;
        if (detourSource) {
          detourSource.setData({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: currentSlice },
                properties: { selected: true },
              },
            ],
          } as any);
        }

        if (progress < 1.0) {
          detourAnimFrameRef.current = requestAnimationFrame(animatePathGrowth);
        } else {
          detourAnimFrameRef.current = null;
        }
      };

      detourAnimFrameRef.current = requestAnimationFrame(animatePathGrowth);
    } else if (!detourAnimFrameRef.current) {
      // While driving along an existing detour, simply update the line coordinates
      // directly so the road path trims smoothly behind the vehicle without animation restarting.
      setLayerData('route-detour', layerFeatures('detour'));
    }
  }, [selectedAssetId, polylines, previewPolylines]);

  return (
    <div className="flex-1 relative h-full w-full bg-canvas">
      <div ref={mapContainer} className="absolute inset-0 w-full h-full" />
      <canvas ref={overlayCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />

      {/* Top-Left Map Controls: camera view modes + fleet reset */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 bg-surface border border-line rounded p-1 select-none">
        <div className="flex items-center bg-surface-2 rounded-[3px] p-0.5">
          {(['2d', '3d', 'drone'] as ViewMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => changeViewMode(mode)}
              title={
                mode === '2d'
                  ? 'Flat top-down map'
                  : mode === '3d'
                  ? 'Tilted city view with buildings'
                  : 'Chase camera following the selected van'
              }
              className={`h-7 px-2.5 text-[11px] font-semibold rounded-[2px] flex items-center space-x-1.5 transition-colors ${
                viewMode === mode ? 'bg-ink text-canvas' : 'text-ink-2 hover:text-ink'
              }`}
            >
              {mode === '2d' && <Layers className="w-3.5 h-3.5" />}
              {mode === '3d' && <Box className="w-3.5 h-3.5" />}
              {mode === 'drone' && <Crosshair className="w-3.5 h-3.5" />}
              <span>{VIEW_LABELS[mode]}</span>
            </button>
          ))}
        </div>

        {selectedAssetId && (
          <button
            onClick={handleResetToFleetView}
            className="h-7 px-3 text-[11px] font-semibold rounded-[3px] bg-ink text-canvas hover:opacity-90 flex items-center space-x-1.5 transition-opacity"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Show All Vans</span>
          </button>
        )}
      </div>

      {/* Route legend (hidden on small screens to leave room for the map) */}
      {selectedAssetId && polylines && (
        <div className="absolute bottom-4 left-4 hidden sm:block bg-surface border border-line rounded p-2.5 text-[11px] space-y-1.5 select-none z-10">
          <div className="font-semibold text-ink text-[10px] uppercase tracking-[0.08em] mb-1">
            Trip Route Guide
          </div>
          <div className="flex items-center space-x-2">
            <span className="w-4 h-1.5 rounded-full bg-[#2563EB]" />
            <span className="text-ink-2">Can Reach on Current Battery</span>
          </div>
          {polylines.shortfall?.coordinates?.length > 1 && (
            <div className="flex items-center space-x-2">
              <span className="w-4 h-1 border-t-2 border-dashed border-ink-3" />
              <span className="text-ink-3">Battery Runs Out Before Here</span>
            </div>
          )}
          {polylines.detour?.coordinates?.length > 1 && (
            <div className="flex items-center space-x-2">
              <span className="w-4 h-1.5 rounded-full bg-[#D97706]" />
              <span className="text-ink-2">Charging Branch (animated)</span>
            </div>
          )}
          {polylines.continuation?.coordinates?.length > 1 && (
            <div className="flex items-center space-x-2">
              <span className="w-4 h-1.5 rounded-full bg-[#16A34A]" />
              <span className="text-ink-2">After Charging to Destination</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
