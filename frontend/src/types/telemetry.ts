export type FleetState =
  | 'HEALTHY'
  | 'WATCH'
  | 'CRITICAL_RANGE'
  | 'CRITICAL_THERMAL'
  | 'CHARGING'
  | 'REROUTING';

export interface LocationData {
  latitude: number;
  longitude: number;
  speed_kmh: number;
  heading_deg: number;
  remaining_route_km: number;
  mission_count?: number;
  traversed_path?: [number, number][];
}

export interface BatteryData {
  state_of_charge_pct: number;
  state_of_health_pct: number;
  battery_voltage: number;
  battery_current_amp: number;
  battery_temp_avg_c: number;
  battery_temp_max_c: number;
}

export interface CoolingData {
  battery_coolant_inlet_temp_c: number;
  battery_coolant_outlet_temp_c: number;
}

export interface ChargingData {
  is_charging: boolean;
  charging_station_id: string | null;
  trip_hub_id?: string | null;
  charging_power_kw: number;
  target_soc_pct?: number;
  thermal_gated?: boolean;
}

export interface EVTelemetry {
  schema_version: string;
  event_type: string;
  timestamp_utc: string;
  asset_id: string;
  vehicle_model: string;
  battery_capacity_kwh: number;
  battery: BatteryData;
  charging: ChargingData;
  cooling: CoolingData;
  location: LocationData;
  power_kw?: number;
  coolant_delta_c?: number;
  usable_energy_kwh?: number;
  wh_per_km_rolling?: number;
  effective_range_km?: number;
  reachable_ratio?: number;
  temp_trend_c_per_min?: number;
  thermal_watch_eta_min?: number | null;
  fleet_state?: FleetState;
}

export interface AlertEvent {
  schema_version: string;
  alert_id: string;
  asset_id: string;
  alert_type: string;
  severity: 'WATCH' | 'CRITICAL';
  summary: string;
  metrics: Record<string, any>;
  timestamp_utc: string;
}

export interface ChargingHub {
  hub_id: string;
  name: string;
  latitude: number;
  longitude: number;
  max_power_kw: number;
  available_ports: number;
  pricing_inr_kwh: number;
  distance_km?: number;
  is_reachable?: boolean;
  arr_soc_pct?: number;
  detour_overhead_km?: number;
  est_charge_min?: number;
  queue_wait_min?: number;
  total_delay_min?: number;
  score?: number;
  algorithm?: string;
}

export interface DeliverySpot {
  name: string;
  latitude: number;
  longitude: number;
}

export interface PolylineSegment {
  color: string;
  coordinates: [number, number][]; // [lat, lon]
}

export interface RoutePolylines {
  reachable: PolylineSegment;
  shortfall: PolylineSegment;
  detour: PolylineSegment;
  continuation: PolylineSegment;
}

export interface JourneyLeg {
  kind: 'drive' | 'charge';
  from_name: string;
  to_name: string;
  from_latlon: [number, number];
  to_latlon: [number, number];
  hub_id: string | null;
  distance_km: number;
  drive_min: number | null;
  charge_min: number | null;
  queue_min: number | null;
  soc_start_pct: number;
  soc_end_pct: number;
  waypoints: [number, number][];
}

export interface JourneyPlan {
  algorithm: string;
  feasible: boolean;
  total_min: number;
  total_km: number;
  charge_stops: number;
  states_explored: number;
  state_space: number;
  via_label: string;
  direct: {
    feasible: boolean;
    minutes: number | null;
    shortfall_km: number;
  };
  legs: JourneyLeg[];
}

export interface VehicleDetailResponse {
  asset_id: string;
  corridor_name: string;
  telemetry: EVTelemetry;
  scored_hubs: ChargingHub[];
  target_hub_id?: string | null;
  journey?: JourneyPlan | null;
  polylines: RoutePolylines;
}
