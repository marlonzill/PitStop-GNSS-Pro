export interface BluetoothDeviceInfo {
  name: string;
  address: string;
  deviceType: 'garmin' | 'racebox' | 'qstarz' | 'generic';
  bonded: boolean;
  maxRateHz?: number;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface GnssTelemetrySnapshot {
  connectionState: ConnectionState;
  deviceName?: string;
  latitude: number | null;
  longitude: number | null;
  gnssTime: string;
  gnssUtc?: string;
  injectedTime: string;
  mockLatencyMs: number;
  hasFix: boolean;
  fixQuality: number;
  fixQualityLabel: string;
  updateRateHz: number;
  speedKmh: number;
  speedMps: number;
  bearingDeg: number;
  ellipsoidalAltitudeM: number;
  orthometricAltitudeM: number;
  geoidSeparationM: number;
  hdop: number;
  accuracyM: number;
  totalSatsInUse: number;
  gpsSatsInUse: number;
  glonassSatsInUse: number;
  ggaPackets: number;
  rmcPackets: number;
  droppedPackets: number;
  corruptedPackets: number;
}

export interface AndroidSetupStatus {
  bluetoothPermission: boolean;
  locationPermission: boolean;
  mockLocationEnabled: boolean;
  batteryOptimizationIgnored: boolean;
  isNativeAndroid: boolean;
}

export interface DeviceCompatibilityInfo {
  manufacturer: string;
  model: string;
  androidRelease: string;
  sdkInt: number;
  systemLocationEnabled: boolean;
  batteryOptimizationIgnored: boolean;
  mockLocationEnabled: boolean;
  locationPermission: boolean;
  bluetoothPermission: boolean;
}

export interface BlackboxEvent {
  timestamp: string;
  type: 'CONNECT' | 'FALLBACK' | 'DISCONNECT' | 'WATCHDOG' | 'ERROR' | 'DROP' | 'FIX_LOST' | string;
  message: string;
}

export interface BlackboxDiagnostics {
  deviceModel: string;
  androidVersion: string;
  garminRxHz: number;
  androidInjectHz: number;
  maxPacketGapMs: number;
  droppedPackets: number;
  corruptedPackets: number;
  ggaPackets: number;
  rmcPackets: number;
  filteredSpikes: number;
  watchdogTimeoutMs: number;
  isBackgroundMode: boolean;
  events: BlackboxEvent[];
}
