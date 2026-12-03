import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge, Satellite, Terminal } from 'lucide-react';
import { ConnectionPanel } from './components/ConnectionPanel';
import { GnssStatusTab } from './components/GnssStatusTab';
import { NmeaTerminalTab } from './components/NmeaTerminalTab';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SatellitesTab } from './components/SatellitesTab';
import { gnssBridge } from './services/gnssBridge';
import type {
  ActiveTab,
  AndroidSetupStatus,
  BluetoothDeviceInfo,
  ConnectionState,
  GnssTelemetry,
  NmeaLogEntry,
  SatelliteInfo,
} from './types/gnss';
import { createInitialTelemetry, NmeaStreamParser } from './utils/nmeaParser';

const OFFICIAL_LOGO_SRC =
  '/assets/aistudio/seedream-5.0-flash_Using_the_exact_layout_metallic_chrome_and_crimson_red_typography_style_and_pure-0_fdd5a4e6.jpg';

const MAX_TERMINAL_LOGS = 250;

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('status');
  const [devices, setDevices] = useState<BluetoothDeviceInfo[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<string>('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [connectedDeviceName, setConnectedDeviceName] = useState<string | null>(null);

  const [staticHoldEnabled, setStaticHoldEnabled] = useState(true);
  const [odometerFactor, setOdometerFactor] = useState(1.0);

  const [setupStatus, setSetupStatus] = useState<AndroidSetupStatus>({
    bluetoothPermission: false,
    locationPermission: false,
    mockLocationEnabled: false,
    batteryOptimizationIgnored: false,
    isNativeAndroid: false,
  });
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<GnssTelemetry>(() => createInitialTelemetry());
  const [satellites, setSatellites] = useState<SatelliteInfo[]>([]);
  const [nmeaLogs, setNmeaLogs] = useState<NmeaLogEntry[]>([]);
  const [isTerminalPaused, setIsTerminalPaused] = useState(false);

  const parserRef = useRef<NmeaStreamParser>(new NmeaStreamParser());
  const logSeqRef = useRef(0);
  const pausedRef = useRef(false);
  pausedRef.current = isTerminalPaused;

  useEffect(() => {
    parserRef.current.setOptions({ staticHoldEnabled, odometerFactor });
    gnssBridge.setGnssOptions({ staticHoldEnabled, odometerFactor });
  }, [staticHoldEnabled, odometerFactor]);

  const loadInitialState = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [status, paired] = await Promise.all([
        gnssBridge.getSetupStatus(),
        gnssBridge.getPairedDevices(),
      ]);
      setSetupStatus(status);
      setDevices(paired);
      if (paired.length > 0) {
        setSelectedAddress((prev) =>
          prev && paired.some((d) => d.address === prev) ? prev : paired[0].address
        );
      }
    } catch {
      setFeedbackMsg('Não foi possível listar os dispositivos Bluetooth pareados.');
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadInitialState();
  }, [loadInitialState]);

  useEffect(() => {
    let cleanupNmea: (() => Promise<void>) | null = null;
    let cleanupConn: (() => Promise<void>) | null = null;
    let active = true;

    gnssBridge
      .addNmeaListener(({ sentence, timestamp }) => {
        if (!active) return;
        const parsed = parserRef.current.ingestSentence(sentence, timestamp);
        setTelemetry(parsed.telemetry);
        setSatellites(parsed.satellites);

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
          setNmeaLogs((prev) => {
            const next = [entry, ...prev];
            return next.length > MAX_TERMINAL_LOGS ? next.slice(0, MAX_TERMINAL_LOGS) : next;
          });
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
          setFeedbackMsg('Watchdog 500ms: perda de fluxo detectada. Reconectando receptor automaticamente...');
        } else if (state === 'connected') {
          setFeedbackMsg('Fluxo 10 Hz restabelecido com sucesso.');
        }
      })
      .then((unsub) => {
        if (!active) unsub();
        else cleanupConn = unsub;
      });

    return () => {
      active = false;
      if (cleanupNmea) cleanupNmea();
      if (cleanupConn) cleanupConn();
    };
  }, []);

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
          : 'Confirme "Permitir" no diálogo do Android para manter o SPP 10 Hz em segundo plano sem suspensão.'
      );
    } catch {
      setFeedbackMsg('Não foi possível abrir a lista de otimização de bateria do Android.');
    }
  };

  const handleConnectToggle = async () => {
    setFeedbackMsg(null);
    if (connectionState === 'connected' || connectionState === 'reconnecting') {
      await gnssBridge.disconnectDevice();
      parserRef.current.reset();
      setConnectionState('disconnected');
      setConnectedDeviceName(null);
      setTelemetry(createInitialTelemetry());
      setSatellites([]);
      setFeedbackMsg('Desconectado. WakeLock liberado e GPS interno do Android restaurado.');
      return;
    }

    if (!selectedAddress) return;
    setConnectionState('connecting');
    try {
      const res = await gnssBridge.connectDevice(selectedAddress, {
        staticHoldEnabled,
        odometerFactor,
      });
      if (res.connected) {
        setConnectionState('connected');
        setConnectedDeviceName(res.deviceName);
        setFeedbackMsg(
          `Conectado a ${res.deviceName}. Modo Rally 10 Hz (64-bit + WakeLock + Watchdog 500ms) ativo.`
        );
      } else {
        setConnectionState('disconnected');
        setFeedbackMsg('Não foi possível conectar ao receptor Bluetooth.');
      }
    } catch {
      setConnectionState('disconnected');
      setFeedbackMsg('Erro de conexão SPP. Verifique se o receptor está ligado e pareado.');
    }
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

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100">
      {/* Sticky Compact Top Bar (48px, 3-zone contract) */}
      <header className="sticky top-0 z-30 h-12 bg-black/95 backdrop-blur-md border-b border-slate-800/80 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto h-full flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Official Pure-Black PitStop GNSS Pro Emblem (mix-blend-lighten) */}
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

          {/* Zone 2: Desktop Single-Line Tab Navigation */}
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

          {/* Zone 3: Primary Header Status / PWA Install */}
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline font-mono text-xs tabular-nums text-slate-300 whitespace-nowrap">
              {connectionState === 'reconnecting'
                ? '● Reconectando'
                : connectionState === 'connected'
                  ? `● ${telemetry.updateRateHz > 0 ? telemetry.updateRateHz.toFixed(1) : '10.0'} Hz`
                  : '○ GPS Interno'}
            </span>
            <PWAInstallButton />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-4 pb-24 md:pb-8 space-y-5">
        {/* Opening Visual Highlight Banner with New PitStop GNSS Pro Logo (mix-blend-lighten) */}
        <div className="relative rounded-2xl overflow-hidden border border-slate-800/90 bg-gradient-to-r from-[#06080D] via-[#111827] to-[#0B0F17] px-5 sm:px-7 py-4 sm:py-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <div className="text-xs font-medium text-[#EF4444]">
              Engenharia GNSS · 64-bit Double · Zero Economia de Energia
            </div>
            <h1 className="font-display text-xl sm:text-3xl font-bold text-white tracking-tight mt-0.5">
              Garmin GLO 2 &amp; Provedor GNSS 10 Hz
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-xl">
              Assuma o GPS do Android com 8 casas decimais, WakeLock ativo e trava anti-deriva de largada.
            </p>
          </div>
          <div className="shrink-0 flex items-center justify-center">
            <img
              src={OFFICIAL_LOGO_SRC}
              alt="PitStop GNSS Pro"
              className="h-24 sm:h-28 w-auto object-contain mix-blend-lighten select-none"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>

        {/* Responsive Cockpit Grid: Left Connector + Right Tab Viewport */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Connector Panel: Always visible on Desktop left column; visible on Mobile inside GNSS Status tab */}
          <div className={`lg:col-span-4 ${activeTab === 'status' ? 'block' : 'hidden lg:block'}`}>
            <ConnectionPanel
              devices={devices}
              selectedAddress={selectedAddress}
              onSelectDevice={setSelectedAddress}
              onRefreshDevices={handleRefreshDevices}
              isRefreshing={isRefreshing}
              connectionState={connectionState}
              connectedDeviceName={connectedDeviceName}
              onConnectToggle={handleConnectToggle}
              setupStatus={setupStatus}
              onRequestPermissions={handleRequestPermissions}
              onOpenDevSettings={handleOpenDevSettings}
              onRequestBatteryWhitelist={handleRequestBatteryWhitelist}
              staticHoldEnabled={staticHoldEnabled}
              onToggleStaticHold={() => setStaticHoldEnabled((prev) => !prev)}
              odometerFactor={odometerFactor}
              onChangeOdometerFactor={setOdometerFactor}
              feedbackMsg={feedbackMsg}
            />
          </div>

          {/* Active Tab Content */}
          <div className="lg:col-span-8">
            {activeTab === 'status' && (
              <GnssStatusTab telemetry={telemetry} connectionState={connectionState} />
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

        {/* Brand Signature Footer */}
        <footer className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <img
              src={OFFICIAL_LOGO_SRC}
              alt="PitStop GNSS Pro"
              className="h-9 w-auto object-contain mix-blend-lighten select-none shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-medium text-slate-300">
              PitStop-Sports · Desenvolvido por Márlon Zill
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            com.pitstop.gnss · NMEA 0183 / Mock Provider
          </span>
        </footer>
      </main>

      {/* Mobile Bottom 3-Tab Bar (60px, Thumb Zone) */}
      <nav
        aria-label="Abas do Painel GNSS"
        className="fixed bottom-0 left-0 right-0 z-40 md:hidden h-[60px] bg-[#0B0F17]/95 backdrop-blur-md border-t border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-3 h-full">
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
