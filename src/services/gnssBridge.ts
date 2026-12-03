import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import type {
  AndroidSetupStatus,
  BlackboxDiagnostics,
  BlackboxEvent,
  BluetoothDeviceInfo,
  DeviceCompatibilityInfo,
  ReceiverBatteryInfo,
  ReceiverBatteryStatus,
} from '../types/gnss';
import { buildNmeaSentence } from '../utils/nmeaParser';

export interface GnssMockOptions {
  staticHoldEnabled: boolean;
  odometerFactor: number;
  soundAlertEnabled: boolean;
}

export interface GnssMockPluginInterface {
  getPairedDevices(): Promise<{ devices: BluetoothDeviceInfo[] }>;
  connectDevice(options: {
    address: string;
    staticHoldEnabled?: boolean;
    odometerFactor?: number;
    soundAlertEnabled?: boolean;
  }): Promise<{ connected: boolean; deviceName: string }>;
  disconnectDevice(): Promise<{ disconnected: boolean }>;
  setGnssOptions(options: GnssMockOptions): Promise<{ updated: boolean }>;
  setUiVisibility(options: { visible: boolean }): Promise<{ ok: boolean }>;
  getBlackboxDiagnostics(): Promise<BlackboxDiagnostics>;
  getReceiverBattery(): Promise<{
    percent: number | null;
    status: ReceiverBatteryStatus;
    isLow: boolean;
    source: string;
    temperatureC: number | null;
  }>;
  getDeviceCompatibilityInfo(): Promise<DeviceCompatibilityInfo>;
  openLocationSettings(): Promise<{ opened: boolean; systemLocationEnabled: boolean }>;
  openSystemBluetoothBatterySettings(): Promise<{ opened: boolean; packageName?: string }>;
  requestPermissions(): Promise<{ bluetoothPermission: boolean; locationPermission: boolean }>;
  openDeveloperSettings(): Promise<{ opened: boolean }>;
  isMockLocationEnabled(): Promise<{ enabled: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<{ requested: boolean; ignored: boolean }>;
  isBatteryOptimizationIgnored(): Promise<{ ignored: boolean }>;
  addListener(
    eventName: 'onNmeaData',
    listenerFunc: (data: { sentence: string; timestamp: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'onConnectionStateChange',
    listenerFunc: (data: { state: 'connected' | 'reconnecting' | 'disconnected'; reason?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'onReceiverBattery',
    listenerFunc: (data: {
      percent: number | null;
      status: ReceiverBatteryStatus;
      isLow: boolean;
      source: string;
      temperatureC: number | null;
    }) => void
  ): Promise<PluginListenerHandle>;
}

const NativeGnssMock = registerPlugin<GnssMockPluginInterface>('GnssMockPlugin');

const SIMULATED_DEVICES: BluetoothDeviceInfo[] = [
  {
    name: 'Garmin GLO 2 #4A8F',
    address: '10:C6:FC:4A:8F:21',
    deviceType: 'garmin',
    bonded: true,
    maxRateHz: 10,
  },
  {
    name: 'RaceBox Mini S (GNSS)',
    address: 'E4:65:B8:92:10:04',
    deviceType: 'racebox',
    bonded: true,
    maxRateHz: 25,
  },
  {
    name: 'Qstarz BT-Q818XT',
    address: '00:1C:88:32:7E:99',
    deviceType: 'qstarz',
    bonded: true,
    maxRateHz: 10,
  },
];

interface SimSatellite {
  id: number;
  sys: 'GP' | 'GL';
  el: number;
  az: number;
  baseSnr: number;
  inUse: boolean;
}

const SIM_CONSTELLATION: SimSatellite[] = [
  { id: 2, sys: 'GP', el: 68, az: 42, baseSnr: 44, inUse: true },
  { id: 5, sys: 'GP', el: 54, az: 118, baseSnr: 42, inUse: true },
  { id: 7, sys: 'GP', el: 77, az: 205, baseSnr: 47, inUse: true },
  { id: 9, sys: 'GP', el: 41, az: 288, baseSnr: 39, inUse: true },
  { id: 12, sys: 'GP', el: 62, az: 334, baseSnr: 45, inUse: true },
  { id: 15, sys: 'GP', el: 35, az: 78, baseSnr: 37, inUse: true },
  { id: 17, sys: 'GP', el: 48, az: 162, baseSnr: 41, inUse: true },
  { id: 20, sys: 'GP', el: 29, az: 235, baseSnr: 34, inUse: true },
  { id: 24, sys: 'GP', el: 71, az: 310, baseSnr: 46, inUse: true },
  { id: 28, sys: 'GP', el: 51, az: 15, baseSnr: 40, inUse: true },
  { id: 30, sys: 'GP', el: 33, az: 145, baseSnr: 36, inUse: true },
  { id: 33, sys: 'GP', el: 45, az: 192, baseSnr: 38, inUse: true },
  { id: 4, sys: 'GP', el: 14, az: 55, baseSnr: 22, inUse: false },
  { id: 11, sys: 'GP', el: 11, az: 132, baseSnr: 19, inUse: false },
  { id: 14, sys: 'GP', el: 18, az: 260, baseSnr: 25, inUse: false },
  { id: 19, sys: 'GP', el: 8, az: 345, baseSnr: 16, inUse: false },
  { id: 22, sys: 'GP', el: 21, az: 98, baseSnr: 24, inUse: false },
  { id: 25, sys: 'GP', el: 12, az: 218, baseSnr: 18, inUse: false },
  { id: 65, sys: 'GL', el: 64, az: 84, baseSnr: 43, inUse: true },
  { id: 67, sys: 'GL', el: 58, az: 175, baseSnr: 41, inUse: true },
  { id: 68, sys: 'GL', el: 44, az: 248, baseSnr: 38, inUse: true },
  { id: 70, sys: 'GL', el: 73, az: 320, baseSnr: 45, inUse: true },
  { id: 73, sys: 'GL', el: 38, az: 29, baseSnr: 36, inUse: true },
  { id: 75, sys: 'GL', el: 52, az: 140, baseSnr: 40, inUse: true },
  { id: 79, sys: 'GL', el: 47, az: 295, baseSnr: 39, inUse: true },
  { id: 66, sys: 'GL', el: 16, az: 60, baseSnr: 21, inUse: false },
  { id: 69, sys: 'GL', el: 9, az: 188, baseSnr: 15, inUse: false },
  { id: 71, sys: 'GL', el: 19, az: 274, baseSnr: 23, inUse: false },
  { id: 72, sys: 'GL', el: 12, az: 350, baseSnr: 17, inUse: false },
  { id: 74, sys: 'GL', el: 22, az: 112, baseSnr: 24, inUse: false },
  { id: 76, sys: 'GL', el: 7, az: 226, baseSnr: 14, inUse: false },
  { id: 77, sys: 'GL', el: 15, az: 308, baseSnr: 20, inUse: false },
  { id: 78, sys: 'GL', el: 10, az: 18, baseSnr: 16, inUse: false },
  { id: 80, sys: 'GL', el: 13, az: 88, baseSnr: 18, inUse: false },
  { id: 81, sys: 'GL', el: 17, az: 155, baseSnr: 22, inUse: false },
  { id: 82, sys: 'GL', el: 11, az: 241, baseSnr: 17, inUse: false },
  { id: 84, sys: 'GL', el: 14, az: 325, baseSnr: 19, inUse: false },
];

function toNmeaLat(lat: number): { val: string; hemi: string } {
  const hemi = lat >= 0 ? 'N' : 'S';
  const abs = Math.abs(lat);
  const deg = Math.floor(abs);
  const min = (abs - deg) * 60.0;
  return {
    val: `${String(deg).padStart(2, '0')}${min.toFixed(6).padStart(9, '0')}`,
    hemi,
  };
}

function toNmeaLon(lon: number): { val: string; hemi: string } {
  const hemi = lon >= 0 ? 'E' : 'W';
  const abs = Math.abs(lon);
  const deg = Math.floor(abs);
  const min = (abs - deg) * 60.0;
  return {
    val: `${String(deg).padStart(3, '0')}${min.toFixed(6).padStart(9, '0')}`,
    hemi,
  };
}

function formatBlackboxTimestamp(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function detectBrowserPlatform(): { model: string; os: string } {
  if (typeof navigator === 'undefined') {
    return { model: 'Web Preview', os: 'Browser' };
  }
  const ua = navigator.userAgent;
  const androidMatch = ua.match(/Android\s+([0-9.]+)/i);
  const os = androidMatch ? `Android ${androidMatch[1]} (Web Preview)` : 'Navegador Web (Simulação)';
  const modelMatch = ua.match(/;\s*([^;)]+)\s+Build\//i);
  const model = modelMatch ? modelMatch[1].trim() : navigator.platform || 'Desktop/Mobile Preview';
  return { model, os };
}

class GnssBridgeService {
  private simTimer: number | null = null;
  private simListeners = new Set<(data: { sentence: string; timestamp: number }) => void>();
  private simStateListeners = new Set<
    (data: { state: 'connected' | 'reconnecting' | 'disconnected'; reason?: string }) => void
  >();
  private simBatteryListeners = new Set<(info: ReceiverBatteryInfo) => void>();
  private simStatus: AndroidSetupStatus = {
    bluetoothPermission: true,
    locationPermission: true,
    mockLocationEnabled: true,
    batteryOptimizationIgnored: true,
    isNativeAndroid: false,
  };
  private simTick = 0;
  private simBackground = false;
  private simRxTimestamps: number[] = [];
  private simPrevRxAt = 0;
  private simMaxGapMs = 0;
  private simDroppedPackets = 0;
  private simEvents: BlackboxEvent[] = [];
  private simBattery: ReceiverBatteryInfo = {
    percent: null,
    status: 'unknown',
    isLow: false,
    source: '',
    temperatureC: null,
    updatedAtMs: 0,
  };

  isNativeAndroid(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  }

  private pushSimEvent(type: string, message: string) {
    this.simEvents = [
      { timestamp: formatBlackboxTimestamp(), type, message },
      ...this.simEvents,
    ].slice(0, 100);
  }

  async setUiVisibility(visible: boolean): Promise<void> {
    this.simBackground = !visible;
    if (this.isNativeAndroid()) {
      try {
        await NativeGnssMock.setUiVisibility({ visible });
      } catch {
        // Ignore if plugin isn't ready
      }
    }
  }

  async getBlackboxDiagnostics(): Promise<BlackboxDiagnostics> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.getBlackboxDiagnostics();
    }

    const now = Date.now();
    const cutoff = now - 1000;
    while (this.simRxTimestamps.length > 0 && this.simRxTimestamps[0] <= cutoff) {
      this.simRxTimestamps.shift();
    }
    const rxHz = this.simRxTimestamps.length;

    const info = detectBrowserPlatform();
    return {
      deviceModel: info.model,
      androidVersion: info.os,
      garminRxHz: rxHz,
      androidInjectHz: rxHz,
      maxPacketGapMs: this.simMaxGapMs,
      droppedPackets: this.simDroppedPackets,
      watchdogTimeoutMs: 3000,
      isBackgroundMode: this.simBackground,
      receiverBatteryPercent: this.simBattery.percent,
      receiverBatteryStatus: this.simBattery.status,
      receiverBatteryLow: this.simBattery.isLow,
      receiverBatterySource: this.simBattery.source,
      receiverTempC: this.simBattery.temperatureC,
      events: [...this.simEvents],
    };
  }

  async getReceiverBattery(): Promise<ReceiverBatteryInfo> {
    if (this.isNativeAndroid()) {
      const res = await NativeGnssMock.getReceiverBattery();
      return {
        percent: res.percent ?? null,
        status: res.status || 'unknown',
        isLow: Boolean(res.isLow),
        source: res.source || '',
        temperatureC: res.temperatureC ?? null,
        updatedAtMs: Date.now(),
      };
    }
    return { ...this.simBattery };
  }

  async getDeviceCompatibilityInfo(): Promise<DeviceCompatibilityInfo> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.getDeviceCompatibilityInfo();
    }
    const info = detectBrowserPlatform();
    const match = info.os.match(/Android\s+([0-9.]+)/i);
    const release = match ? match[1] : '15';
    const sdkMap: Record<string, number> = {
      '9': 28,
      '10': 29,
      '11': 30,
      '12': 31,
      '13': 33,
      '14': 34,
      '15': 35,
      '16': 36,
    };
    const major = release.split('.')[0];
    return {
      manufacturer: 'Android',
      model: info.model,
      androidRelease: release,
      sdkInt: sdkMap[major] || 35,
      systemLocationEnabled: true,
      batteryOptimizationIgnored: this.simStatus.batteryOptimizationIgnored,
      mockLocationEnabled: this.simStatus.mockLocationEnabled,
      locationPermission: this.simStatus.locationPermission,
      bluetoothPermission: this.simStatus.bluetoothPermission,
    };
  }

  async openLocationSettings(): Promise<{ opened: boolean; systemLocationEnabled: boolean }> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.openLocationSettings();
    }
    return { opened: true, systemLocationEnabled: true };
  }

  async openSystemBluetoothBatterySettings(): Promise<{ opened: boolean; packageName?: string }> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.openSystemBluetoothBatterySettings();
    }
    return { opened: true, packageName: 'com.android.bluetooth' };
  }

  async getSetupStatus(): Promise<AndroidSetupStatus> {
    if (this.isNativeAndroid()) {
      try {
        const compat = await NativeGnssMock.getDeviceCompatibilityInfo();
        this.simStatus.bluetoothPermission = compat.bluetoothPermission;
        this.simStatus.locationPermission = compat.locationPermission;
        return {
          bluetoothPermission: compat.bluetoothPermission,
          locationPermission: compat.locationPermission,
          mockLocationEnabled: compat.mockLocationEnabled,
          batteryOptimizationIgnored: compat.batteryOptimizationIgnored,
          isNativeAndroid: true,
        };
      } catch {
        return {
          bluetoothPermission: false,
          locationPermission: false,
          mockLocationEnabled: false,
          batteryOptimizationIgnored: false,
          isNativeAndroid: true,
        };
      }
    }
    return { ...this.simStatus, isNativeAndroid: false };
  }

  async getPairedDevices(): Promise<BluetoothDeviceInfo[]> {
    if (this.isNativeAndroid()) {
      const res = await NativeGnssMock.getPairedDevices();
      return this.sortDevices(res.devices);
    }
    return this.sortDevices(SIMULATED_DEVICES);
  }

  private sortDevices(devices: BluetoothDeviceInfo[]): BluetoothDeviceInfo[] {
    const priority = (d: BluetoothDeviceInfo) => {
      const lower = d.name.toLowerCase();
      if (lower.includes('garmin') || lower.includes('glo')) return 0;
      if (lower.includes('racebox')) return 1;
      if (lower.includes('qstarz')) return 2;
      return 3;
    };
    return [...devices].sort((a, b) => priority(a) - priority(b));
  }

  async requestPermissions(): Promise<{ bluetoothPermission: boolean; locationPermission: boolean }> {
    if (this.isNativeAndroid()) {
      const res = await NativeGnssMock.requestPermissions();
      this.simStatus.bluetoothPermission = res.bluetoothPermission;
      this.simStatus.locationPermission = res.locationPermission;
      return res;
    }
    this.simStatus.bluetoothPermission = true;
    this.simStatus.locationPermission = true;
    return { bluetoothPermission: true, locationPermission: true };
  }

  async openDeveloperSettings(): Promise<{ opened: boolean; mockLocationEnabled: boolean }> {
    if (this.isNativeAndroid()) {
      const res = await NativeGnssMock.openDeveloperSettings();
      const mock = await NativeGnssMock.isMockLocationEnabled();
      return { opened: res.opened, mockLocationEnabled: mock.enabled };
    }
    this.simStatus.mockLocationEnabled = true;
    return { opened: true, mockLocationEnabled: true };
  }

  async isMockLocationEnabled(): Promise<boolean> {
    if (this.isNativeAndroid()) {
      const res = await NativeGnssMock.isMockLocationEnabled();
      return res.enabled;
    }
    return this.simStatus.mockLocationEnabled;
  }

  async requestIgnoreBatteryOptimizations(): Promise<{ requested: boolean; ignored: boolean }> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.requestIgnoreBatteryOptimizations();
    }
    this.simStatus.batteryOptimizationIgnored = true;
    return { requested: true, ignored: true };
  }

  async isBatteryOptimizationIgnored(): Promise<boolean> {
    if (this.isNativeAndroid()) {
      const res = await NativeGnssMock.isBatteryOptimizationIgnored();
      return res.ignored;
    }
    return this.simStatus.batteryOptimizationIgnored;
  }

  async setGnssOptions(options: GnssMockOptions): Promise<void> {
    if (this.isNativeAndroid()) {
      try {
        await NativeGnssMock.setGnssOptions(options);
      } catch {
        // Ignore if native plugin not yet active
      }
    }
  }

  async connectDevice(
    address: string,
    options?: Partial<GnssMockOptions>
  ): Promise<{ connected: boolean; deviceName: string }> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.connectDevice({
        address,
        staticHoldEnabled: options?.staticHoldEnabled ?? false,
        odometerFactor: options?.odometerFactor ?? 1.0,
        soundAlertEnabled: options?.soundAlertEnabled ?? true,
      });
    }
    const dev = SIMULATED_DEVICES.find((d) => d.address === address) || SIMULATED_DEVICES[0];
    this.simRxTimestamps = [];
    this.simPrevRxAt = 0;
    this.simMaxGapMs = 0;
    this.simDroppedPackets = 0;
    this.simEvents = [];
    this.simBattery = {
      percent: dev.deviceType === 'garmin' ? 85 : null,
      status: 'ok',
      isLow: false,
      source: dev.deviceType === 'garmin' ? 'BT Battery / $PGRMT' : '$PGRMT',
      temperatureC: 31,
      updatedAtMs: Date.now(),
    };
    this.pushSimEvent(
      'CONNECT',
      `Simulador conectado a ${dev.name} (${dev.address}) · Watchdog 3000ms.`
    );
    if (this.simBattery.percent !== null) {
      this.pushSimEvent(
        'BATTERY',
        `Nível de bateria do receptor: ${this.simBattery.percent}% (${this.simBattery.source}).`
      );
    }
    if (!this.simBackground) {
      for (const cb of this.simBatteryListeners) {
        cb({ ...this.simBattery });
      }
    }
    this.startSimulator(dev.maxRateHz || 10);
    return { connected: true, deviceName: dev.name };
  }

  async disconnectDevice(): Promise<{ disconnected: boolean }> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.disconnectDevice();
    }
    this.stopSimulator();
    this.simBattery = {
      percent: null,
      status: 'unknown',
      isLow: false,
      source: '',
      temperatureC: null,
      updatedAtMs: 0,
    };
    this.pushSimEvent('DISCONNECT', 'Desconectado. GPS interno restaurado.');
    return { disconnected: true };
  }

  async addNmeaListener(
    callback: (data: { sentence: string; timestamp: number }) => void
  ): Promise<() => Promise<void>> {
    if (this.isNativeAndroid()) {
      const handle = await NativeGnssMock.addListener('onNmeaData', callback);
      return async () => {
        await handle.remove();
      };
    }
    this.simListeners.add(callback);
    return async () => {
      this.simListeners.delete(callback);
    };
  }

  async addConnectionStateListener(
    callback: (data: { state: 'connected' | 'reconnecting' | 'disconnected'; reason?: string }) => void
  ): Promise<() => Promise<void>> {
    if (this.isNativeAndroid()) {
      const handle = await NativeGnssMock.addListener('onConnectionStateChange', callback);
      return async () => {
        await handle.remove();
      };
    }
    this.simStateListeners.add(callback);
    return async () => {
      this.simStateListeners.delete(callback);
    };
  }

  async addReceiverBatteryListener(
    callback: (info: ReceiverBatteryInfo) => void
  ): Promise<() => Promise<void>> {
    if (this.isNativeAndroid()) {
      const handle = await NativeGnssMock.addListener('onReceiverBattery', (data) => {
        callback({
          percent: data.percent ?? null,
          status: data.status || 'unknown',
          isLow: Boolean(data.isLow),
          source: data.source || '',
          temperatureC: data.temperatureC ?? null,
          updatedAtMs: Date.now(),
        });
      });
      return async () => {
        await handle.remove();
      };
    }
    this.simBatteryListeners.add(callback);
    return async () => {
      this.simBatteryListeners.delete(callback);
    };
  }

  private emitSimSentence(sentence: string, timestamp: number) {
    if (this.simBackground) return;
    for (const cb of this.simListeners) {
      cb({ sentence, timestamp });
    }
  }

  private startSimulator(rateHz = 10) {
    this.stopSimulator();
    this.simTick = 0;
    const intervalMs = Math.max(40, Math.round(1000 / Math.min(rateHz, 10)));

    this.emitSimulatedTick(true);

    this.simTimer = window.setInterval(() => {
      this.simTick += 1;
      const emitConstellation = this.simTick % 10 === 0;
      this.emitSimulatedTick(emitConstellation);
    }, intervalMs);
  }

  private stopSimulator() {
    if (this.simTimer !== null) {
      window.clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  private emitSimulatedTick(includeGsvGsa: boolean) {
    const now = new Date();
    const nowMs = now.getTime();

    if (this.simPrevRxAt > 0) {
      const gap = nowMs - this.simPrevRxAt;
      if (gap > this.simMaxGapMs) {
        this.simMaxGapMs = gap;
      }
    }
    this.simPrevRxAt = nowMs;
    // Simulator emits 2 position sentences per 100ms epoch (GNRMC + GNGGA)
    this.simRxTimestamps.push(nowMs, nowMs);
    const cutoff = nowMs - 1000;
    while (this.simRxTimestamps.length > 0 && this.simRxTimestamps[0] <= cutoff) {
      this.simRxTimestamps.shift();
    }

    const t = this.simTick * 0.1;
    const isStartGate = t < 2.5;
    const activeTime = isStartGate ? 0 : t - 2.5;
    const angle = activeTime * 0.16;

    const jitterLat = isStartGate ? Math.sin(t * 7.3) * 0.0000018 : 0;
    const jitterLon = isStartGate ? Math.cos(t * 5.9) * 0.0000021 : 0;

    const lat = -23.70104512 + Math.sin(angle) * 0.0028 + Math.sin(angle * 2) * 0.0007 + jitterLat;
    const lon = -46.69772134 + Math.cos(angle) * 0.0034 + Math.cos(angle * 3) * 0.0005 + jitterLon;
    const altitudeMsl = 768.4 + Math.sin(angle) * 14.2;
    const geoidSep = -4.8;

    const speedKmh = isStartGate
      ? 0.18 + Math.abs(Math.sin(t * 4.0)) * 0.12
      : 84.5 + Math.sin(angle * 2) * 38.2 + Math.cos(angle * 3) * 11.4;
    const knots = Math.max(0, speedKmh / (0.514444444 * 3.6));

    const dLat = Math.cos(angle) * 0.0028 * 0.16 + Math.cos(angle * 2) * 0.0014 * 0.16;
    const dLon = -Math.sin(angle) * 0.0034 * 0.16 - Math.sin(angle * 3) * 0.0015 * 0.16;
    const headingRad = Math.atan2(dLon, dLat);
    const headingDeg = isStartGate ? 62.0 : ((headingRad * 180) / Math.PI + 360) % 360;

    const hh = String(now.getUTCHours()).padStart(2, '0');
    const mm = String(now.getUTCMinutes()).padStart(2, '0');
    const ss = String(now.getUTCSeconds()).padStart(2, '0');
    const ds = String(Math.floor(now.getUTCMilliseconds() / 10)).padStart(2, '0');
    const utcStr = `${hh}${mm}${ss}.${ds}`;
    const dd = String(now.getUTCDate()).padStart(2, '0');
    const mo = String(now.getUTCMonth() + 1).padStart(2, '0');
    const yy = String(now.getUTCFullYear()).slice(-2);
    const dateStr = `${dd}${mo}${yy}`;

    const nLat = toNmeaLat(lat);
    const nLon = toNmeaLon(lon);

    const rmc = buildNmeaSentence(
      `GNRMC,${utcStr},A,${nLat.val},${nLat.hemi},${nLon.val},${nLon.hemi},${knots.toFixed(3)},${headingDeg.toFixed(2)},${dateStr},,,D`
    );
    const gga = buildNmeaSentence(
      `GNGGA,${utcStr},${nLat.val},${nLat.hemi},${nLon.val},${nLon.hemi},2,19,0.72,${altitudeMsl.toFixed(2)},M,${geoidSep.toFixed(1)},M,,`
    );
    const vtg = buildNmeaSentence(
      `GNVTG,${headingDeg.toFixed(2)},T,,M,${knots.toFixed(3)},N,${speedKmh.toFixed(2)},K,D`
    );

    this.emitSimSentence(rmc, nowMs);
    this.emitSimSentence(gga, nowMs);
    this.emitSimSentence(vtg, nowMs);

    if (includeGsvGsa) {
      const gpsActive = SIM_CONSTELLATION.filter((s) => s.sys === 'GP' && s.inUse && s.id <= 32).map((s) =>
        String(s.id).padStart(2, '0')
      );
      while (gpsActive.length < 12) gpsActive.push('');
      const gpgsa = buildNmeaSentence(`GPGSA,A,3,${gpsActive.slice(0, 12).join(',')},1.18,0.72,0.93`);
      this.emitSimSentence(gpgsa, nowMs);

      const gloActive = SIM_CONSTELLATION.filter((s) => s.sys === 'GL' && s.inUse).map((s) =>
        String(s.id).padStart(2, '0')
      );
      while (gloActive.length < 12) gloActive.push('');
      const glgsa = buildNmeaSentence(`GLGSA,A,3,${gloActive.slice(0, 12).join(',')},1.18,0.72,0.93`);
      this.emitSimSentence(glgsa, nowMs);

      const emitGsvGroup = (talker: 'GP' | 'GL', list: SimSatellite[]) => {
        const totalMsgs = Math.ceil(list.length / 4);
        for (let m = 0; m < totalMsgs; m++) {
          const chunk = list.slice(m * 4, m * 4 + 4);
          const parts = chunk.map((sat, idx) => {
            const jitter = Math.round(Math.sin(t + sat.id + idx) * 2);
            const snr = Math.max(10, Math.min(52, sat.baseSnr + jitter));
            return `${String(sat.id).padStart(2, '0')},${String(sat.el).padStart(2, '0')},${String(sat.az).padStart(3, '0')},${String(snr).padStart(2, '0')}`;
          });
          const sentence = buildNmeaSentence(
            `${talker}GSV,${totalMsgs},${m + 1},${String(list.length).padStart(2, '0')},${parts.join(',')}`
          );
          this.emitSimSentence(sentence, nowMs);
        }
      };

      emitGsvGroup(
        'GP',
        SIM_CONSTELLATION.filter((s) => s.sys === 'GP')
      );
      emitGsvGroup(
        'GL',
        SIM_CONSTELLATION.filter((s) => s.sys === 'GL')
      );

      // Garmin proprietary sensor status ($PGRMT) including battery/RTC power 'R' and board temperature
      const pgrmt = buildNmeaSentence('PGRMT,GLO2 2.90,P,P,R,R,P,C,31,R');
      this.emitSimSentence(pgrmt, nowMs);
    }
  }
}

export const gnssBridge = new GnssBridgeService();
