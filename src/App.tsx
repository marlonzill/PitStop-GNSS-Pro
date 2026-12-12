import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { BlackboxDiagnosticsPanel } from './components/BlackboxDiagnosticsPanel';
import { DeviceSelectorBar, PrimaryConnectButton } from './components/ConnectionPanel';
import { LiveStatusCard } from './components/LiveStatusCard';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TelemetryTable } from './components/TelemetryTable';
import { gnssBridge } from './services/gnssBridge';
import type {
  AndroidSetupStatus,
  BlackboxDiagnostics,
  BluetoothDeviceInfo,
  ConnectionState,
  DeviceCompatibilityInfo,
  GnssTelemetrySnapshot,
} from './types/gnss';
import { createInitialTelemetrySnapshot } from './utils/nmeaParser';
import { APP_VERSION } from './version';

const OFFICIAL_LOGO_SRC =
  '/assets/aistudio/seedream-5.0-flash_Using_the_exact_layout_metallic_chrome_and_crimson_red_typography_style_and_pure-0_fdd5a4e6.jpg';

const UI_POLL_INTERVAL_MS = 250;
const STORAGE_LAST_DEVICE = 'pitstop_last_device_address';
const STORAGE_AUTO_CONNECT = 'pitstop_auto_connect';
const STORAGE_ODOMETER_FACTOR = 'pitstop_odometer_factor';

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
}

function readNumStorage(key: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isNaN(parsed) ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function readStrStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

export default function App() {
  const [devices, setDevices] = useState<BluetoothDeviceInfo[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<string>(() =>
    readStrStorage(STORAGE_LAST_DEVICE)
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [autoConnectEnabled, setAutoConnectEnabled] = useState<boolean>(() =>
    readBoolStorage(STORAGE_AUTO_CONNECT, false)
  );
  const [odometerFactor, setOdometerFactor] = useState<number>(() =>
    readNumStorage(STORAGE_ODOMETER_FACTOR, 1.0)
  );

  const [setupStatus, setSetupStatus] = useState<AndroidSetupStatus>({
    bluetoothPermission: false,
    locationPermission: false,
    mockLocationEnabled: false,
    batteryOptimizationIgnored: false,
    isNativeAndroid: false,
  });
  const [deviceCompat, setDeviceCompat] = useState<DeviceCompatibilityInfo | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [snapshot, setSnapshot] = useState<GnssTelemetrySnapshot>(() =>
    createInitialTelemetrySnapshot()
  );
  const [diagnostics, setDiagnostics] = useState<BlackboxDiagnostics | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const autoConnectRanRef = useRef(false);
  const connectionStateRef = useRef<ConnectionState>(connectionState);
  connectionStateRef.current = connectionState;

  const refreshDiagnostics = useCallback(async () => {
    try {
      const diag = await gnssBridge.getBlackboxDiagnostics();
      setDiagnostics(diag);
    } catch {
      // Ignore bridge errors when plugin is not active
    }
  }, []);

  // Persist user preferences locally
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_AUTO_CONNECT, String(autoConnectEnabled));
      window.localStorage.setItem(STORAGE_ODOMETER_FACTOR, String(odometerFactor));
      if (selectedAddress) {
        window.localStorage.setItem(STORAGE_LAST_DEVICE, selectedAddress);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [autoConnectEnabled, odometerFactor, selectedAddress]);

  // Sync odometer factor to native service
  useEffect(() => {
    gnssBridge.setGnssOptions({ odometerFactor });
  }, [odometerFactor]);

  const connectToAddress = useCallback(
    async (address: string) => {
      if (!address) return;
      setFeedbackMsg(null);
      setConnectionState('connecting');

      try {
        const res = await gnssBridge.connectDevice(address, { odometerFactor });
        if (res.connected) {
          setConnectionState('connected');
          setFeedbackMsg(`Conectado a ${res.deviceName}. Serviço 10 Hz Zero-Lag ativo.`);
          const [snap] = await Promise.all([
            gnssBridge.getTelemetrySnapshot(),
            refreshDiagnostics(),
          ]);
          setSnapshot(snap);
        } else {
          setConnectionState('disconnected');
          setFeedbackMsg('Não foi possível conectar ao receptor Bluetooth.');
        }
      } catch (err) {
        setConnectionState('disconnected');
        const message = err instanceof Error ? err.message : '';
        setFeedbackMsg(
          message && message.trim().length > 0
            ? message
            : 'Erro de conexão SPP. Verifique se o receptor está ligado e pareado.'
        );
        gnssBridge
          .getDeviceCompatibilityInfo()
          .then((compat) => setDeviceCompat(compat))
          .catch(() => {});
      }
    },
    [odometerFactor, refreshDiagnostics]
  );

  const loadInitialState = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [status, paired, compat, liveSnap] = await Promise.all([
        gnssBridge.getSetupStatus(),
        gnssBridge.getPairedDevices(),
        gnssBridge.getDeviceCompatibilityInfo(),
        gnssBridge.getTelemetrySnapshot(),
      ]);
      setSetupStatus(status);
      setDevices(paired);
      setDeviceCompat(compat);
      if (liveSnap.connectionState && liveSnap.connectionState !== 'disconnected') {
        setConnectionState(liveSnap.connectionState);
        setSnapshot(liveSnap);
      }

      if (paired.length > 0) {
        const saved = readStrStorage(STORAGE_LAST_DEVICE);
        const resolved =
          saved && paired.some((d) => d.address === saved) ? saved : paired[0].address;
        setSelectedAddress(resolved);

        if (
          !autoConnectRanRef.current &&
          readBoolStorage(STORAGE_AUTO_CONNECT, false) &&
          connectionStateRef.current === 'disconnected' &&
          (!liveSnap.connectionState || liveSnap.connectionState === 'disconnected')
        ) {
          autoConnectRanRef.current = true;
          connectToAddress(resolved);
        }
      }
    } catch {
      setFeedbackMsg('Não foi possível listar os dispositivos Bluetooth pareados.');
    } finally {
      setIsRefreshing(false);
    }
  }, [connectToAddress]);

  useEffect(() => {
    loadInitialState();
    refreshDiagnostics();
  }, [loadInitialState, refreshDiagnostics]);

  // Pure Background Mode: suspend all bridge traffic when minimized; sync immediately on resume
  useEffect(() => {
    const syncVisibility = () => {
      const visible = typeof document === 'undefined' ? true : !document.hidden;
      gnssBridge.setUiVisibility(visible);
      if (visible) {
        gnssBridge
          .getTelemetrySnapshot()
          .then((snap) => {
            setSnapshot(snap);
            if (snap.connectionState) {
              setConnectionState(snap.connectionState);
            }
          })
          .catch(() => {});
        Promise.all([
          gnssBridge.getSetupStatus(),
          gnssBridge.getDeviceCompatibilityInfo(),
        ])
          .then(([status, compat]) => {
            setSetupStatus(status);
            setDeviceCompat(compat);
          })
          .catch(() => {});
        refreshDiagnostics();
      }
    };

    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, [refreshDiagnostics]);

  // Listen to native 2 Hz snapshots & connection state changes (zero audio alarm logic in React)
  useEffect(() => {
    let cleanupSnap: (() => Promise<void>) | null = null;
    let cleanupConn: (() => Promise<void>) | null = null;
    let active = true;

    gnssBridge
      .addTelemetrySnapshotListener((snap) => {
        if (!active || (typeof document !== 'undefined' && document.hidden)) return;
        setSnapshot(snap);
      })
      .then((unsub) => {
        if (!active) unsub();
        else cleanupSnap = unsub;
      });

    gnssBridge
      .addConnectionStateListener(({ state }) => {
        if (!active) return;
        setConnectionState(state);
        if (state === 'reconnecting') {
          setFeedbackMsg('Watchdog 5s: queda real detectada. Reconectando automaticamente...');
        } else if (state === 'connected') {
          setFeedbackMsg('Fluxo 10 Hz ativo.');
        }
        refreshDiagnostics();
      })
      .then((unsub) => {
        if (!active) unsub();
        else cleanupConn = unsub;
      });

    return () => {
      active = false;
      if (cleanupSnap) cleanupSnap();
      if (cleanupConn) cleanupConn();
    };
  }, [refreshDiagnostics]);

  // Lightweight 250ms foreground snapshot + diagnostics sync only while visible & connected
  useEffect(() => {
    let tick = 0;
    const timer = window.setInterval(() => {
      const hidden = typeof document !== 'undefined' && document.hidden;
      if (hidden) return;
      if (connectionStateRef.current === 'connected' || connectionStateRef.current === 'reconnecting') {
        gnssBridge
          .getTelemetrySnapshot()
          .then((snap) => {
            setSnapshot(snap);
            if (snap.connectionState) {
              setConnectionState(snap.connectionState);
            }
          })
          .catch(() => {});
        tick += 1;
        if (tick % 2 === 0) {
          refreshDiagnostics();
        }
      }
    }, UI_POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [refreshDiagnostics]);

  const handleRefreshDevices = async () => {
    setFeedbackMsg(null);
    await loadInitialState();
  };

  const handleRequestPermissions = async () => {
    try {
      const perms = await gnssBridge.requestPermissions();
      const [mockEnabled, batteryIgnored] = await Promise.all([
        gnssBridge.isMockLocationEnabled(),
        gnssBridge.isBatteryOptimizationIgnored(),
      ]);
      setSetupStatus((prev) => ({
        ...prev,
        bluetoothPermission: perms.bluetoothPermission,
        locationPermission: perms.locationPermission,
        mockLocationEnabled: mockEnabled,
        batteryOptimizationIgnored: batteryIgnored,
      }));
      if (perms.bluetoothPermission && perms.locationPermission) {
        setFeedbackMsg('Permissões de Bluetooth e Localização concedidas.');
        await loadInitialState();
      } else {
        setFeedbackMsg('Conceda as permissões de Bluetooth e GPS nas configurações do Android.');
      }
    } catch {
      setFeedbackMsg('Falha ao solicitar permissões nativas.');
    }
  };

  const handleOpenDevSettings = async () => {
    try {
      const res = await gnssBridge.openDeveloperSettings();
      setSetupStatus((prev) => ({
        ...prev,
        mockLocationEnabled: res.mockLocationEnabled,
      }));
      setFeedbackMsg(
        res.mockLocationEnabled
          ? 'Local Fictício habilitado para o PitStop GNSS Pro.'
          : 'Nas Opções do Desenvolvedor, selecione PitStop GNSS Pro em "Selecionar app de local fictício".'
      );
    } catch {
      setFeedbackMsg('Abra Ajustes > Sistema > Opções do Desenvolvedor e selecione o PitStop GNSS Pro.');
    }
  };

  const handleRequestBatteryWhitelist = async () => {
    try {
      const res = await gnssBridge.requestIgnoreBatteryOptimizations();
      setSetupStatus((prev) => ({
        ...prev,
        batteryOptimizationIgnored: res.ignored,
      }));
      setFeedbackMsg(
        res.ignored
          ? 'App liberado das restrições de bateria e economia de energia.'
          : 'Confirme "Permitir" no diálogo do Android para manter o SPP 10 Hz sem suspensão.'
      );
    } catch {
      setFeedbackMsg('Não foi possível abrir a lista de otimização de bateria do Android.');
    }
  };

  const handleOpenSystemBluetoothBattery = async () => {
    try {
      await gnssBridge.openSystemBluetoothBatterySettings();
      setFeedbackMsg(
        'Em Informações do App Bluetooth, toque em Bateria -> Irrestrito para eliminar atrasos.'
      );
    } catch {
      setFeedbackMsg(
        'Abra Ajustes > Aplicativos > Mostrar apps do sistema > Bluetooth > Bateria > Irrestrito.'
      );
    }
  };

  const handleOpenLocationSettings = async () => {
    try {
      const res = await gnssBridge.openLocationSettings();
      setDeviceCompat((prev) =>
        prev ? { ...prev, systemLocationEnabled: res.systemLocationEnabled } : prev
      );
      setFeedbackMsg(
        res.systemLocationEnabled
          ? 'Localização do sistema ativada. Bluetooth SPP pronto para uso.'
          : 'Ative a Localização (GPS) do celular para liberar o Bluetooth SPP no Android 9–11.'
      );
    } catch {
      setFeedbackMsg('Abra Ajustes > Localização e ative o GPS do sistema.');
    }
  };

  const handleConnectToggle = async () => {
    setFeedbackMsg(null);

    if (connectionState === 'connected' || connectionState === 'reconnecting') {
      await gnssBridge.disconnectDevice();
      setConnectionState('disconnected');
      setSnapshot(createInitialTelemetrySnapshot());
      setFeedbackMsg('Desconectado. GPS interno do Android restaurado.');
      refreshDiagnostics();
      return;
    }

    await connectToAddress(selectedAddress);
  };

  const isStreamLocked = connectionState === 'connected' || connectionState === 'reconnecting';
  const selectedDeviceName = devices.find((d) => d.address === selectedAddress)?.name;
  const hasSetupAlert =
    !setupStatus.bluetoothPermission ||
    !setupStatus.locationPermission ||
    !setupStatus.mockLocationEnabled;

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100">
      {/* Compact Top Header with Safe Margin from Android Status/Clock Bar */}
      <header className="sticky top-0 z-30 pt-safe-header pb-2.5 bg-black/95 backdrop-blur-md border-b border-slate-800/80 px-3.5 sm:px-6">
        <div className="max-w-6xl mx-auto min-h-[44px] flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={OFFICIAL_LOGO_SRC}
              alt="PitStop GNSS Pro"
              className="h-8 sm:h-9 w-auto object-contain mix-blend-lighten select-none shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-xs sm:text-base font-bold tracking-wide text-white whitespace-nowrap shrink-0">
              PitStop GNSS <span className="text-[#DC2626]">Pro</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] sm:text-xs tabular-nums text-slate-400 whitespace-nowrap">
              {APP_VERSION}
            </span>
            <span aria-hidden="true" className="text-slate-700 text-xs">
              ·
            </span>
            <span className="font-mono text-[11px] sm:text-xs tabular-nums text-slate-300 whitespace-nowrap">
              {connectionState === 'reconnecting'
                ? 'Reconectando'
                : connectionState === 'connected'
                  ? `${snapshot.updateRateHz > 0 ? snapshot.updateRateHz.toFixed(1) : '10.0'} Hz`
                  : 'GPS Interno'}
            </span>
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-expanded={settingsOpen}
              aria-label="Configurações Android e Caixa-Preta"
              title="Configurações Android & Caixa-Preta (.TXT)"
              className={`relative h-9 w-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                settingsOpen
                  ? 'bg-[#DC2626]/20 border-[#DC2626] text-white'
                  : 'bg-[#111827] border-slate-800 hover:border-slate-700 text-slate-200'
              }`}
            >
              <Settings
                className={`w-4 h-4 transition-transform duration-200 ${
                  settingsOpen ? 'rotate-45 text-[#EF4444]' : ''
                }`}
              />
              {hasSetupAlert && (
                <span
                  aria-label="Permissão ou Local Fictício pendente"
                  className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#EF4444] ring-2 ring-black"
                />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Single-Screen Lightweight Technical Layout */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-3.5 sm:px-6 pt-3.5 pb-safe-main space-y-3.5">
        {/* Top Expandable Panel: Android Settings & Blackbox .TXT (above telemetry table) */}
        <BlackboxDiagnosticsPanel
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          setupStatus={setupStatus}
          deviceCompat={deviceCompat}
          snapshot={snapshot}
          diagnostics={diagnostics}
          onRefreshDiagnostics={refreshDiagnostics}
          onRequestPermissions={handleRequestPermissions}
          onOpenDevSettings={handleOpenDevSettings}
          onRequestBatteryWhitelist={handleRequestBatteryWhitelist}
          onOpenSystemBluetoothBattery={handleOpenSystemBluetoothBattery}
          onOpenLocationSettings={handleOpenLocationSettings}
          autoConnectEnabled={autoConnectEnabled}
          onToggleAutoConnect={() => setAutoConnectEnabled((p) => !p)}
          odometerFactor={odometerFactor}
          onChangeOdometerFactor={setOdometerFactor}
          feedbackMsg={feedbackMsg}
        />

        {/* 1. Bluetooth Dropdown + Refresh + Main Connect/Disconnect Button */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-7">
            <DeviceSelectorBar
              devices={devices}
              selectedAddress={selectedAddress}
              onSelectDevice={setSelectedAddress}
              onRefreshDevices={handleRefreshDevices}
              isRefreshing={isRefreshing}
              disabled={isStreamLocked}
            />
          </div>
          <div className="lg:col-span-5">
            <PrimaryConnectButton
              connectionState={connectionState}
              hasSelectedDevice={!!selectedAddress}
              onConnectToggle={handleConnectToggle}
            />
          </div>
        </div>

        {/* 2. Direct Color-Coded Status Strip */}
        <LiveStatusCard
          connectionState={connectionState}
          snapshot={snapshot}
          diagnostics={diagnostics}
          selectedDeviceName={selectedDeviceName}
        />

        {/* 3. Live 2-Column Technical Telemetry Table in Portuguese */}
        <TelemetryTable
          snapshot={snapshot}
          diagnostics={diagnostics}
          onRefreshDiagnostics={refreshDiagnostics}
        />

        {/* Clean Signature Footer */}
        <footer className="pt-3 border-t border-slate-800/80 flex items-center justify-center">
          <span className="font-medium text-xs text-slate-400">
            PitStop-Sports · Desenvolvido por Márlon Zill
          </span>
        </footer>
      </main>
    </div>
  );
}
