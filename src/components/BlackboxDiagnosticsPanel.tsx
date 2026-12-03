import React, { useState } from 'react';
import { Activity, Check, ChevronDown, FileDown } from 'lucide-react';
import type { BlackboxDiagnostics, ReceiverBatteryInfo } from '../types/gnss';

interface BlackboxDiagnosticsPanelProps {
  diagnostics: BlackboxDiagnostics | null;
  staticHoldEnabled?: boolean;
  receiverBattery?: ReceiverBatteryInfo | null;
}

export const BlackboxDiagnosticsPanel: React.FC<BlackboxDiagnosticsPanelProps> = ({
  diagnostics,
  staticHoldEnabled = false,
  receiverBattery = null,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const buildReportText = (): string => {
    const watchdogLabel = diagnostics ? `${diagnostics.watchdogTimeoutMs} ms` : '3000 ms';
    const staticHoldLabel = staticHoldEnabled ? 'Ativo (Trava < 1,2 km/h após 2,0s)' : 'Desativado';
    const modeLabel = diagnostics?.isBackgroundMode ? 'Segundo Plano Puro' : 'Primeiro Plano';

    const batPct = receiverBattery?.percent ?? diagnostics?.receiverBatteryPercent ?? null;
    const batStatus = receiverBattery?.status ?? diagnostics?.receiverBatteryStatus ?? 'unknown';
    const batLow = receiverBattery?.isLow ?? diagnostics?.receiverBatteryLow ?? false;
    const batSource = receiverBattery?.source || diagnostics?.receiverBatterySource || '';
    const tempC = receiverBattery?.temperatureC ?? diagnostics?.receiverTempC ?? null;
    const tempSuffix = tempC !== null && !Number.isNaN(tempC) ? ` · Temp ${tempC.toFixed(0)}°C` : '';
    const sourceSuffix = batSource ? ` via ${batSource}` : '';

    let batteryReportLine = 'Não informada pelo receptor';
    if (batLow) {
      batteryReportLine = `ALERTA BATERIA BAIXA (${batPct !== null ? `${batPct}%` : 'Flag Low Battery'}${sourceSuffix}${tempSuffix}) - Conectar 12V`;
    } else if (batPct !== null) {
      batteryReportLine = `${batPct}% · Carga OK (${batSource || 'Bluetooth/NMEA'}${tempSuffix})`;
    } else if (batStatus === 'ok') {
      batteryReportLine = `OK · Carga Normal (${batSource || '$PGRMT'}${tempSuffix})`;
    }

    const lines: string[] = [
      '=== PITSTOP GNSS PRO · RELATÓRIO CAIXA-PRETA ===',
      `Data/Hora: ${new Date().toLocaleString('pt-BR')}`,
      `Aparelho: ${diagnostics?.deviceModel || 'Não identificado'}`,
      `Versão Android: ${diagnostics?.androidVersion || 'Não identificada'}`,
      `Bateria Garmin / Receptor GNSS: ${batteryReportLine}`,
      `Taxa Recebida Garmin: ${diagnostics ? diagnostics.garminRxHz.toFixed(1) : '0.0'} Hz`,
      `Taxa Injetada Android: ${diagnostics ? diagnostics.androidInjectHz.toFixed(1) : '0.0'} Hz`,
      `Intervalo Máximo entre Pacotes: ${diagnostics?.maxPacketGapMs ?? 0} ms`,
      `Pacotes Atrasados Descartados: ${diagnostics?.droppedPackets ?? 0}`,
      `Status Watchdog SPP: Ativo (${watchdogLabel})`,
      `Status Static Hold: ${staticHoldLabel}`,
      `Modo de Execução: ${modeLabel}`,
      '',
      '--- Histórico Completo de Eventos e Erros ---',
    ];

    if (!diagnostics || diagnostics.events.length === 0) {
      lines.push('Nenhum evento ou erro registrado na sessão.');
    } else {
      for (const ev of diagnostics.events) {
        lines.push(`[${ev.timestamp}] [${ev.type}] ${ev.message}`);
      }
    }
    return lines.join('\n');
  };

  const showTempFeedback = (msg: string) => {
    setExportFeedback(msg);
    window.setTimeout(() => setExportFeedback(null), 3000);
  };

  const downloadBlobAndCopy = async (report: string) => {
    try {
      const blob = new Blob([report], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'pitstop-gnss-diagnostico.txt';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Ignore Blob download restrictions in constrained WebViews
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(report);
      }
    } catch {
      // Ignore clipboard restrictions
    }

    showTempFeedback('Arquivo .TXT salvo e copiado!');
  };

  const handleExportTxtReport = async () => {
    const report = buildReportText();
    const fileName = 'pitstop-gnss-diagnostico.txt';

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof File !== 'undefined'
    ) {
      const file = new File([report], fileName, { type: 'text/plain' });
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });

      if (canShareFiles) {
        try {
          await navigator.share({
            files: [file],
            title: 'Diagnóstico PitStop GNSS Pro',
          });
          showTempFeedback('Relatório .TXT enviado!');
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
          // Fall through to Blob download + clipboard fallback
        }
      }
    }

    await downloadBlobAndCopy(report);
  };

  const getEventBadgeColor = (type: string) => {
    if (type === 'ERROR' || type === 'FIX_LOST') return 'text-rose-400';
    if (type === 'WATCHDOG' || type === 'FALLBACK' || type === 'DROP') return 'text-amber-400';
    if (type === 'CONNECT' || type === 'BATTERY') return 'text-emerald-400';
    return 'text-slate-400';
  };

  return (
    <section className="rounded-2xl bg-[#111827] border border-slate-800/90 overflow-hidden">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full min-h-[50px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-800/30 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Activity className="w-4 h-4 text-[#DC2626] shrink-0" />
          <span className="font-display text-sm font-bold text-white truncate">
            Diagnóstico &amp; Caixa-Preta
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 transition-transform duration-200 shrink-0 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="px-4 pb-4 pt-2.5 border-t border-slate-800/80 space-y-3">
          {/* Device & OS Info */}
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800 px-3.5 py-2.5 space-y-0.5">
            <div className="text-[11px] text-slate-400">Aparelho &amp; Sistema</div>
            <div className="text-xs font-semibold text-white truncate">
              {diagnostics ? diagnostics.deviceModel : '--'}
            </div>
            <div className="font-mono text-[11px] text-slate-400 truncate">
              {diagnostics ? diagnostics.androidVersion : '--'}
            </div>
          </div>

          {/* 4 Blackbox Telemetry Metrics */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Garmin RX vs Android</div>
              <div className="font-mono text-sm font-bold text-white tabular-nums mt-0.5">
                <span className="text-emerald-400">
                  {diagnostics ? diagnostics.garminRxHz.toFixed(1) : '0.0'}
                </span>
                <span className="text-slate-500 mx-1">/</span>
                <span className="text-sky-400">
                  {diagnostics ? diagnostics.androidInjectHz.toFixed(1) : '0.0'}
                </span>
                <span className="text-[11px] text-slate-400 ml-1">Hz</span>
              </div>
            </div>

            <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Intervalo Máx. Pacote</div>
              <div
                className={`font-mono text-sm font-bold tabular-nums mt-0.5 ${
                  (diagnostics?.maxPacketGapMs ?? 0) > 1000 ? 'text-amber-400' : 'text-white'
                }`}
              >
                {diagnostics ? `${diagnostics.maxPacketGapMs} ms` : '0 ms'}
              </div>
            </div>

            <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Pacotes Descartados</div>
              <div className="font-mono text-sm font-bold text-white tabular-nums mt-0.5">
                {diagnostics ? diagnostics.droppedPackets : 0}
              </div>
            </div>

            <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Watchdog SPP</div>
              <div className="font-mono text-sm font-bold text-emerald-400 tabular-nums mt-0.5">
                {diagnostics ? `${diagnostics.watchdogTimeoutMs} ms` : '3000 ms'}
              </div>
            </div>
          </div>

          {/* Save / Share .TXT Report CTA */}
          <button
            type="button"
            onClick={handleExportTxtReport}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F17] border border-slate-700 hover:border-[#DC2626] text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {exportFeedback ? (
              <>
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{exportFeedback}</span>
              </>
            ) : (
              <>
                <FileDown className="w-4 h-4 text-[#DC2626] shrink-0" />
                <span>Salvar / Enviar Relatório (.TXT)</span>
              </>
            )}
          </button>

          {/* Timestamped Event History */}
          <div className="rounded-xl bg-[#070A10] border border-slate-800 p-3">
            <div className="text-[11px] font-semibold text-slate-400 mb-2">
              Histórico de Eventos ({diagnostics?.events.length ?? 0})
            </div>
            <div className="max-h-40 overflow-y-auto rally-scroll space-y-1.5 font-mono text-[11px]">
              {!diagnostics || diagnostics.events.length === 0 ? (
                <div className="text-slate-500 py-2 text-center">
                  Nenhum evento registrado ainda nesta sessão.
                </div>
              ) : (
                diagnostics.events.map((ev, idx) => (
                  <div
                    key={`${ev.timestamp}-${idx}`}
                    className="border-b border-slate-900 pb-1 last:border-b-0 break-words"
                  >
                    <span className="text-slate-500 tabular-nums">{ev.timestamp}</span>{' '}
                    <span className={`font-bold ${getEventBadgeColor(ev.type)}`}>
                      [{ev.type}]
                    </span>{' '}
                    <span className="text-slate-300">{ev.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
