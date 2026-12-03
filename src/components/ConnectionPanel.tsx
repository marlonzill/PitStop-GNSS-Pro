import React, { useState } from 'react';
import {
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Wrench,
  BatteryCharging,
  Lock,
  ChevronDown,
  Volume2,
  Zap,
  Smartphone,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AndroidSetupStatus,
  BluetoothDeviceInfo,
  ConnectionState,
  DeviceCompatibilityInfo,
} from '../types/gnss';

interface DeviceSelectorBarProps {
  devices: BluetoothDeviceInfo[];
  selectedAddress: string;
  onSelectDevice: (address: string) => void;
  onRefreshDevices: () => void;
  isRefreshing: boolean;
  disabled: boolean;
}

export const DeviceSelectorBar: React.FC<DeviceSelectorBarProps> = ({
  devices,
  selectedAddress,
  onSelectDevice,
  onRefreshDevices,
  isRefreshing,
  disabled,
}) => {
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1 min-w-0">
        <Bluetooth className="w-4 h-4 text-[#DC2626] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <select
          aria-label="Selecionar receptor Bluetooth GNSS"
          value={selectedAddress}
          disabled={disabled || devices.length === 0}
          onChange={(e) => onSelectDevice(e.target.value)}
          className="w-full min-h-[48px] pl-10 pr-8 py-2.5 rounded-xl bg-[#111827] border border-slate-800 text-sm font-semibold text-white appearance-none truncate focus:outline-none focus:border-[#DC2626] disabled:opacity-60 cursor-pointer"
        >
          {devices.length === 0 ? (
            <option value="">Nenhum receptor pareado encontrado</option>
          ) : (
            devices.map((dev) => {
              const tag =
                dev.deviceType === 'garmin'
                  ? ' (10 Hz · Recomendado)'
                  : dev.maxRateHz
                    ? ` (${dev.maxRateHz} Hz)`
                    : '';
              return (
                <option key={dev.address} value={dev.address} className="bg-[#111827] text-white">
                  {dev.name}
                  {tag}
                </option>
              );
            })
          )}
        </select>
        <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      </div>

      <button
        type="button"
        onClick={onRefreshDevices}
        disabled={isRefreshing || disabled}
        aria-label="Atualizar lista de dispositivos Bluetooth"
        title="Atualizar Lista"
        className="min-h-[48px] min-w-[48px] rounded-xl bg-[#111827] border border-slate-800 hover:border-slate-700 disabled:opacity-50 flex items-center justify-center text-slate-200 transition-colors shrink-0 cursor-pointer"
      >
        <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-[#DC2626]' : ''}`} />
      </button>
    </div>
  );
};

interface PrimaryConnectButtonProps {
  connectionState: ConnectionState;
  hasSelectedDevice: boolean;
  onConnectToggle: () => void;
}

export const PrimaryConnectButton: React.FC<PrimaryConnectButtonProps> = ({
  connectionState,
  hasSelectedDevice,
  onConnectToggle,
}) => {
  const isConnected = connectionState === 'connected' || connectionState === 'reconnecting';
  const isConnecting = connectionState === 'connecting';

  return (
    <button
      type="button"
      disabled={isConnecting || (!isConnected && !hasSelectedDevice)}
      onClick={onConnectToggle}
      className={`w-full min-h-[56px] h-14 px-4 rounded-2xl font-display font-bold tracking-wide uppercase transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 active:scale-[0.99] whitespace-nowrap ${
        isConnected
          ? 'bg-[#0B0F17] border-2 border-[#DC2626] text-white hover:bg-[#DC2626]/15 text-xs sm:text-sm'
          : 'bg-[#DC2626] hover:bg-[#B91C1C] text-white shadow-xl shadow-[#DC2626]/25 text-sm sm:text-base'
      }`}
    >
      {isConnecting ? (
        <>
          <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
          <span>CONECTANDO...</span>
        </>
      ) : isConnected ? (
        <>
          <BluetoothConnected className="w-4 h-4 sm:w-5 sm:h-5 text-[#EF4444] shrink-0" />
          <span>DESCONECTAR (VOLTAR GPS INTERNO)</span>
        </>
      ) : (
        <>
          <Bluetooth className="w-5 h-5 shrink-0" />
          <span>CONECTAR &amp; ASSUMIR GPS</span>
        </>
      )}
    </button>
  );
};

interface RallySettingsAccordionProps {
  setupStatus: AndroidSetupStatus;
  deviceCompat: DeviceCompatibilityInfo | null;
  onRequestPermissions: () => void;
  onOpenDevSettings: () => void;
  onRequestBatteryWhitelist: () => void;
  onOpenSystemBluetoothBattery: () => void;
  onOpenLocationSettings: () => void;
  autoConnectEnabled: boolean;
  onToggleAutoConnect: () => void;
  soundAlertEnabled: boolean;
  onToggleSoundAlert: () => void;
  onTestSoundAlert: () => void;
  staticHoldEnabled: boolean;
  onToggleStaticHold: () => void;
  odometerFactor: number;
  onChangeOdometerFactor: (factor: number) => void;
  feedbackMsg: string | null;
}

export const RallySettingsAccordion: React.FC<RallySettingsAccordionProps> = ({
  setupStatus,
  deviceCompat,
  onRequestPermissions,
  onOpenDevSettings,
  onRequestBatteryWhitelist,
  onOpenSystemBluetoothBattery,
  onOpenLocationSettings,
  autoConnectEnabled,
  onToggleAutoConnect,
  soundAlertEnabled,
  onToggleSoundAlert,
  onTestSoundAlert,
  staticHoldEnabled,
  onToggleStaticHold,
  odometerFactor,
  onChangeOdometerFactor,
  feedbackMsg,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const sdkInt = deviceCompat?.sdkInt ?? 35;
  const manufacturer = deviceCompat?.manufacturer || 'Android';
  const brandFormatted = manufacturer.charAt(0).toUpperCase() + manufacturer.slice(1);
  const modelName = deviceCompat?.model || '';
  const androidRelease = deviceCompat?.androidRelease || '15';
  const isLegacyAndroid = sdkInt <= 30; // Android 9, 10, 11
  const isAndroid12Plus = sdkInt >= 31; // Android 12 - 16+
  const isAndroid13Plus = sdkInt >= 33; // Android 13 - 16+
  const isAggressiveOem = /samsung|xiaomi|redmi|poco|huawei|honor|realme|oppo|vivo/i.test(manufacturer);
  const systemLocationOff = deviceCompat ? !deviceCompat.systemLocationEnabled : false;

  return (
    <section className="rounded-2xl bg-[#111827] border border-slate-800/90 overflow-hidden">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full min-h-[50px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-800/30 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Wrench className="w-4 h-4 text-[#DC2626] shrink-0" />
          <span className="font-display text-sm font-bold text-white truncate">
            Configurações &amp; Diagnóstico Android
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 transition-transform duration-200 shrink-0 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-2.5">
          {/* Auto-Connect Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={autoConnectEnabled}
            onClick={onToggleAutoConnect}
            className="w-full min-h-[50px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Zap
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  autoConnectEnabled ? 'text-emerald-400' : 'text-slate-500'
                }`}
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  Conectar Automaticamente ao Abrir o App
                </div>
                <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                  Usa o último receptor salvo ao iniciar
                </div>
              </div>
            </div>
            <div
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                autoConnectEnabled ? 'bg-emerald-500' : 'bg-slate-700'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  autoConnectEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </div>
          </button>

          {/* Signal / Bluetooth Loss Sound Alert Switch */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={soundAlertEnabled}
                onClick={onToggleSoundAlert}
                className="flex-1 flex items-start gap-2.5 text-left min-w-0 cursor-pointer"
              >
                <Volume2
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    soundAlertEnabled ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    Alerta Sonoro se Cair Sinal/Bluetooth
                  </div>
                  <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                    Bipe de alerta se fluxo parar &gt; 1,5s ou perder Fix GPS
                  </div>
                </div>
              </button>

              <button
                type="button"
                aria-label="Alternar alerta sonoro"
                onClick={onToggleSoundAlert}
                className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                  soundAlertEnabled ? 'bg-emerald-500' : 'bg-slate-700'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    soundAlertEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onTestSoundAlert}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#111827] border border-slate-700 hover:border-slate-600 text-[11px] font-semibold text-slate-200 cursor-pointer"
              >
                Testar Bipe de Alerta
              </button>
            </div>
          </div>

          {/* Static Hold Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={staticHoldEnabled}
            onClick={onToggleStaticHold}
            className="w-full min-h-[50px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Lock
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  staticHoldEnabled ? 'text-emerald-400' : 'text-slate-500'
                }`}
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  Trava de Precisão Parado (Static Hold)
                </div>
                <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                  Congela deriva &lt; 1,2 km/h após 2,0s parado (desligado por padrão)
                </div>
              </div>
            </div>
            <div
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                staticHoldEnabled ? 'bg-emerald-500' : 'bg-slate-700'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  staticHoldEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </div>
          </button>

          {/* Odometer Calibration Factor with - / + 0.001 Steppers and 3-decimal formatting */}
          <div className="px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-200">
                Aferição do Odômetro
              </div>
              <div className="text-[11px] text-slate-400">Ajuste fino (±0.001)</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label="Diminuir fator do odômetro em 0.001"
                onClick={() =>
                  onChangeOdometerFactor(
                    Math.max(0.8, Math.round((odometerFactor - 0.001) * 1000) / 1000)
                  )
                }
                className="min-h-[38px] min-w-[38px] rounded-lg bg-[#111827] border border-slate-700 hover:border-[#DC2626] text-base font-bold text-white flex items-center justify-center transition-colors cursor-pointer active:scale-95"
              >
                -
              </button>

              <span
                aria-label="Fator atual de aferição do odômetro"
                className="min-w-[64px] min-h-[38px] px-2 rounded-lg bg-[#111827] border border-slate-700 flex items-center justify-center font-mono text-xs font-bold text-white tabular-nums"
              >
                {odometerFactor.toFixed(3)}
              </span>

              <button
                type="button"
                aria-label="Aumentar fator do odômetro em 0.001"
                onClick={() =>
                  onChangeOdometerFactor(
                    Math.min(1.2, Math.round((odometerFactor + 0.001) * 1000) / 1000)
                  )
                }
                className="min-h-[38px] min-w-[38px] rounded-lg bg-[#111827] border border-slate-700 hover:border-[#DC2626] text-base font-bold text-white flex items-center justify-center transition-colors cursor-pointer active:scale-95"
              >
                +
              </button>

              {Math.abs(odometerFactor - 1.0) >= 0.0005 && (
                <button
                  type="button"
                  onClick={() => onChangeOdometerFactor(1.0)}
                  className="min-h-[38px] px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-mono font-semibold text-slate-300 cursor-pointer"
                >
                  1.000
                </button>
              )}
            </div>
          </div>

          {/* Native Android 1-Tap Diagnostics */}
          <div className="pt-1 space-y-2">
            <button
              type="button"
              onClick={onRequestPermissions}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-4 h-4 text-slate-300 shrink-0" />
                <span className="text-xs font-semibold text-slate-200 truncate">
                  Permissões Bluetooth &amp; GPS
                </span>
              </div>
              <span
                className={`flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  setupStatus.bluetoothPermission && setupStatus.locationPermission
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {setupStatus.bluetoothPermission && setupStatus.locationPermission ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    OK
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Solicitar
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenDevSettings}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Wrench className="w-4 h-4 text-slate-300 shrink-0" />
                <span className="text-xs font-semibold text-slate-200">
                  Opções do Desenvolvedor (Mock)
                </span>
              </div>
              <span
                className={`flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  setupStatus.mockLocationEnabled ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {setupStatus.mockLocationEnabled ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Ativo
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Configurar
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={onRequestBatteryWhitelist}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <BatteryCharging className="w-4 h-4 text-[#EF4444] shrink-0" />
                <span className="text-xs font-semibold text-slate-200 truncate">
                  Liberar Bateria (Modo Rally 100%)
                </span>
              </div>
              <span
                className={`flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  setupStatus.batteryOptimizationIgnored ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {setupStatus.batteryOptimizationIgnored ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Liberada
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Otimizar
                  </>
                )}
              </span>
            </button>
          </div>

          {/* Assistente de Otimização do Aparelho (Detecção Automática Android 9–16+) */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Smartphone className="w-4 h-4 text-[#DC2626] shrink-0" />
                <div className="min-w-0">
                  <div className="font-display text-xs font-bold text-white truncate">
                    Assistente de Otimização do Aparelho
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 truncate">
                    {brandFormatted}
                    {modelName ? ` ${modelName}` : ''} · Android {androidRelease} (API {sdkInt})
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {/* 4. System Location for Android 9-11 (highlighted when OFF) */}
              {(isLegacyAndroid || systemLocationOff) && (
                <button
                  type="button"
                  onClick={onOpenLocationSettings}
                  className={`w-full min-h-[46px] px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                    systemLocationOff
                      ? 'bg-rose-950/50 border-rose-500/80 hover:border-rose-400'
                      : 'bg-[#111827] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <MapPin
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        systemLocationOff ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">
                        Ativar Localização do Sistema (Android 9–11)
                      </div>
                      <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                        {systemLocationOff
                          ? 'Obrigatório ligar o GPS do celular para liberar Bluetooth SPP'
                          : 'GPS do sistema ativo para sockets Bluetooth'}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                      systemLocationOff ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {systemLocationOff ? 'Ligar GPS' : 'Ativo'}
                  </span>
                </button>
              )}

              {/* 1. App Battery Whitelist (All Androids 9+) */}
              <button
                type="button"
                onClick={onRequestBatteryWhitelist}
                className="w-full min-h-[46px] px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <BatteryCharging className="w-4 h-4 mt-0.5 text-[#EF4444] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white">
                      Liberar Bateria do App (Android 9+)
                    </div>
                    <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                      Permite 10 Hz contínuo com a tela desligada
                    </div>
                  </div>
                </div>
                <span
                  className={`flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    setupStatus.batteryOptimizationIgnored ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {setupStatus.batteryOptimizationIgnored ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Liberada
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Liberar
                    </>
                  )}
                </span>
              </button>

              {/* 2. System Bluetooth Battery Settings (Android 12-16 / Samsung / Xiaomi) */}
              {(isAndroid12Plus || isAggressiveOem) && (
                <button
                  type="button"
                  onClick={onOpenSystemBluetoothBattery}
                  className="w-full min-h-[46px] px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 hover:border-[#DC2626]/70 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <Bluetooth className="w-4 h-4 mt-0.5 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">
                        Liberar Bateria do Bluetooth do Sistema
                      </div>
                      <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                        Toque em Bateria -&gt; Irrestrito para eliminar atrasos de 10–20s
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-sky-400 whitespace-nowrap shrink-0">
                    Abrir
                  </span>
                </button>
              )}

              {/* 3. Developer Options Bluetooth A2DP & Mock Location (Android 13-16+) */}
              {isAndroid13Plus && (
                <button
                  type="button"
                  onClick={onOpenDevSettings}
                  className="w-full min-h-[46px] px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 hover:border-[#DC2626]/70 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <SlidersHorizontal className="w-4 h-4 mt-0.5 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">
                        Ajustar Bluetooth nas Opções do Desenvolvedor
                      </div>
                      <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                        Ative &quot;Desativar descarga de hardware Bluetooth A2DP&quot; e selecione o &quot;App de local fictício&quot;
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-amber-400 whitespace-nowrap shrink-0">
                    Abrir
                  </span>
                </button>
              )}
            </div>
          </div>

          {feedbackMsg && (
            <p className="text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              {feedbackMsg}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
