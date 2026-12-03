import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Gauge,
  Satellite,
  Terminal,
} from 'lucide-react';
import { BlackboxDiagnosticsPanel } from './components/BlackboxDiagnosticsPanel';
import {
  DeviceSelectorBar,
  PrimaryConnectButton,
  RallySettingsAccordion,
} from './components/ConnectionPanel';
import { GnssStatusTab } from './components/GnssStatusTab';
import { LiveStatusCard } from './components/LiveStatusCard';
import { NmeaTerminalTab } from './components/NmeaTerminalTab';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SatellitesTab } from './components/SatellitesTab';
import { gnssBridge } from './services/gnssBridge';
import type {
  ActiveTab,
  AndroidSetupStatus,
  BlackboxDiagnostics,
  BluetoothDeviceInfo,
  ConnectionState,
  DeviceCompatibilityInfo,
  GnssTelemetry,
  NmeaLogEntry,
  ReceiverBatteryInfo,
  SatelliteInfo,
} from './types/gnss';
import { createInitialTelemetry, NmeaStreamParser } from './utils/nmeaParser';
import {
  playLowBatteryAlert,
  playSignalLossAlarm,
  resetLowBatteryAlertCooldown,
  unlockAudioContext,
} from './utils/soundAlert';

const OFFICIAL_LOGO_SRC =
  '/assets/aistudio/seedream-5.0-flash_Using_the_exact_layout_metallic_chrome_and_crimson_red_typography_style_and_pure-0_fdd5a4e6.jpg';

const MAX_TERMINAL_LOGS = 250;
const UI_THROTTLE_MS = 500;
const WATCHDOG_ALARM_MS = 3000;
const STORAGE_LAST_DEVICE = 'pitstop_last_device_address';
const STORAGE_AUTO_CONNECT = 'pitstop_auto_connect';
const STORAGE_SOUND_ALERT = 'pitstop_sound_alert';
const STORAGE_STATIC_HOLD = 'pitstop_static_hold_v2';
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
  const [activeTab, setActiveTab] = useState<ActiveTab>('status');
  const [devices, setDevices] = useState<BluetoothDeviceInfo[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<string>(() =>
    readStrStorage(STORAGE_LAST_DEVICE)
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');

  const [autoConnectEnabled, setAutoConnectEnabled] = useState<boolean>(() =>
    readBoolStorage(STORAGE_AUTO_CONNECT, false)
  );
  const [soundAlertEnabled, setSoundAlertEnabled] = useState<boolean>(() =>
    readBoolStorage(STORAGE_SOUND_ALERT, true)
  );
  const [staticHoldEnabled, setStaticHoldEnabled] = useState<boolean>(() =>
    readBoolStorage(STORAGE_STATIC_HOLD, false)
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

  const [telemetry, setTelemetry] = useState<GnssTelemetry>(() => createInitialTelemetry());
  const [satellites, setSatellites] = useState<SatelliteInfo[]>([]);
  const [nmeaLogs, setNmeaLogs] = useState<NmeaLogEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<BlackboxDiagnostics | null>(null);
  const [btBattery, setBtBattery] = useState<ReceiverBatteryInfo | null>(null);
  const [isTerminalPaused, setIsTerminalPaused] = useState(false);

  const parserRef = useRef<NmeaStreamParser>(new NmeaStreamParser());
  const logSeqRef = useRef(0);
  const pausedRef = useRef(false);
  pausedRef.current = isTerminalPaused;

  const pendingUiRef = useRef<{ telemetry: GnssTelemetry; satellites: SatelliteInfo[] } | null>(null);
  const pendingLogsRef = useRef<NmeaLogEntry[]>([]);

  const autoConnectRanRef = useRef(false);
  const lastPacketAtRef = useRef<number>(0);
  const hadFixInSessionRef = useRef<boolean>(false);
  const connectionStateRef = useRef<ConnectionState>(connectionState);
  connectionStateRef.current = connectionState;

  const soundAlertRef = useRef(soundAlertEnabled);
  soundAlertRef.current = soundAlertEnabled;

  const refreshDiagnostics = useCallback(async () => {
    try {
      const diag = await gnssBridge.getBlackboxDiagnostics();
      setDiagnostics(diag);
    } catch {
      // Ignore bridge errors when plugin isn't active
    }
  }, []);

  // Persist rally cockpit settings in localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_AUTO_CONNECT, String(autoConnectEnabled));
      window.localStorage.setItem(STORAGE_SOUND_ALERT, String(soundAlertEnabled));
      window.localStorage.setItem(STORAGE_STATIC_HOLD, String(staticHoldEnabled));
      window.localStorage.setItem(STORAGE_ODOMETER_FACTOR, String(odometerFactor));
      if (selectedAddress) {
        window.localStorage.setItem(STORAGE_LAST_DEVICE, selectedAddress);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [autoConnectEnabled, soundAlertEnabled, staticHoldEnabled, odometerFactor, selectedAddress]);

  // Sync live options to parser & native ForegroundService
  useEffect(() => {
    parserRef.current.setOptions({ staticHoldEnabled, odometerFactor });
    gnssBridge.setGnssOptions({
      staticHoldEnabled,
      odometerFactor,
      soundAlertEnabled,
    });
  }, [staticHoldEnabled, odometerFactor, soundAlertEnabled]);

  const connectToAddress = useCallback(
    async (address: string) => {
      if (!address) return;
      unlockAudioContext();
      setFeedbackMsg(null);
      setConnectionState('connecting');
      hadFixInSessionRef.current = false;
      lastPacketAtRef.current = Date.now();

      try {
        const res = await gnssBridge.connectDevice(address, {
          staticHoldEnabled,
          odometerFactor,
          soundAlertEnabled,
        });
        if (res.connected) {
          setConnectionState('connected');
          lastPacketAtRef.current = Date.now();
          setFeedbackMsg(`Conectado a ${res.deviceName}. Foreground Service 10 Hz ativo.`);
          gnssBridge
            .getReceiverBattery()
            .then((info) => {
              if (info.status !== 'unknown' || info.percent !== null) {
                setBtBattery(info);
              }
            })
            .catch(() => {});
          refreshDiagnostics();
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
    [staticHoldEnabled, odometerFactor, soundAlertEnabled, refreshDiagnostics]
  );

  const loadInitialState = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [status, paired, compat] = await Promise.all([
        gnssBridge.getSetupStatus(),
        gnssBridge.getPairedDevices(),
        gnssBridge.getDeviceCompatibilityInfo(),
      ]);
      setSetupStatus(status);
      setDevices(paired);
      setDeviceCompat(compat);

      if (paired.length > 0) {
        const saved = readStrStorage(STORAGE_LAST_DEVICE);
        const resolved =
          saved && paired.some((d) => d.address === saved) ? saved : paired[0].address;
        setSelectedAddress(resolved);

        if (
          !autoConnectRanRef.current &&
          readBoolStorage(STORAGE_AUTO_CONNECT, false) &&
          connectionStateRef.current === 'disconnected'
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

  // Pure Background Mode: notify native plugin immediately on WebView visibilitychange
  useEffect(() => {
    const syncVisibility = () => {
      const visible = typeof document === 'undefined' ? true : !document.hidden;
      gnssBridge.setUiVisibility(visible);
      if (visible) {
        if (pendingUiRef.current) {
          setTelemetry(pendingUiRef.current.telemetry);
          setSatellites(pendingUiRef.current.satellites);
          pendingUiRef.current = null;
        }
        if (pendingLogsRef.current.length > 0) {
          const batch = pendingLogsRef.current;
          pendingLogsRef.current = [];
          setNmeaLogs((prev) => {
            const next = [...batch, ...prev];
            return next.length > MAX_TERMINAL_LOGS ? next.slice(0, MAX_TERMINAL_LOGS) : next;
          });
        }
        gnssBridge
          .getReceiverBattery()
          .then((info) => {
            if (info.status !== 'unknown' || info.percent !== null) {
              setBtBattery(info);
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

  // NMEA stream + Native Watchdog + Bluetooth Battery listener (parsed immediately, UI buffered to 500ms / 2 Hz)
  useEffect(() => {
    let cleanupNmea: (() => Promise<void>) | null = null;
    let cleanupConn: (() => Promise<void>) | null = null;
    let cleanupBat: (() => Promise<void>) | null = null;
    let active = true;

    gnssBridge
      .addNmeaListener(({ sentence, timestamp }) => {
        if (!active) return;
        lastPacketAtRef.current = Date.now();

        const parsed = parserRef.current.ingestSentence(sentence, timestamp);
        if (parsed.telemetry.fixQuality > 0) {
          hadFixInSessionRef.current = true;
        } else if (hadFixInSessionRef.current && soundAlertRef.current) {
          playSignalLossAlarm();
        }

        if (parsed.telemetry.receiverBatteryLow && soundAlertRef.current) {
          playLowBatteryAlert();
        }

        // Skip React UI buffering entirely if app is in background
        if (typeof document !== 'undefined' && document.hidden) {
          return;
        }

        pendingUiRef.current = {
          telemetry: parsed.telemetry,
          satellites: parsed.satellites,
        };

        if (!pausedRef.current) {
          logSeqRef.current += 1;
          const timeLabel = new Date(timestamp).toLocaleTimeString('pt-BR', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          const entry: NmeaLogEntry = {
            id: logSeqRef.current,
            timestamp: timeLabel,
            sentence,
            talker: parsed.talker,
            type: parsed.type,
          };
          pendingLogsRef.current.unshift(entry);
          if (pendingLogsRef.current.length > MAX_TERMINAL_LOGS) {
            pendingLogsRef.current.length = MAX_TERMINAL_LOGS;
          }
        }
      })
      .then((unsub) => {
        if (!active) unsub();
        else cleanupNmea = unsub;
      });

    gnssBridge
      .addConnectionStateListener(({ state }) => {
        if (!active) return;
        setConnectionState(state);
        if (state === 'reconnecting') {
          setFeedbackMsg('Watchdog 3000ms: perda de fluxo detectada. Reconectando automaticamente...');
          if (soundAlertRef.current) {
            playSignalLossAlarm();
          }
        } else if (state === 'connected') {
          lastPacketAtRef.current = Date.now();
          setFeedbackMsg('Fluxo 10 Hz restabelecido com sucesso.');
        }
        refreshDiagnostics();
      })
      .then((unsub) => {
        if (!active) unsub();
        else cleanupConn = unsub;
      });

    gnssBridge
      .addReceiverBatteryListener((info) => {
        if (!active) return;
        if (info.isLow && soundAlertRef.current) {
          playLowBatteryAlert();
        }
        if (typeof document !== 'undefined' && document.hidden) return;
        setBtBattery(info);
      })
      .then((unsub) => {
        if (!active) unsub();
        else cleanupBat = unsub;
      });

    return () => {
      active = false;
      if (cleanupNmea) cleanupNmea();
      if (cleanupConn) cleanupConn();
      if (cleanupBat) cleanupBat();
    };
  }, [refreshDiagnostics]);

  // Foreground 500ms (2 Hz) UI Refresh Loop + Blackbox Polling + 3000ms Safety Alarm
  useEffect(() => {
    const timer = window.setInterval(() => {
      const hidden = typeof document !== 'undefined' && document.hidden;

      if (!hidden) {
        if (pendingUiRef.current) {
          setTelemetry(pendingUiRef.current.telemetry);
          setSatellites(pendingUiRef.current.satellites);
          pendingUiRef.current = null;
        }
        if (pendingLogsRef.current.length > 0) {
          const batch = pendingLogsRef.current;
          pendingLogsRef.current = [];
          setNmeaLogs((prev) => {
            const next = [...batch, ...prev];
            return next.length > MAX_TERMINAL_LOGS ? next.slice(0, MAX_TERMINAL_LOGS) : next;
          });
        }
        if (connectionStateRef.current === 'connected' || connectionStateRef.current === 'reconnecting') {
          refreshDiagnostics();
        }
      }

      if (
        (connectionStateRef.current === 'connected' || connectionStateRef.current === 'reconnecting') &&
        soundAlertRef.current
      ) {
        const elapsed = Date.now() - lastPacketAtRef.current;
        if (lastPacketAtRef.current > 0 && elapsed > WATCHDOG_ALARM_MS) {
          playSignalLossAlarm();
        }
      }
    }, UI_THROTTLE_MS);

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
          ? 'Modo Rally 100%: app liberado das restrições de bateria e economia de energia.'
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
        'Em Informações do App Bluetooth, toque em Bateria -> Irrestrito para eliminar atrasos de 10–20s.'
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
    unlockAudioContext();
    setFeedbackMsg(null);

    if (connectionState === 'connected' || connectionState === 'reconnecting') {
      await gnssBridge.disconnectDevice();
      parserRef.current.reset();
      pendingUiRef.current = null;
      pendingLogsRef.current = [];
      hadFixInSessionRef.current = false;
      resetLowBatteryAlertCooldown();
      setConnectionState('disconnected');
      setTelemetry(createInitialTelemetry());
      setSatellites([]);
      setBtBattery(null);
      setFeedbackMsg('Desconectado. GPS interno do Android restaurado.');
      refreshDiagnostics();
      return;
    }

    await connectToAddress(selectedAddress);
  };

  const handleClearLogs = () => {
    setNmeaLogs([]);
  };

  const handleDownloadLogs = () => {
    if (nmeaLogs.length === 0) return;
    const ordered = [...nmeaLogs].reverse();
    const content = ordered.map((l) => l.sentence).join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    link.href = url;
    link.download = `pitstop-gnss-nmea-${stamp}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: 'status', label: 'GNSS Status', icon: <Gauge className="w-5 h-5" /> },
    { id: 'satellites', label: 'Satélites', icon: <Satellite className="w-5 h-5" /> },
    { id: 'terminal', label: 'Terminal NMEA', icon: <Terminal className="w-5 h-5" /> },
  ];

  const isStreamLocked = connectionState === 'connected' || connectionState === 'reconnecting';

  const effectiveBattery = useMemo<ReceiverBatteryInfo | null>(() => {
    if (!isStreamLocked && !btBattery && telemetry.receiverBatteryStatus === 'unknown') {
      return null;
    }
    const percent =
      btBattery?.percent ??
      telemetry.receiverBatteryPercent ??
      diagnostics?.receiverBatteryPercent ??
      null;
    const isLow =
      Boolean(btBattery?.isLow) ||
      telemetry.receiverBatteryLow ||
      Boolean(diagnostics?.receiverBatteryLow) ||
      (percent !== null && percent < 20);
    const status = isLow
      ? 'low'
      : percent !== null
        ? 'ok'
        : btBattery?.status && btBattery.status !== 'unknown'
          ? btBattery.status
          : telemetry.receiverBatteryStatus !== 'unknown'
            ? telemetry.receiverBatteryStatus
            : diagnostics?.receiverBatteryStatus || 'unknown';
    const source =
      btBattery?.source ||
      telemetry.receiverBatterySource ||
      diagnostics?.receiverBatterySource ||
      '';
    const temperatureC =
      telemetry.receiverTempC ??
      btBattery?.temperatureC ??
      diagnostics?.receiverTempC ??
      null;

    return {
      percent,
      status,
      isLow,
      source,
      temperatureC,
      updatedAtMs: btBattery?.updatedAtMs || 0,
    };
  }, [isStreamLocked, btBattery, telemetry, diagnostics]);

  // Discrete audio reminder whenever merged battery state becomes low while visible
  useEffect(() => {
    if (isStreamLocked && effectiveBattery?.isLow && soundAlertEnabled) {
      playLowBatteryAlert();
    }
  }, [isStreamLocked, effectiveBattery?.isLow, soundAlertEnabled]);

  // Authoritative frequency from Java LocationManager ($GPGGA/$GNGGA/$GPRMC/$GNRMC) decoupled from 500ms UI
  const telemetryWithRealHz = useMemo<GnssTelemetry>(() => {
    const javaHz = diagnostics?.androidInjectHz ?? 0;
    const realHz = isStreamLocked && javaHz > 0 ? javaHz : telemetry.updateRateHz;
    if (realHz === telemetry.updateRateHz) return telemetry;
    return { ...telemetry, updateRateHz: realHz };
  }, [diagnostics?.androidInjectHz, isStreamLocked, telemetry]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100">
      {/* Sticky Compact Top Header with Android Safe-Area Top Inset */}
      <header className="sticky top-0 z-30 pt-safe-header pb-2 bg-black/95 backdrop-blur-md border-b border-slate-800/80 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto min-h-[44px] flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('status');
            }}
            className="flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <img
              src={OFFICIAL_LOGO_SRC}
              alt="PitStop GNSS Pro"
              className="h-9 w-auto object-contain mix-blend-lighten select-none shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-sm sm:text-base font-bold tracking-wide text-white">
              PitStop GNSS <span className="text-[#DC2626]">Pro</span>
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6" aria-label="Navegação Principal">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-[#DC2626] text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span
              className={`${
                effectiveBattery?.isLow ? 'hidden sm:inline' : 'inline'
              } font-mono text-[11px] sm:text-xs tabular-nums text-slate-300 whitespace-nowrap`}
            >
              {connectionState === 'reconnecting'
                ? '● Reconectando'
                : connectionState === 'connected'
                  ? `● ${telemetryWithRealHz.updateRateHz > 0 ? telemetryWithRealHz.updateRateHz.toFixed(1) : '10.0'} Hz`
                  : '○ GPS Interno'}
            </span>

            {isStreamLocked && effectiveBattery && (
              effectiveBattery.isLow ? (
                <span
                  title="Bateria do receptor Garmin GLO 2 baixa — conecte o cabo 12V"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#DC2626]/20 border border-[#DC2626] text-red-400 font-mono text-[10px] sm:text-xs font-bold tracking-tight animate-pulse whitespace-nowrap"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    BATERIA GLO 2 BAIXA
                    {effectiveBattery.percent !== null ? ` (${effectiveBattery.percent}%)` : ''}
                  </span>
                </span>
              ) : effectiveBattery.percent !== null ? (
                <span
                  title={`Bateria do receptor GNSS (${effectiveBattery.source || 'Bluetooth'})`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-950/50 border border-emerald-700/60 font-mono text-[11px] sm:text-xs font-semibold tabular-nums text-white whitespace-nowrap"
                >
                  {effectiveBattery.percent >= 75 ? (
                    <BatteryFull className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : effectiveBattery.percent >= 35 ? (
                    <BatteryMedium className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <BatteryLow className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span>{effectiveBattery.percent}%</span>
                </span>
              ) : effectiveBattery.status === 'ok' ? (
                <span
                  title="Alimentação do receptor GNSS normal ($PGRMT)"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-950/50 border border-emerald-700/60 font-mono text-[11px] sm:text-xs font-semibold text-emerald-300 whitespace-nowrap"
                >
                  <BatteryFull className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>OK</span>
                </span>
              ) : (
                <span
                  title="Aguardando status de bateria do receptor GNSS"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-900 border border-slate-700/70 font-mono text-[11px] sm:text-xs text-slate-400 whitespace-nowrap"
                >
                  <Battery className="w-3.5 h-3.5 shrink-0" />
                  <span>--</span>
                </span>
              )
            )}

            <PWAInstallButton />
          </div>
        </div>
      </header>

      {/* Main Rally Cockpit Content (No giant top clutter banner) */}
      <main id="top" className="flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-6 pt-3.5 pb-safe-main space-y-3.5">
        {/* Prominent Color-Coded Live Status Card */}
        <LiveStatusCard connectionState={connectionState} telemetry={telemetryWithRealHz} />

        {/* Cockpit Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Desktop Left Column: Selector + 56px CTA + Collapsible Android Settings */}
          <div className="hidden lg:block lg:col-span-4 space-y-3.5">
            <DeviceSelectorBar
              devices={devices}
              selectedAddress={selectedAddress}
              onSelectDevice={setSelectedAddress}
              onRefreshDevices={handleRefreshDevices}
              isRefreshing={isRefreshing}
              disabled={isStreamLocked}
            />

            <PrimaryConnectButton
              connectionState={connectionState}
              hasSelectedDevice={!!selectedAddress}
              onConnectToggle={handleConnectToggle}
            />

            <RallySettingsAccordion
              setupStatus={setupStatus}
              deviceCompat={deviceCompat}
              onRequestPermissions={handleRequestPermissions}
              onOpenDevSettings={handleOpenDevSettings}
              onRequestBatteryWhitelist={handleRequestBatteryWhitelist}
              onOpenSystemBluetoothBattery={handleOpenSystemBluetoothBattery}
              onOpenLocationSettings={handleOpenLocationSettings}
              autoConnectEnabled={autoConnectEnabled}
              onToggleAutoConnect={() => setAutoConnectEnabled((p) => !p)}
              soundAlertEnabled={soundAlertEnabled}
              onToggleSoundAlert={() => {
                unlockAudioContext();
                setSoundAlertEnabled((p) => !p);
              }}
              onTestSoundAlert={() => {
                unlockAudioContext();
                playSignalLossAlarm();
              }}
              staticHoldEnabled={staticHoldEnabled}
              onToggleStaticHold={() => setStaticHoldEnabled((p) => !p)}
              odometerFactor={odometerFactor}
              onChangeOdometerFactor={setOdometerFactor}
              feedbackMsg={feedbackMsg}
            />

            <BlackboxDiagnosticsPanel
              diagnostics={diagnostics}
              staticHoldEnabled={staticHoldEnabled}
              receiverBattery={effectiveBattery}
            />
          </div>

          {/* Main Tab Area */}
          <div className="lg:col-span-8 space-y-3.5">
            {activeTab === 'status' && (
              <>
                {/* Mobile 1-Line Selector + Immediate Connect/Disconnect CTA above speedometer */}
                <div className="lg:hidden space-y-2.5">
                  <DeviceSelectorBar
                    devices={devices}
                    selectedAddress={selectedAddress}
                    onSelectDevice={setSelectedAddress}
                    onRefreshDevices={handleRefreshDevices}
                    isRefreshing={isRefreshing}
                    disabled={isStreamLocked}
                  />
                  <PrimaryConnectButton
                    connectionState={connectionState}
                    hasSelectedDevice={!!selectedAddress}
                    onConnectToggle={handleConnectToggle}
                  />
                </div>

                {/* Giant Speedometer + Coords + Altitude + Satellites */}
                <GnssStatusTab telemetry={telemetryWithRealHz} />

                {/* Mobile Collapsible Settings & Android Diagnostics + Blackbox */}
                <div className="lg:hidden space-y-3">
                  <RallySettingsAccordion
                    setupStatus={setupStatus}
                    deviceCompat={deviceCompat}
                    onRequestPermissions={handleRequestPermissions}
                    onOpenDevSettings={handleOpenDevSettings}
                    onRequestBatteryWhitelist={handleRequestBatteryWhitelist}
                    onOpenSystemBluetoothBattery={handleOpenSystemBluetoothBattery}
                    onOpenLocationSettings={handleOpenLocationSettings}
                    autoConnectEnabled={autoConnectEnabled}
                    onToggleAutoConnect={() => setAutoConnectEnabled((p) => !p)}
                    soundAlertEnabled={soundAlertEnabled}
                    onToggleSoundAlert={() => {
                      unlockAudioContext();
                      setSoundAlertEnabled((p) => !p);
                    }}
                    onTestSoundAlert={() => {
                      unlockAudioContext();
                      playSignalLossAlarm();
                    }}
                    staticHoldEnabled={staticHoldEnabled}
                    onToggleStaticHold={() => setStaticHoldEnabled((p) => !p)}
                    odometerFactor={odometerFactor}
                    onChangeOdometerFactor={setOdometerFactor}
                    feedbackMsg={feedbackMsg}
                  />

                  <BlackboxDiagnosticsPanel
                    diagnostics={diagnostics}
                    staticHoldEnabled={staticHoldEnabled}
                    receiverBattery={effectiveBattery}
                  />
                </div>
              </>
            )}

            {activeTab === 'satellites' && (
              <SatellitesTab
                satellites={satellites}
                satellitesInUse={telemetry.satellitesInUse}
                satellitesVisible={telemetry.satellitesVisible}
              />
            )}

            {activeTab === 'terminal' && (
              <NmeaTerminalTab
                logs={nmeaLogs}
                bytesPerSec={telemetry.bytesPerSec}
                isPaused={isTerminalPaused}
                onTogglePause={() => setIsTerminalPaused((p) => !p)}
                onClearLogs={handleClearLogs}
                onDownloadLogs={handleDownloadLogs}
              />
            )}
          </div>
        </div>

        {/* Clean Signature Footer */}
        <footer className="pt-4 border-t border-slate-800/80 flex items-center justify-center sm:justify-start">
          <div className="flex items-center gap-3">
            <img
              src={OFFICIAL_LOGO_SRC}
              alt="PitStop GNSS Pro"
              className="h-8 w-auto object-contain mix-blend-lighten select-none shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-medium text-xs text-slate-300">
              PitStop-Sports · Desenvolvido por Márlon Zill
            </span>
          </div>
        </footer>
      </main>

      {/* Mobile Bottom 3-Tab Bar with Android System Navigation Safe Area */}
      <nav
        aria-label="Abas do Painel GNSS"
        className="fixed bottom-0 left-0 right-0 z-40 md:hidden bg-[#0B0F17]/95 backdrop-blur-md border-t border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-3 h-[56px]">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
                  isActive ? 'text-[#DC2626]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.icon}
                <span className="text-[11px] font-semibold tracking-tight leading-none mt-0.5">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
