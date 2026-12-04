import React, { useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Bluetooth,
  Check,
  CheckCircle2,
  FileDown,
  MapPin,
  ShieldCheck,
  Smartphone,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  AndroidSetupStatus,
  BlackboxDiagnostics,
  DeviceCompatibilityInfo,
  GnssTelemetrySnapshot,
} from '../types/gnss';
import { exportFullReportTxt } from '../utils/reportExporter';

interface BlackboxDiagnosticsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  setupStatus: AndroidSetupStatus;
  deviceCompat: DeviceCompatibilityInfo | null;
  snapshot: GnssTelemetrySnapshot;
  diagnostics: BlackboxDiagnostics | null;
  onRefreshDiagnostics: () => Promise<void>;
  onRequestPermissions: () => void;
  onOpenDevSettings: () => void;
  onRequestBatteryWhitelist: () => void;
  onOpenSystemBluetoothBattery: () => void;
  onOpenLocationSettings: () => void;
  autoConnectEnabled: boolean;
  onToggleAutoConnect: () => void;
  odometerFactor: number;
  onChangeOdometerFactor: (factor: number) => void;
  feedbackMsg: string | null;
}

export const BlackboxDiagnosticsPanel: React.FC<BlackboxDiagnosticsPanelProps> = ({
  isOpen,
  onClose,
  setupStatus,
  deviceCompat,
  snapshot,
  diagnostics,
  onRefreshDiagnostics,
  onRequestPermissions,
  onOpenDevSettings,
  onRequestBatteryWhitelist,
  onOpenSystemBluetoothBattery,
  onOpenLocationSettings,
  autoConnectEnabled,
  onToggleAutoConnect,
  odometerFactor,
  onChangeOdometerFactor,
  feedbackMsg,
}) => {
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  if (!isOpen) {
    return null;
  }

  const sdkInt = deviceCompat?.sdkInt ?? 35;
  const manufacturer = deviceCompat?.manufacturer || 'Android';
  const brandFormatted = manufacturer.charAt(0).toUpperCase() + manufacturer.slice(1);
  const modelName = deviceCompat?.model || diagnostics?.deviceModel || '';
  const androidRelease = deviceCompat?.androidRelease || '';
  const isLegacyAndroid = sdkInt <= 30;
  const systemLocationOff = deviceCompat ? !deviceCompat.systemLocationEnabled : false;

  const handleExportReport = async () => {
    try {
      await onRefreshDiagnostics();
      const result = await exportFullReportTxt(snapshot, diagnostics);
      setExportFeedback(result === 'shared' ? 'Relatório .TXT enviado!' : 'Relatório .TXT salvo!');
      window.setTimeout(() => setExportFeedback(null), 2500);
    } catch {
      // User cancelled native share sheet
    }
  };

  const getEventColor = (type: string) => {
    if (type === 'ERROR' || type === 'FIX_LOST') return 'text-rose-400';
    if (type === 'WATCHDOG' || type === 'FALLBACK' || type === 'DROP') return 'text-amber-400';
    if (type === 'CONNECT') return 'text-emerald-400';
    return 'text-slate-400';
  };

  const allEvents = diagnostics?.events ?? [];
  const visibleEvents = allEvents.slice(0, 30);

  return (
    <section
      aria-label="Configurações Android e Caixa-Preta"
      className="rounded-xl bg-[#111827] border border-slate-700/90 overflow-hidden shadow-xl"
    >
      <div className="px-4 py-3 bg-[#0E1420] border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Wrench className="w-4 h-4 text-[#DC2626] shrink-0" />
          <span className="font-display text-sm font-bold text-white truncate">
            Configurações Android &amp; Caixa-Preta (.TXT)
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar configurações"
          className="min-h-[34px] min-w-[34px] rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-600 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 pb-4 pt-3 space-y-3">
          {/* Device & OS Summary Line */}
          <div className="flex items-center gap-2 text-xs text-slate-300 font-mono">
            <Smartphone className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="truncate">
              {brandFormatted} {modelName}
              {androidRelease ? ` · Android ${androidRelease} (API ${sdkInt})` : ''}
            </span>
          </div>

          {/* 1-Tap Android Optimization Shortcuts */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onRequestPermissions}
              className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-4 h-4 text-slate-300 shrink-0" />
                <span className="text-xs font-semibold text-slate-100 truncate">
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
              className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Wrench className="w-4 h-4 text-slate-300 shrink-0" />
                <span className="text-xs font-semibold text-slate-100 truncate">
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
              className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <BatteryCharging className="w-4 h-4 text-[#EF4444] shrink-0" />
                <span className="text-xs font-semibold text-slate-100 truncate">
                  Liberar Bateria do App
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
                    Liberar
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenSystemBluetoothBattery}
              className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 hover:border-[#DC2626]/70 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Bluetooth className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-100 truncate">
                  Liberar Bateria do Bluetooth do Sistema
                </span>
              </div>
              <span className="text-[11px] font-semibold text-sky-400 whitespace-nowrap shrink-0">
                Abrir
              </span>
            </button>

            {(isLegacyAndroid || systemLocationOff) && (
              <button
                type="button"
                onClick={onOpenLocationSettings}
                className={`sm:col-span-2 min-h-[46px] px-3.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  systemLocationOff
                    ? 'bg-rose-950/50 border-rose-500/80 hover:border-rose-400'
                    : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin
                    className={`w-4 h-4 shrink-0 ${
                      systemLocationOff ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  />
                  <span className="text-xs font-semibold text-white truncate">
                    Localização do Sistema (Android 9–11 · Obrigatório para Bluetooth SPP)
                  </span>
                </div>
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    systemLocationOff ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {systemLocationOff ? 'Ativar GPS' : 'Ativo'}
                </span>
              </button>
            )}
          </div>

          {/* Auto-connect + Odometer Factor */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={autoConnectEnabled}
              onClick={onToggleAutoConnect}
              className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Zap
                  className={`w-4 h-4 shrink-0 ${
                    autoConnectEnabled ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                />
                <span className="text-xs font-semibold text-slate-200 truncate">
                  Conectar ao Abrir o App
                </span>
              </div>
              <div
                className={`w-10 h-5 rounded-full p-0.5 transition-colors shrink-0 ${
                  autoConnectEnabled ? 'bg-emerald-500' : 'bg-slate-700'
                }`}
              >
                <div
                  className={`w-4 h-4 rounded-full bg-white shadow transition-transform ${
                    autoConnectEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </div>
            </button>

            <div className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200 truncate">
                Aferição Odômetro
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  aria-label="Diminuir fator do odômetro em 0.001"
                  onClick={() =>
                    onChangeOdometerFactor(
                      Math.max(0.8, Math.round((odometerFactor - 0.001) * 1000) / 1000)
                    )
                  }
                  className="min-h-[34px] min-w-[34px] rounded-md bg-[#111827] border border-slate-700 hover:border-[#DC2626] text-sm font-bold text-white flex items-center justify-center cursor-pointer"
                >
                  -
                </button>
                <span className="min-w-[58px] text-center font-mono text-xs font-bold text-white tabular-nums">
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
                  className="min-h-[34px] min-w-[34px] rounded-md bg-[#111827] border border-slate-700 hover:border-[#DC2626] text-sm font-bold text-white flex items-center justify-center cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {feedbackMsg && (
            <p className="text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              {feedbackMsg}
            </p>
          )}

          {/* Compact Blackbox Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2">
              <div className="text-[11px] text-slate-400">Garmin RX / Android</div>
              <div className="font-mono font-bold text-white tabular-nums mt-0.5">
                {diagnostics ? diagnostics.garminRxHz.toFixed(1) : '0.0'} /{' '}
                {diagnostics ? diagnostics.androidInjectHz.toFixed(1) : '0.0'} Hz
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2">
              <div className="text-[11px] text-slate-400">Intervalo Máx.</div>
              <div className="font-mono font-bold text-white tabular-nums mt-0.5">
                {diagnostics ? `${diagnostics.maxPacketGapMs} ms` : '0 ms'}
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2">
              <div className="text-[11px] text-slate-400">Picos Filtrados</div>
              <div className="font-mono font-bold text-white tabular-nums mt-0.5">
                {diagnostics?.filteredSpikes ?? 0}
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2">
              <div className="text-[11px] text-slate-400">Corrompidos (Checksum)</div>
              <div
                className={`font-mono font-bold tabular-nums mt-0.5 ${
                  (diagnostics?.corruptedPackets ?? 0) > 0 ? 'text-rose-400' : 'text-white'
                }`}
              >
                {diagnostics?.corruptedPackets ?? 0}
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2">
              <div className="text-[11px] text-slate-400">Watchdog SPP</div>
              <div className="font-mono font-bold text-emerald-400 tabular-nums mt-0.5">
                {diagnostics ? `${diagnostics.watchdogTimeoutMs} ms` : '10000 ms'}
              </div>
            </div>
          </div>

          {/* Save Full .TXT Report CTA */}
          <button
            type="button"
            onClick={handleExportReport}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-700 hover:border-[#DC2626] text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {exportFeedback ? (
              <>
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{exportFeedback}</span>
              </>
            ) : (
              <>
                <FileDown className="w-4 h-4 text-[#DC2626] shrink-0" />
                <span>Salvar Relatório Completo (.TXT)</span>
              </>
            )}
          </button>

          {/* Complete Session Event History (inline without internal scrollbar) */}
          <div className="rounded-lg bg-[#070A10] border border-slate-800 p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-[11px] font-semibold text-slate-400">
                Histórico da Sessão ({allEvents.length})
              </div>
              {allEvents.length > visibleEvents.length && (
                <div className="text-[10px] text-slate-500">
                  Últimos {visibleEvents.length} (todos no .TXT)
                </div>
              )}
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              {visibleEvents.length === 0 ? (
                <div className="text-slate-500 py-2 text-center">
                  Nenhum evento registrado nesta sessão.
                </div>
              ) : (
                visibleEvents.map((ev, idx) => (
                  <div
                    key={`${ev.timestamp}-${idx}`}
                    className="border-b border-slate-900 pb-1 last:border-b-0 break-words"
                  >
                    <span className="text-slate-500 tabular-nums">{ev.timestamp}</span>{' '}
                    <span className={`font-bold ${getEventColor(ev.type)}`}>[{ev.type}]</span>{' '}
                    <span className="text-slate-300">{ev.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
      </div>
    </section>
  );
};
