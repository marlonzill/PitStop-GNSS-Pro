import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import type {
  AndroidSetupStatus,
  BlackboxDiagnostics,
  BlackboxEvent,
  BluetoothDeviceInfo,
  ConnectionState,
  DeviceCompatibilityInfo,
  GnssTelemetrySnapshot,
} from '../types/gnss';
import {
  buildNmeaSentence,
  createInitialTelemetrySnapshot,
  NmeaStreamParser,
} from '../utils/nmeaParser';

export interface GnssMockOptions {
  odometerFactor: number;
}

export interface GnssMockPluginInterface {
  getPairedDevices(): Promise<{ devices: BluetoothDeviceInfo[] }>;
  connectDevice(options: {
    address: string;
    odometerFactor?: number;
  }): Promise<{ connected: boolean; deviceName: string }>;
  disconnectDevice(): Promise<{ disconnected: boolean }>;
  setGnssOptions(options: GnssMockOptions): Promise<{ updated: boolean }>;
  setUiVisibility(options: { visible: boolean }): Promise<{ ok: boolean }>;
  getTelemetrySnapshot(): Promise<GnssTelemetrySnapshot>;
  getBlackboxDiagnostics(): Promise<BlackboxDiagnostics>;
  getDeviceCompatibilityInfo(): Promise<DeviceCompatibilityInfo>;
  openLocationSettings(): Promise<{ opened: boolean; systemLocationEnabled: boolean }>;
  openSystemBluetoothBatterySettings(): Promise<{ opened: boolean; packageName?: string }>;
  requestPermissions(): Promise<{ bluetoothPermission: boolean; locationPermission: boolean }>;
  openDeveloperSettings(): Promise<{ opened: boolean }>;
  isMockLocationEnabled(): Promise<{ enabled: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<{ requested: boolean; ignored: boolean }>;
  isBatteryOptimizationIgnored(): Promise<{ ignored: boolean }>;
  addListener(
    eventName: 'onTelemetrySnapshot',
    listenerFunc: (snapshot: GnssTelemetrySnapshot) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'onConnectionStateChange',
    listenerFunc: (data: { state: ConnectionState; reason?: string }) => void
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
  private simSnapshotListeners = new Set<(snapshot: GnssTelemetrySnapshot) => void>();
  private simStateListeners = new Set<
    (data: { state: ConnectionState; reason?: string }) => void
  >();
  private simParser = new NmeaStreamParser();
  private simStatus: AndroidSetupStatus = {
    bluetoothPermission: true,
    locationPermission: true,
    mockLocationEnabled: true,
    batteryOptimizationIgnored: true,
    isNativeAndroid: false,
  };
  private simConnectionState: ConnectionState = 'disconnected';
  private simDeviceName = '';
  private simTick = 0;
  private simBackground = false;
  private simPrevRxAt = 0;
  private simMaxGapMs = 0;
  private simLastUiEmitAt = 0;
  private simEvents: BlackboxEvent[] = [];

  isNativeAndroid(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  }

  private pushSimEvent(type: string, message: string) {
    this.simEvents = [
      { timestamp: formatBlackboxTimestamp(), type, message },
      ...this.simEvents,
    ].slice(0, 120);
  }

  async setUiVisibility(visible: boolean): Promise<void> {
    this.simBackground = !visible;
    if (visible) {
      this.simLastUiEmitAt = 0;
    }
    if (this.isNativeAndroid()) {
      try {
        await NativeGnssMock.setUiVisibility({ visible });
      } catch {
        // Ignore if plugin isn't ready
      }
    }
  }

  async getTelemetrySnapshot(): Promise<GnssTelemetrySnapshot> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.getTelemetrySnapshot();
    }
    if (this.simConnectionState === 'disconnected') {
      return createInitialTelemetrySnapshot();
    }
    return {
      ...this.simParser.getSnapshot(),
      connectionState: this.simConnectionState,
      deviceName: this.simDeviceName,
    };
  }

  async getBlackboxDiagnostics(): Promise<BlackboxDiagnostics> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.getBlackboxDiagnostics();
    }

    const snap = this.simParser.getSnapshot();
    const info = detectBrowserPlatform();
    return {
      deviceModel: info.model,
      androidVersion: info.os,
      garminRxHz: snap.updateRateHz,
      androidInjectHz: snap.updateRateHz,
      maxPacketGapMs: this.simMaxGapMs,
      droppedPackets: snap.droppedPackets,
      corruptedPackets: snap.corruptedPackets,
      ggaPackets: snap.ggaPackets,
      rmcPackets: snap.rmcPackets,
      filteredSpikes: 0,
      watchdogTimeoutMs: 5000,
      isBackgroundMode: this.simBackground,
      events: [...this.simEvents],
    };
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
    this.simParser.setOdometerFactor(options.odometerFactor);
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
        odometerFactor: options?.odometerFactor ?? 1.0,
      });
    }
    const dev = SIMULATED_DEVICES.find((d) => d.address === address) || SIMULATED_DEVICES[0];
    this.simParser.reset();
    this.simParser.setOdometerFactor(options?.odometerFactor ?? 1.0);
    this.simPrevRxAt = 0;
    this.simMaxGapMs = 0;
    this.simEvents = [];
    this.simConnectionState = 'connected';
    this.simDeviceName = dev.name;
    this.pushSimEvent(
      'CONNECT',
      `Simulador conectado a ${dev.name} (${dev.address}) · Watchdog 5000ms · Keep-Alive 2000ms.`
    );
    this.startSimulator(dev.maxRateHz || 10);
    return { connected: true, deviceName: dev.name };
  }

  async disconnectDevice(): Promise<{ disconnected: boolean }> {
    if (this.isNativeAndroid()) {
      return await NativeGnssMock.disconnectDevice();
    }
    this.stopSimulator();
    this.simConnectionState = 'disconnected';
    this.simDeviceName = '';
    this.simParser.reset();
    this.pushSimEvent('DISCONNECT', 'Desconectado. GPS interno restaurado.');
    return { disconnected: true };
  }

  async addTelemetrySnapshotListener(
    callback: (snapshot: GnssTelemetrySnapshot) => void
  ): Promise<() => Promise<void>> {
    if (this.isNativeAndroid()) {
      const handle = await NativeGnssMock.addListener('onTelemetrySnapshot', callback);
      return async () => {
        await handle.remove();
      };
    }
    this.simSnapshotListeners.add(callback);
    return async () => {
      this.simSnapshotListeners.delete(callback);
    };
  }

  async addConnectionStateListener(
    callback: (data: { state: ConnectionState; reason?: string }) => void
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

  private startSimulator(rateHz = 10) {
    this.stopSimulator();
    this.simTick = 0;
    this.simLastUiEmitAt = 0;
    const intervalMs = Math.max(40, Math.round(1000 / Math.min(rateHz, 10)));

    this.emitSimulatedTick(true);

    this.simTimer = window.setInterval(() => {
      this.simTick += 1;
      this.emitSimulatedTick(this.simTick % 10 === 0);
    }, intervalMs);
  }

  private stopSimulator() {
    if (this.simTimer !== null) {
      window.clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  private emitSimulatedTick(includeGsa: boolean) {
    const now = new Date();
    const nowMs = now.getTime();

    if (this.simPrevRxAt > 0) {
      const gap = nowMs - this.simPrevRxAt;
      if (gap > this.simMaxGapMs) {
        this.simMaxGapMs = gap;
      }
    }
    this.simPrevRxAt = nowMs;

    const t = this.simTick * 0.1;
    const angle = t * 0.18;
    const lat = -23.70104512 + Math.sin(angle) * 0.0028 + Math.sin(angle * 2) * 0.0007;
    const lon = -46.69772134 + Math.cos(angle) * 0.0034 + Math.cos(angle * 3) * 0.0005;
    const altitudeMsl = 768.4 + Math.sin(angle) * 14.2;
    const geoidSep = -4.8;

    const speedKmh = 84.5 + Math.sin(angle * 2) * 32.0 + Math.cos(angle * 3) * 9.5;
    const knots = Math.max(0, speedKmh / (0.514444444 * 3.6));

    const dLat = Math.cos(angle) * 0.0028 * 0.18 + Math.cos(angle * 2) * 0.0014 * 0.18;
    const dLon = -Math.sin(angle) * 0.0034 * 0.18 - Math.sin(angle * 3) * 0.0015 * 0.18;
    const headingDeg = ((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360;

    // Slight realistic 35ms Bluetooth SPP latency simulation
    const gnssDate = new Date(nowMs - 35);
    const hh = String(gnssDate.getUTCHours()).padStart(2, '0');
    const mm = String(gnssDate.getUTCMinutes()).padStart(2, '0');
    const ss = String(gnssDate.getUTCSeconds()).padStart(2, '0');
    const msStr = String(gnssDate.getUTCMilliseconds()).padStart(3, '0');
    const utcStr = `${hh}${mm}${ss}.${msStr}`;
    const dd = String(gnssDate.getUTCDate()).padStart(2, '0');
    const mo = String(gnssDate.getUTCMonth() + 1).padStart(2, '0');
    const yy = String(gnssDate.getUTCFullYear()).slice(-2);
    const dateStr = `${dd}${mo}${yy}`;

    const nLat = toNmeaLat(lat);
    const nLon = toNmeaLon(lon);

    const rmc = buildNmeaSentence(
      `GNRMC,${utcStr},A,${nLat.val},${nLat.hemi},${nLon.val},${nLon.hemi},${knots.toFixed(3)},${headingDeg.toFixed(2)},${dateStr},,,D`
    );
    const gga = buildNmeaSentence(
      `GNGGA,${utcStr},${nLat.val},${nLat.hemi},${nLon.val},${nLon.hemi},2,19,0.72,${altitudeMsl.toFixed(2)},M,${geoidSep.toFixed(1)},M,,`
    );

    if (includeGsa) {
      const gpgsa = buildNmeaSentence('GPGSA,A,3,02,05,07,09,12,15,17,20,24,28,30,33,1.18,0.72,0.93');
      const glgsa = buildNmeaSentence('GLGSA,A,3,65,67,68,70,73,75,79,,,,,,1.18,0.72,0.93');
      this.simParser.ingestSentence(gpgsa, nowMs);
      this.simParser.ingestSentence(glgsa, nowMs);
    }

    this.simParser.ingestSentence(rmc, nowMs);
    this.simParser.ingestSentence(gga, nowMs);

    // 4 Hz (250ms) UI emission when foregrounded
    if (!this.simBackground && nowMs - this.simLastUiEmitAt >= 250) {
      this.simLastUiEmitAt = nowMs;
      const snap: GnssTelemetrySnapshot = {
        ...this.simParser.getSnapshot(),
        connectionState: this.simConnectionState,
        deviceName: this.simDeviceName,
      };
      for (const cb of this.simSnapshotListeners) {
        cb(snap);
      }
    }
  }
}

export const gnssBridge = new GnssBridgeService();
