import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Box, Crosshair, Layers, Users } from 'lucide-react';
import { EVTelemetry, ChargingHub, RoutePolylines } from '../types/telemetry';
import { sanitizeLatLng, toMaplibreLine } from '../lib/geo';

interface BengaluruMap25DProps {
  fleet: Record<string, EVTelemetry>;
  hubs: ChargingHub[];
  selectedAssetId: string | null;
  polylines: RoutePolylines | null;
  onSelectVehicle: (assetId: string | null) => void;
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
  statusColor: string;
  isSelected: boolean;
}

/**
 * Build a sleek, aerodynamic 3D White EV Delivery Van mesh in Three.js.
 * Forward is -Y, Up is +Z, Right is +X (all positive scale, zero backface culling inversion).
 */
function build3DWhiteVanMesh(): { group: THREE.Group; statusBeacon: THREE.Mesh } {
  const group = new THREE.Group();

  const whitePaint = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.18,
    metalness: 0.15,
  });
  const roofTrimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.3,
    metalness: 0.2,
  });
  const darkTrim = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.65,
    metalness: 0.25,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.06,
    metalness: 0.85,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.85,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.25,
    metalness: 0.8,
  });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const taillightMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x16a34a });

  // Soft ground shadow footprint
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.7, 5.6),
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    })
  );
  shadow.position.set(0, 0, 0.03);
  group.add(shadow);

  // Sleek aerodynamic side profile extruded along X (front = -Y, rear = +Y, up = +Z)
  const profile = new THREE.Shape();
  profile.moveTo(-2.45, 0.42); // Front bumper bottom (-Y)
  profile.lineTo(-2.5, 0.95);  // Front nose
  profile.quadraticCurveTo(-2.35, 1.32, -1.95, 1.42); // Sloped hood
  profile.lineTo(-1.15, 2.25); // Sleek angled windshield
  profile.quadraticCurveTo(-0.85, 2.42, -0.3, 2.44);  // Curved cab roof transition
  profile.lineTo(2.15, 2.42);  // Long cargo roofline
  profile.quadraticCurveTo(2.42, 2.38, 2.45, 2.1);    // Rounded rear roof edge
  profile.lineTo(2.48, 0.42);  // Rear tail (+Y)
  profile.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(profile, {
    depth: 1.76,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 4,
    curveSegments: 10,
  });
  // Rotate so shape X -> world Y (front -Y, rear +Y), shape Y -> world Z (up), extrude Z -> world X
  bodyGeo.translate(0, 0, -0.88);
  bodyGeo.rotateY(Math.PI / 2);
  bodyGeo.rotateZ(Math.PI / 2);

  const bodyMesh = new THREE.Mesh(bodyGeo, whitePaint);
  group.add(bodyMesh);

  // Dark lower rocker skirt & bumpers
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.06, 5.12, 0.26), darkTrim);
  skirt.position.set(0, 0, 0.38);
  group.add(skirt);

  // Flush panoramic front windshield (-Y)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.98, 0.12), glassMat);
  windshield.position.set(0, -1.56, 1.84);
  windshield.rotation.x = 0.8;
  group.add(windshield);

  // Flush dark cabin side windows
  const sideWinGeo = new THREE.BoxGeometry(2.03, 0.88, 0.56);
  const sideWin = new THREE.Mesh(sideWinGeo, glassMat);
  sideWin.position.set(0, -1.35, 1.72);
  group.add(sideWin);

  // Subtle side cargo crease accent
  const cargoAccent = new THREE.Mesh(new THREE.BoxGeometry(2.02, 2.45, 0.08), roofTrimMat);
  cargoAccent.position.set(0, 0.72, 1.45);
  group.add(cargoAccent);

  // Front LED DRL light bar + cyan EV accent (-Y nose)
  const drlBar = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.08, 0.14), headlightMat);
  drlBar.position.set(0, -2.58, 0.88);
  group.add(drlBar);

  const evBadge = new THREE.Mesh(
    new THREE.BoxGeometry(0.45, 0.1, 0.18),
    new THREE.MeshBasicMaterial({ color: 0x2563eb })
  );
  evBadge.position.set(0, -2.59, 0.88);
  group.add(evBadge);

  // Rear full-width LED taillight bar (+Y tail)
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.08, 0.16), taillightMat);
  tailBar.position.set(0, 2.58, 1.08);
  group.add(tailBar);

  // 4 Wheels + Silver Alloy Rims
  const wheelCoords: [number, number][] = [
    [-0.98, -1.48],
    [0.98, -1.48],
    [-0.98, 1.48],
    [0.98, 1.48],
  ];
  const tireGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 20);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.28, 16);
  rimGeo.rotateZ(Math.PI / 2);

  wheelCoords.forEach(([wx, wy]) => {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(wx, wy, 0.4);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, wy, 0.4);
    group.add(tire, rim);
  });

  // Sleek roof-mounted status light bar
  const statusBeacon = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.42, 0.14), beaconMat);
  statusBeacon.position.set(0, 0.3, 2.54);
  group.add(statusBeacon);

  return { group, statusBeacon };
}

function createDestinationDockHTML(): string {
  return `
    <div style="display:flex; flex-direction:column; align-items:center; transform:translateY(-6px);">
      <div style="
        background:#0F172A;
        color:#FFFFFF;
        border:1.5px solid #2563EB;
        border-radius:6px;
        padding:3px 8px;
        font-family:'Plus Jakarta Sans', sans-serif;
        font-size:10px;
        font-weight:700;
        display:flex;
        align-items:center;
        gap:5px;
        white-space:nowrap;
        box-shadow:0 2px 6px rgba(15,23,42,0.28);
      ">
        <span style="display:inline-flex; align-items:center; justify-content:center; width:14px; height:14px; border-radius:4px; background:#2563EB; color:#FFFFFF; font-size:9px; font-weight:800;">D</span>
        <span>DELIVERY DOCK</span>
      </div>
      <div style="width:2px; height:8px; background:#2563EB;"></div>
      <div style="width:10px; height:10px; border-radius:2px; background:#2563EB; border:2px solid #FFFFFF; box-shadow:0 1px 3px rgba(0,0,0,0.3);"></div>
    </div>
  `;
}

function createChargingStationHTML(hubId: string, name: string, ports: number, powerKw: number): string {
  return `
    <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer; transform:translateY(-10px);">
      <div style="
        background:#FFFFFF;
        color:#0F172A;
        border:1.5px solid #16A34A;
        border-radius:6px;
        padding:3px 7px;
        font-family:'Plus Jakarta Sans', sans-serif;
        font-size:10px;
        font-weight:700;
        display:flex;
        align-items:center;
        gap:5px;
        white-space:nowrap;
        box-shadow:0 2px 6px rgba(15,23,42,0.18);
      ">
        <span style="display:inline-flex; align-items:center; justify-content:center; width:14px; height:14px; border-radius:4px; background:#16A34A; color:#FFFFFF; font-size:9px; font-weight:800;">EV</span>
        <span>${hubId}</span>
        <span style="color:#64748B; font-family:'JetBrains Mono', monospace; font-size:9px;">${powerKw}kW · ${ports} free</span>
      </div>
      <div style="width:2px; height:8px; background:#16A34A;"></div>
      <div style="width:8px; height:8px; border-radius:50%; background:#16A34A; border:2px solid #FFFFFF; box-shadow:0 1px 3px rgba(0,0,0,0.3);"></div>
    </div>
  `;
}

export const BengaluruMap25D: React.FC<BengaluruMap25DProps> = ({
  fleet,
  hubs,
  selectedAssetId,
  polylines,
  onSelectVehicle,
}) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const vehicleLabelsRef = useRef<Record<string, maplibregl.Marker>>({});
  const hubMarkersRef = useRef<Record<string, maplibregl.Marker>>({});
  const destDockMarkerRef = useRef<maplibregl.Marker | null>(null);
  const animStatesRef = useRef<Record<string, AnimatedVehicleState>>({});
  const selectedAssetRef = useRef<string | null>(selectedAssetId);

  const detourAnimFrameRef = useRef<number | null>(null);
  const lastDetourKeyRef = useRef<string>('');

  const [is25D, setIs25D] = useState<boolean>(true);
  const [droneMode, setDroneMode] = useState<boolean>(true);
  const droneModeRef = useRef<boolean>(true);

  useEffect(() => {
    selectedAssetRef.current = selectedAssetId;
  }, [selectedAssetId]);

  useEffect(() => {
    droneModeRef.current = droneMode;
  }, [droneMode]);

  // Initialize MapLibre GL with Google-Maps-like Voyager style + Three.js 3D Vans Layer
  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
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
      { tiltGroup: THREE.Group; yawGroup: THREE.Group; statusBeacon: THREE.Mesh; isGltf: boolean }
    > = {};
    let templateVanScene: THREE.Group | null = null;
    let overlayAnimId: number | null = null;
    let overlayRenderer: THREE.WebGLRenderer | null = null;
    let overlayScene: THREE.Scene | null = null;
    let overlayCamera: THREE.OrthographicCamera | null = null;

    const createOverlayVanInstance = (useGltf: boolean) => {
      const tiltGroup = new THREE.Group();
      const yawGroup = new THREE.Group();
      tiltGroup.add(yawGroup);

      if (useGltf && templateVanScene) {
        const alignGroup = new THREE.Group();
        const model = templateVanScene.clone();
        // CesiumMilkTruck.glb: +Y is Up, +X is Forward.
        // 1) Rotate X +90deg -> +Y Up maps to +Z Up, +X Forward stays +X.
        model.rotation.set(Math.PI / 2, 0, 0);
        model.scale.set(1.15, 1.15, 1.15);
        alignGroup.add(model);
        // 2) Rotate Z 180deg (turned 90deg from previous) so model forward aligns with +Y (top of screen = relBearing 0).
        alignGroup.rotation.set(0, 0, Math.PI);
        yawGroup.add(alignGroup);

        const beacon = new THREE.Mesh(
          new THREE.CylinderGeometry(0.55, 0.55, 0.14, 20),
          new THREE.MeshBasicMaterial({ color: 0x16a34a })
        );
        beacon.rotation.x = Math.PI / 2;
        beacon.position.set(0, 0, 3.15);
        yawGroup.add(beacon);

        return { tiltGroup, yawGroup, statusBeacon: beacon, isGltf: true };
      }

      const fallback = build3DWhiteVanMesh();
      // Procedural fallback has forward = -Y; rotate Z 180deg so forward = +Y
      fallback.group.rotation.z = Math.PI;
      yawGroup.add(fallback.group);
      return { tiltGroup, yawGroup, statusBeacon: fallback.statusBeacon, isGltf: false };
    };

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

      const ambient = new THREE.AmbientLight(0xffffff, 1.4);
      overlayScene.add(ambient);

      const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
      keyLight.position.set(120, 180, 250);
      overlayScene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.65);
      rimLight.position.set(-150, -100, 160);
      overlayScene.add(rimLight);

      const loader = new GLTFLoader();
      loader.load(
        '/models/ev_van.glb',
        (gltf) => {
          templateVanScene = gltf.scene;
        },
        undefined,
        (err) => {
          console.warn('Could not load /models/ev_van.glb, using procedural mesh:', err);
        }
      );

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
              anim.currentLng = anim.startLng + (anim.targetLng - anim.startLng) * t;
              anim.currentLat = anim.startLat + (anim.targetLat - anim.startLat) * t;

              const diffBearing = ((anim.targetBearing - anim.startBearing + 540) % 360) - 180;
              anim.currentBearing = anim.startBearing + diffBearing * t;

              const labelMarker = vehicleLabelsRef.current[assetId];
              if (labelMarker) {
                labelMarker.setLngLat([anim.currentLng, anim.currentLat]);
              }

              if (!vanMeshes[assetId]) {
                const built = createOverlayVanInstance(Boolean(templateVanScene));
                vanMeshes[assetId] = built;
                overlayScene!.add(built.tiltGroup);
              } else if (!vanMeshes[assetId].isGltf && templateVanScene) {
                overlayScene!.remove(vanMeshes[assetId].tiltGroup);
                const upgraded = createOverlayVanInstance(true);
                vanMeshes[assetId] = upgraded;
                overlayScene!.add(upgraded.tiltGroup);
              }

              const { tiltGroup, yawGroup, statusBeacon } = vanMeshes[assetId];
              if (activeSelected && activeSelected !== assetId) {
                tiltGroup.visible = false;
                return;
              }
              tiltGroup.visible = true;

              (statusBeacon.material as THREE.MeshBasicMaterial).color.set(anim.statusColor);

              const screenPt = mapRef.current!.project([anim.currentLng, anim.currentLat]);
              const selectedBoost = anim.isSelected ? 1.15 : 1.0;
              const s = pixelScale * selectedBoost;

              tiltGroup.position.set(screenPt.x, -screenPt.y, 0);
              tiltGroup.scale.set(s, s, s);
              tiltGroup.rotation.set(-pitchRad, 0, 0);

              const relBearingRad = ((anim.currentBearing - mapBearing) * Math.PI) / 180;
              yawGroup.rotation.set(0, 0, -relBearingRad);
            });

            overlayRenderer.render(overlayScene, overlayCamera);
          }
        }
        overlayAnimId = requestAnimationFrame(renderOverlay);
      };

      overlayAnimId = requestAnimationFrame(renderOverlay);
    }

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

      // Google-Maps-style route casing + inner fill layers
      map.addLayer({
        id: 'layer-route-shortfall',
        type: 'line',
        source: 'route-shortfall',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#64748B',
          'line-width': 4,
          'line-dasharray': [2, 2],
          'line-opacity': 0.85,
        },
      });

      map.addLayer({
        id: 'layer-route-reachable-casing',
        type: 'line',
        source: 'route-reachable',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1E40AF', 'line-width': 8, 'line-opacity': 0.9 },
      });
      map.addLayer({
        id: 'layer-route-reachable',
        type: 'line',
        source: 'route-reachable',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#3B82F6', 'line-width': 5, 'line-opacity': 1.0 },
      });

      map.addLayer({
        id: 'layer-route-continuation-casing',
        type: 'line',
        source: 'route-continuation',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#166534', 'line-width': 7, 'line-opacity': 0.85 },
      });
      map.addLayer({
        id: 'layer-route-continuation',
        type: 'line',
        source: 'route-continuation',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#22C55E', 'line-width': 4.5, 'line-opacity': 0.95 },
      });

      map.addLayer({
        id: 'layer-route-detour-casing',
        type: 'line',
        source: 'route-detour',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#92400E', 'line-width': 8, 'line-opacity': 0.9 },
      });
      map.addLayer({
        id: 'layer-route-detour',
        type: 'line',
        source: 'route-detour',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#F59E0B', 'line-width': 5, 'line-opacity': 1.0 },
      });

      // Routes added above basemap; 3D vans render cleanly in isolated overlay canvas
    });

    mapRef.current = map;

    return () => {
      if (overlayAnimId) cancelAnimationFrame(overlayAnimId);
      if (overlayRenderer) overlayRenderer.dispose();
      if (detourAnimFrameRef.current) cancelAnimationFrame(detourAnimFrameRef.current);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const toggle25D = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      pitch: is25D ? 0 : 45,
      bearing: is25D ? 0 : -10,
      duration: 500,
    });
    setIs25D(!is25D);
  };

  const handleResetToFleetView = () => {
    onSelectVehicle(null);
    const map = mapRef.current;
    if (map) {
      map.flyTo({
        center: [77.6100, 12.9550],
        zoom: 12.2,
        pitch: is25D ? 45 : 0,
        bearing: is25D ? -10 : 0,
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

  // Update Vehicle Animation Targets & Upright Clickable Label Badges
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    Object.entries(fleet).forEach(([assetId, telemetry]) => {
      const loc = telemetry.location;
      const sanitized = loc ? sanitizeLatLng(loc.latitude, loc.longitude) : null;
      if (!sanitized) return;

      const [targetLat, targetLng] = sanitized;
      const targetBearing = Number.isFinite(loc!.heading_deg) ? loc!.heading_deg || 0 : 0;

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
          statusColor,
          isSelected,
        };
      } else {
        const st = animStatesRef.current[assetId];
        if (st.targetLng !== targetLng || st.targetLat !== targetLat) {
          st.startLng = st.currentLng;
          st.startLat = st.currentLat;
          st.startBearing = st.currentBearing;
          st.targetLng = targetLng;
          st.targetLat = targetLat;
          st.targetBearing = targetBearing;
          st.animStartMs = performance.now();
        }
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
      if (selectedAssetId && selectedAssetId !== assetId) {
        el.style.display = 'none';
      } else {
        el.style.display = 'block';
      }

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
          background:${isSelected ? '#0F172A' : '#FFFFFF'};
          color:${isSelected ? '#FFFFFF' : '#0F172A'};
          border:1.5px solid ${statusColor};
          border-radius:6px;
          padding:2px 7px;
          font-family:'JetBrains Mono', monospace;
          font-size:10px;
          font-weight:700;
          display:flex;
          align-items:center;
          gap:5px;
          white-space:nowrap;
          box-shadow:0 2px 6px rgba(15,23,42,0.2);
        ">
          <span style="width:7px; height:7px; border-radius:50%; background:${statusColor}; display:inline-block;"></span>
          <span>${assetId}</span>
          <span style="color:${isSelected ? '#38BDF8' : '#2563EB'};">${soc}%</span>
          ${isSelected ? `<span style="font-family:'Plus Jakarta Sans', sans-serif; font-size:9px; color:#94A3B8; font-weight:500;">· ${stateText}</span>` : ''}
        </div>
      `;
    });
  }, [fleet, selectedAssetId, onSelectVehicle]);

  // Smooth Camera FlyTo + 60 FPS Drone Chase Camera when selecting a vehicle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedAssetId) return;

    const selectedVehicle = fleet[selectedAssetId];
    const selectedLoc = selectedVehicle?.location
      ? sanitizeLatLng(selectedVehicle.location.latitude, selectedVehicle.location.longitude)
      : null;
    if (selectedLoc) {
      map.flyTo({
        center: [selectedLoc[1], selectedLoc[0]],
        zoom: droneMode ? 16.0 : 13.8,
        pitch: droneMode ? 62 : is25D ? 45 : 0,
        bearing: droneMode ? selectedVehicle.location.heading_deg || 0 : is25D ? -10 : 0,
        duration: 600,
      });
    }

    if (!droneMode) return;

    let droneFrameId: number | null = null;
    let droneActive = false;
    const startDelay = window.setTimeout(() => {
      droneActive = true;
    }, 650);

    const trackDrone = () => {
      if (droneActive && droneModeRef.current && selectedAssetRef.current === selectedAssetId) {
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
  }, [selectedAssetId, droneMode, is25D]);

  // Update Route Polylines & Growing Detour Animation
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const emptyGeoJSON = { type: 'FeatureCollection', features: [] };

    const setLayerData = (sourceId: string, coordinates: [number, number][]) => {
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (!source) return;

      if (!selectedAssetId || !coordinates || coordinates.length < 2) {
        source.setData(emptyGeoJSON as any);
        return;
      }

      const maplibreCoords = toMaplibreLine(coordinates);
      source.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: maplibreCoords },
            properties: {},
          },
        ],
      } as any);
    };

    if (!selectedAssetId || !polylines) {
      setLayerData('route-reachable', []);
      setLayerData('route-shortfall', []);
      setLayerData('route-detour', []);
      setLayerData('route-continuation', []);
      lastDetourKeyRef.current = '';
      if (detourAnimFrameRef.current) cancelAnimationFrame(detourAnimFrameRef.current);
      if (destDockMarkerRef.current) {
        destDockMarkerRef.current.remove();
        destDockMarkerRef.current = null;
      }
      return;
    }

    // Place Delivery Docking Station marker at the corridor destination
    const destCandidates = [
      ...(polylines.continuation?.coordinates || []),
      ...(polylines.shortfall?.coordinates || []),
      ...(polylines.reachable?.coordinates || []),
    ];
    if (destCandidates.length > 0) {
      const destPt = sanitizeLatLng(destCandidates[destCandidates.length - 1][0], destCandidates[destCandidates.length - 1][1]);
      if (destPt && !destDockMarkerRef.current) {
        const dockEl = document.createElement('div');
        dockEl.className = 'dest-dock-marker select-none';
        dockEl.innerHTML = createDestinationDockHTML();
        destDockMarkerRef.current = new maplibregl.Marker({ element: dockEl, anchor: 'bottom' })
          .setLngLat([destPt[1], destPt[0]])
          .addTo(map);
      } else if (destPt && destDockMarkerRef.current) {
        destDockMarkerRef.current.setLngLat([destPt[1], destPt[0]]);
      }
    }

    setLayerData('route-reachable', polylines.reachable?.coordinates || []);
    setLayerData('route-shortfall', polylines.shortfall?.coordinates || []);
    setLayerData('route-continuation', polylines.continuation?.coordinates || []);

    const detourCoords = polylines.detour?.coordinates || [];
    if (detourCoords.length < 2) {
      setLayerData('route-detour', []);
      lastDetourKeyRef.current = '';
      return;
    }

    const currentDetourKey = `${selectedAssetId}:${detourCoords.length}:${detourCoords[0][0]}:${detourCoords[detourCoords.length - 1][0]}`;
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
                properties: {},
              },
            ],
          } as any);
        }

        if (progress < 1.0) {
          detourAnimFrameRef.current = requestAnimationFrame(animatePathGrowth);
        }
      };

      detourAnimFrameRef.current = requestAnimationFrame(animatePathGrowth);
    }
  }, [selectedAssetId, polylines]);

  return (
    <div className="flex-1 relative h-full w-full bg-[#F8FAFC]">
      <div ref={mapContainer} className="absolute inset-0 w-full h-full" />
      <canvas ref={overlayCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />

      {/* Top-Left Map Controls */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 bg-white/95 border border-[#E2E8F0] rounded-[6px] p-1 select-none">
        <button
          onClick={toggle25D}
          className={`h-7 px-2.5 text-[11px] font-semibold rounded-[4px] flex items-center space-x-1.5 transition-colors ${
            is25D ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F1F5F9]'
          }`}
        >
          <Box className="w-3.5 h-3.5" />
          <span>3D View</span>
        </button>
        <button
          onClick={toggle25D}
          className={`h-7 px-2.5 text-[11px] font-semibold rounded-[4px] flex items-center space-x-1.5 transition-colors ${
            !is25D ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F1F5F9]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>2D Flat</span>
        </button>

        {selectedAssetId && (
          <>
            <button
              onClick={() => setDroneMode((prev) => !prev)}
              title="Toggle 60° Drone Follow Camera"
              className={`h-7 px-2.5 text-[11px] font-semibold rounded-[4px] flex items-center space-x-1.5 transition-colors ${
                droneMode
                  ? 'bg-[#D97706] text-white'
                  : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Drone View</span>
            </button>

            <button
              onClick={handleResetToFleetView}
              className="h-7 px-3 text-[11px] font-bold rounded-[4px] bg-[#2563EB] hover:bg-[#1D4ED8] text-white flex items-center space-x-1.5 transition-colors"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Show All Vans</span>
            </button>
          </>
        )}
      </div>

      {/* Plain-English Route Legend */}
      {selectedAssetId && polylines && (
        <div className="absolute bottom-4 left-4 bg-white/95 border border-[#E2E8F0] rounded-[6px] p-2.5 text-[11px] space-y-1.5 select-none z-10">
          <div className="font-semibold text-[#0F172A] text-[10px] uppercase tracking-wider mb-1">
            Trip Route Guide
          </div>
          <div className="flex items-center space-x-2">
            <span className="w-4 h-1.5 rounded-full bg-[#3B82F6] border border-[#1E40AF]" />
            <span className="text-[#334155]">Can Reach on Current Battery</span>
          </div>
          {polylines.shortfall?.coordinates?.length > 1 && (
            <div className="flex items-center space-x-2">
              <span className="w-4 h-1 border-t-2 border-dashed border-[#64748B]" />
              <span className="text-[#64748B]">Battery Runs Out Before Here</span>
            </div>
          )}
          {polylines.detour?.coordinates?.length > 1 && (
            <div className="flex items-center space-x-2">
              <span className="w-4 h-1.5 rounded-full bg-[#F59E0B] border border-[#92400E]" />
              <span className="text-[#B45309] font-medium">Detour to Charger</span>
            </div>
          )}
          {polylines.continuation?.coordinates?.length > 1 && (
            <div className="flex items-center space-x-2">
              <span className="w-4 h-1.5 rounded-full bg-[#22C55E] border border-[#166534]" />
              <span className="text-[#15803D] font-medium">After Charging to Destination</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
