export type MetricKey = 'temperature' | 'humidity' | 'co2' | 'light' | 'moisture';
export type MetricStatus = 'ok' | 'warn' | 'offline';

export interface Threshold {
  min: number;
  max: number;
  unit: string;
}

export type Thresholds = Record<MetricKey, Threshold>;

export const DEFAULT_THRESHOLDS: Thresholds = {
  temperature: { min: 20, max: 24, unit: '°C' },
  humidity: { min: 85, max: 95, unit: '%' },
  co2: { min: 0, max: 800, unit: 'ppm' },
  light: { min: 200, max: 500, unit: 'lux' },
  moisture: { min: 55, max: 70, unit: '%' },
};

export interface Telemetry {
  id?: string;
  deviceId?: string;
  co2: number;
  temperature: number;
  humidity: number;
  moisture: number;
  light: number;
  timestamp: string;
  dropoutFiltered?: boolean;
}

export interface Health {
  isLive: boolean;
  ageSeconds: number | null;
  rpiStatus: string;
  arduinoStatus: string;
}

export interface StatusResponse {
  success: boolean;
  telemetry: Telemetry | null;
  health: Health;
}

export interface HistoryResponse {
  success: boolean;
  history: Telemetry[];
}

export interface YieldRecord {
  id?: string;
  batchId?: string;
  flushNumber: number;
  harvestDate: string;
  freshWeightKg: number;
}

export interface Batch {
  id: string;
  code: string;
  strain: string;
  substrateComposition?: string | null;
  substrateDryWeightKg: number;
  substrateMoisturePct?: number;
  inoculationDate: string;
  currentStage: string;
  status?: string;
  createdAt?: string;
  yields: YieldRecord[];
}

export interface BatchesResponse {
  success: boolean;
  batches: Batch[];
}

export interface Capture {
  key: string;
  cam: string;
  node?: string;
  takenAt: string;
  url: string;
}

export type SnapshotStatus = 'pending' | 'signaled' | 'completed' | 'expired';

export interface SnapshotRequest {
  id: string;
  camId: string;
  status: SnapshotStatus;
  createdAt: string;
  completedAt: string | null;
}

export interface SnapshotResponse {
  success: boolean;
  request: SnapshotRequest | null;
  alreadyPending?: boolean;
}

export interface StreamResponse {
  success: boolean;
  streamUrl: string | null;
  updatedAt: string | null;
}

export interface CapturesResponse {
  success: boolean;
  captures: Capture[];
  error?: string;
}

export interface AlertItem {
  level: MetricStatus;
  text: string;
  time: string;
}

export const METRIC_META: Record<
  MetricKey,
  { label: string; shortLabel: string; unit: string; color: string; icon: string; step: number }
> = {
  temperature: {
    label: 'Temperature',
    shortLabel: 'Temp',
    unit: '°C',
    color: '#262571',
    icon: 'fire',
    step: 0.5,
  },
  humidity: {
    label: 'Humidity',
    shortLabel: 'Humidity',
    unit: '%',
    color: '#2A4695',
    icon: 'cloud',
    step: 0.5,
  },
  co2: {
    label: 'CO₂',
    shortLabel: 'CO₂',
    unit: 'ppm',
    color: '#E6292A',
    icon: 'sound',
    step: 10,
  },
  light: {
    label: 'Light',
    shortLabel: 'Light',
    unit: 'lux',
    color: '#E6A23C',
    icon: 'bulb',
    step: 10,
  },
  moisture: {
    label: 'Substrate Moisture',
    shortLabel: 'Moisture',
    unit: '%',
    color: '#3EA945',
    icon: 'experiment',
    step: 0.5,
  },
};

export function metricStatus(
  value: number | null | undefined,
  key: MetricKey,
  thresholds: Thresholds,
): MetricStatus {
  if (value === null || value === undefined || Number.isNaN(value)) return 'offline';
  const t = thresholds[key];
  return value >= t.min && value <= t.max ? 'ok' : 'warn';
}

export function formatAge(ageSeconds: number | null | undefined): string {
  if (ageSeconds === null || ageSeconds === undefined) return 'No data logged';
  if (ageSeconds < 10) return 'Just now (live)';
  if (ageSeconds < 60) return `${ageSeconds}s ago`;
  if (ageSeconds < 3600) return `${Math.floor(ageSeconds / 60)}m ago`;
  if (ageSeconds < 86400) return `${Math.floor(ageSeconds / 3600)}h ago`;
  return `${Math.floor(ageSeconds / 86400)}d ago`;
}
