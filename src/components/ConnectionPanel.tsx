import React from 'react';
import {
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Wrench,
  Radio,
  BatteryCharging,
  Lock,
} from 'lucide-react';
import type { AndroidSetupStatus, BluetoothDeviceInfo, ConnectionState } from '../types/gnss';

interface ConnectionPanelProps {
  devices: BluetoothDeviceInfo[];
  selectedAddress: string;
  onSelectDevice: (address: string) => void;
  onRefreshDevices: () => void;
  isRefreshing: boolean;
  connectionState: ConnectionState;
  connectedDeviceName: string | null;
  onConnectToggle: () => void;
  setupStatus: AndroidSetupStatus;
  onRequestPermissions: () => void;
  onOpenDevSettings: () => void;
  onRequestBatteryWhitelist: () => void;
  staticHoldEnabled: boolean;
  onToggleStaticHold: () => void;
  odometerFactor: number;
  onChangeOdometerFactor: (factor: number) => void;
  feedbackMsg: string | null;
}

export const ConnectionPanel: React.FC<ConnectionPanelProps> = ({
  devices,
  selectedAddress,
  onSelectDevice,
  onRefreshDevices,
  isRefreshing,
  connectionState,
  connectedDeviceName,
  onConnectToggle,
  setupStatus,
  onRequestPermissions,
  onOpenDevSettings,
  onRequestBatteryWhitelist,
  staticHoldEnabled,
  onToggleStaticHold,
  odometerFactor,
  onChangeOdometerFactor,
  feedbackMsg,
}) => {
  const isConnected = connectionState === 'connected' || connectionState === 'reconnecting';
  const isConnecting = connectionState === 'connecting';
  const isReconnecting = connectionState === 'reconnecting';

  const getDeviceBadgeLabel = (dev: BluetoothDeviceInfo): string => {
    if (dev.deviceType === 'garmin') return 'Garmin GLO 2 · 10 Hz Recomendado';
    if (dev.deviceType === 'racebox') return 'RaceBox GNSS · Alta Taxa';
    if (dev.deviceType === 'qstarz') return 'Qstarz NMEA · 10 Hz';
    return 'Receptor Bluetooth SPP (NMEA 0183)';
  };

  return (
    <section
      aria-label="Conector Bluetooth GNSS e Assistente Android"
      className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 sm:p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-base sm:text-lg font-bold tracking-wide text-white truncate">
            Conector Bluetooth GNSS
          </h2>
          <p className="text-xs text-slate-400 truncate">
            {setupStatus.isNativeAndroid
              ? 'Ponte Nativa · 10 Hz Zero-Throttle + Watchdog 500ms'
              : 'Modo Simulação Garmin GLO 2 (10 Hz) · Dupla Precisão'}
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshDevices}
          disabled={isRefreshing || isConnected}
          className="flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-700 bg-[#0B0F17] hover:bg-slate-800/80 disabled:opacity-50 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-[#DC2626]' : ''}`} />
          Atualizar Lista
        </button>
      </div>

      {/* Paired Devices List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>Dispositivos Pareados ({devices.length})</span>
          {isReconnecting ? (
            <span className="text-amber-400 font-medium truncate max-w-[55%]">
              ● Reconectando SPP (500ms)...
            </span>
          ) : (
            isConnected &&
            connectedDeviceName && (
              <span className="text-emerald-400 font-medium truncate max-w-[55%]">
                ● Assumindo GPS via {connectedDeviceName}
              </span>
            )
          )}
        </div>

        {devices.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#0B0F17] p-4 text-center text-xs text-slate-400">
            Nenhum receptor GNSS pareado encontrado. Pareie seu Garmin GLO 2 no Bluetooth do Android e toque em Atualizar Lista.
          </div>
        ) : (
          <div className="space-y-1.5">
            {devices.map((dev) => {
              const isSelected = dev.address === selectedAddress;
              const isGarmin = dev.deviceType === 'garmin';

              return (
                <button
                  key={dev.address}
                  type="button"
                  disabled={isConnected || isConnecting}
                  onClick={() => onSelectDevice(dev.address)}
                  className={`w-full min-h-[56px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-[#19141C] border-[#DC2626] text-white'
                      : 'bg-[#0B0F17] border-slate-800/80 hover:border-slate-700 text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-[#DC2626]/20 text-[#DC2626]'
                          : 'bg-slate-800/80 text-slate-400'
                      }`}
                    >
                      {isConnected && isSelected ? (
                        <BluetoothConnected className="w-4 h-4 text-emerald-400" />
                      ) : isGarmin ? (
                        <Radio className="w-4 h-4" />
                      ) : (
                        <Bluetooth className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-white truncate">
                          {dev.name}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        <span className={isGarmin ? 'text-[#EF4444] font-medium' : ''}>
                          {getDeviceBadgeLabel(dev)}
                        </span>
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span className="font-mono tabular-nums">{dev.address}</span>
                      </div>
                    </div>
                  </div>

                  <div
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      isSelected ? 'border-[#DC2626]' : 'border-slate-600'
                    }`}
                  >
                    {isSelected && <div className="w-2 h-2 rounded-full bg-[#DC2626]" />}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Connect / Disconnect CTA */}
      <button
        type="button"
        disabled={isConnecting || (!isConnected && !selectedAddress)}
        onClick={onConnectToggle}
        className={`w-full min-h-[48px] px-4 py-3 rounded-xl font-display text-sm sm:text-base font-bold tracking-wider uppercase transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 active:scale-[0.99] ${
          isConnected
            ? 'bg-[#0B0F17] border-2 border-[#DC2626] text-white hover:bg-[#DC2626]/15'
            : 'bg-[#DC2626] hover:bg-[#B91C1C] text-white shadow-lg shadow-[#DC2626]/20'
        }`}
      >
        {isConnecting ? (
          <>
            <RefreshCw className="w-4 h-4 animate-spin" />
            Conectando Receptor...
          </>
        ) : isConnected ? (
          <>
            <BluetoothConnected className="w-4 h-4 text-[#EF4444]" />
            DESCONECTAR (VOLTAR GPS INTERNO)
          </>
        ) : (
          <>
            <Bluetooth className="w-4 h-4" />
            CONECTAR &amp; ASSUMIR GPS
          </>
        )}
      </button>

      {/* Rally Precision & Static Hold Controls */}
      <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
        <div className="text-xs font-semibold text-slate-300">
          Precisão de Largada &amp; Odômetro
        </div>

        {/* Static Hold Toggle */}
        <button
          type="button"
          role="switch"
          aria-checked={staticHoldEnabled}
          onClick={onToggleStaticHold}
          className="w-full min-h-[52px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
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
                Congela deriva abaixo de 0,4 km/h na largada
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

        {/* Odometer Calibration Factor */}
        <div className="px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-200">
              Aferição do Odômetro
            </div>
            <div className="text-[11px] text-slate-400">Fator multiplicador (padrão 1.000)</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              type="number"
              step="0.001"
              min="0.900"
              max="1.100"
              value={odometerFactor}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isNaN(parsed)) {
                  onChangeOdometerFactor(Math.max(0.8, Math.min(1.2, parsed)));
                }
              }}
              aria-label="Fator de aferição do odômetro"
              className="w-20 min-h-[36px] px-2 py-1 rounded-lg bg-[#111827] border border-slate-700 text-right font-mono text-xs font-semibold text-white tabular-nums focus:outline-none focus:border-[#DC2626]"
            />
            {odometerFactor !== 1.0 && (
              <button
                type="button"
                onClick={() => onChangeOdometerFactor(1.0)}
                className="min-h-[36px] px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-300 cursor-pointer"
              >
                1.0
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 1-Tap Android Setup Assistant */}
      <div className="pt-3 border-t border-slate-800/80 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-300">
            Assistente de Configuração Android (1 Toque)
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2">
          {/* 1. Permissions */}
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

          {/* 2. Developer Options (Mock Location) */}
          <button
            type="button"
            onClick={onOpenDevSettings}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Wrench className="w-4 h-4 text-slate-300 shrink-0" />
              <span className="text-xs font-semibold text-slate-200 truncate">
                Abrir Opções do Desenvolvedor (Local Fictício)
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

          {/* 3. Battery Optimization Whitelist (Rally 100% Performance) */}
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

        {feedbackMsg && (
          <p className="text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
            {feedbackMsg}
          </p>
        )}
      </div>
    </section>
  );
};
