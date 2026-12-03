export type GnssConstellation = 'GPS' | 'GLONASS' | 'GALILEO' | 'BEIDOU' | 'SBAS';

export type GnssFixMode = 'Sem Fix' | '2D' | '3D' | 'DGPS' | 'RTK';

export interface BluetoothDeviceInfo {
  name: string;
  address: string;
  deviceType: 'garmin' | 'racebox' | 'qstarz' | 'generic';
  bonded: boolean;
  maxRateHz?: number;
}

export interface SatelliteInfo {
  id: number;
  prn: string;
  system: GnssConstellation;
  elevation: number;
  azimuth: number;
  snr: number;
  inUse: boolean;
}

export type ReceiverBatteryStatus = 'unknown' | 'ok' | 'low';

export interface ReceiverBatteryInfo {
  percent: number | null;
  status: ReceiverBatteryStatus;
  isLow: boolean;
  source: string;
  temperatureC: number | null;
  updatedAtMs: number;
}

export interface GnssTelemetry {
  speedKmh: number;
  rawSpeedKmh: number;
  updateRateHz: number;
  utcTime: string;
  localTime: string;
  latitude: number | null;
  longitude: number | null;
  altitudeM: number | null;
  ellipsoidalAltitudeM: number | null;
  geoidSeparationM: number | null;
  accuracyM: number | null;
  verticalAccuracyM: number | null;
  hdop: number | null;
  vdop: number | null;
  pdop: number | null;
  headingDeg: number | null;
  headingCardinal: string;
  satellitesInUse: number;
  satellitesVisible: number;
  modeLabel: string;
  fixQuality: number;
  fixType: GnssFixMode;
  constellationsActive: GnssConstellation[];
  bytesPerSec: number;
  staticHoldEngaged: boolean;
  receiverBatteryPercent: number | null;
  receiverBatteryStatus: ReceiverBatteryStatus;
  receiverBatteryLow: boolean;
  receiverBatterySource: string;
  receiverTempC: number | null;
}

export interface NmeaLogEntry {
  id: number;
  timestamp: string;
  sentence: string;
  talker: string;
  type: string;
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
  type: 'CONNECT' | 'FALLBACK' | 'DISCONNECT' | 'WATCHDOG' | 'ERROR' | 'DROP' | 'FIX_LOST' | 'BATTERY' | string;
  message: string;
}

export interface BlackboxDiagnostics {
  deviceModel: string;
  androidVersion: string;
  garminRxHz: number;
  androidInjectHz: number;
  maxPacketGapMs: number;
  droppedPackets: number;
  watchdogTimeoutMs: number;
  isBackgroundMode: boolean;
  receiverBatteryPercent?: number | null;
  receiverBatteryStatus?: ReceiverBatteryStatus;
  receiverBatteryLow?: boolean;
  receiverBatterySource?: string;
  receiverTempC?: number | null;
  events: BlackboxEvent[];
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export type ActiveTab = 'status' | 'satellites' | 'terminal';
