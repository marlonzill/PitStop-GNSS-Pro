import React, { useState } from 'react';
import { Check, Copy, FileDown } from 'lucide-react';
import type { BlackboxDiagnostics, GnssTelemetrySnapshot } from '../types/gnss';
import { degToCardinal, formatDecimalCoord } from '../utils/nmeaParser';
import { copyTelemetryToClipboard, exportFullReportTxt } from '../utils/reportExporter';

interface TelemetryTableProps {
  snapshot: GnssTelemetrySnapshot;
  diagnostics: BlackboxDiagnostics | null;
  onRefreshDiagnostics: () => Promise<void>;
}

interface TelemetryRow {
  label: string;
  value: string;
  accent?: 'emerald' | 'amber' | 'rose' | 'sky' | 'default';
}

export const TelemetryTable: React.FC<TelemetryTableProps> = ({
  snapshot,
  diagnostics,
  onRefreshDiagnostics,
}) => {
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const hasPos = snapshot.latitude !== null && snapshot.longitude !== null;
  const latFormatted = hasPos ? formatDecimalCoord(snapshot.latitude) : '---.--------°';
  const lonFormatted = hasPos ? formatDecimalCoord(snapshot.longitude) : '---.--------°';
  const bearingCard = degToCardinal(snapshot.bearingDeg);

  const handleCopy = async () => {
    const ok = await copyTelemetryToClipboard(snapshot);
    if (ok) {
      setCopyFeedback(true);
      window.setTimeout(() => setCopyFeedback(false), 2000);
    }
  };

  const handleExportTxt = async () => {
    try {
      await onRefreshDiagnostics();
      const result = await exportFullReportTxt(snapshot, diagnostics);
      setExportFeedback(result === 'shared' ? 'Enviado (.TXT)' : 'Salvo (.TXT)');
      window.setTimeout(() => setExportFeedback(null), 2500);
    } catch {
      // User cancelled share sheet
    }
  };

  const rows: TelemetryRow[] = [
    {
      label: 'Hora do Satélite (GNSS Time)',
      value: snapshot.gnssTime || '--:--:--.---',
    },
    {
      label: 'Hora Injetada no Android (System Mock Time)',
      value: snapshot.injectedTime || '--:--:--.---',
    },
    {
      label: 'Atraso Real (Latência Mock em ms)',
      value: snapshot.hasFix ? `${snapshot.mockLatencyMs} ms` : '-- ms',
      accent:
        !snapshot.hasFix
          ? 'default'
          : snapshot.mockLatencyMs <= 180
            ? 'emerald'
            : snapshot.mockLatencyMs <= 450
              ? 'amber'
              : 'rose',
    },
    {
      label: 'Status do Fix',
      value: snapshot.hasFix ? 'ATIVO' : 'SEM FIX',
      accent: snapshot.hasFix ? 'emerald' : 'rose',
    },
    {
      label: 'Qualidade do Fix',
      value: snapshot.fixQualityLabel || 'SEM FIX',
      accent: snapshot.fixQuality === 2 ? 'emerald' : snapshot.hasFix ? 'sky' : 'default',
    },
    {
      label: 'Taxa de Atualização Real',
      value: `${snapshot.updateRateHz > 0 ? snapshot.updateRateHz.toFixed(1) : '0.0'} Hz`,
      accent: snapshot.updateRateHz >= 9 ? 'emerald' : 'default',
    },
    {
      label: 'Velocidade (km/h)',
      value: `${snapshot.speedKmh.toFixed(1)} km/h`,
    },
    {
      label: 'Velocidade (m/s)',
      value: `${snapshot.speedMps.toFixed(2)} m/s`,
    },
    {
      label: 'Rumo / Direção (Bearing °)',
      value: `${snapshot.bearingDeg.toFixed(1)}° ${bearingCard}`,
    },
    {
      label: 'Altitude Elipsoidal (Android)',
      value: `${snapshot.ellipsoidalAltitudeM.toFixed(2)} m`,
    },
    {
      label: 'Altitude Ortométrica (Nível do Mar)',
      value: `${snapshot.orthometricAltitudeM.toFixed(2)} m`,
    },
    {
      label: 'Separação Geoidal',
      value: `${snapshot.geoidSeparationM.toFixed(2)} m`,
    },
    {
      label: 'Precisão Horizontal (HDOP / Metros)',
      value: `HDOP ${snapshot.hdop.toFixed(2)} · ±${snapshot.accuracyM.toFixed(1)} m`,
    },
    {
      label: 'Total de Satélites em Uso',
      value: String(snapshot.totalSatsInUse),
    },
    {
      label: 'Satélites GPS em Uso',
      value: String(snapshot.gpsSatsInUse),
    },
    {
      label: 'Satélites GLONASS em Uso',
      value: String(snapshot.glonassSatsInUse),
    },
    {
      label: 'Contador Pacotes GGA',
      value: String(snapshot.ggaPackets),
    },
    {
      label: 'Contador Pacotes RMC',
      value: String(snapshot.rmcPackets),
    },
    {
      label: 'Linhas Antigas de Fila Descartadas (>15 linhas)',
      value: String(snapshot.droppedPackets),
      accent: snapshot.droppedPackets > 0 ? 'amber' : 'default',
    },
    {
      label: 'Pacotes Corrompidos Rejeitados (Checksum)',
      value: String(snapshot.corruptedPackets),
      accent: snapshot.corruptedPackets > 0 ? 'rose' : 'default',
    },
  ];

  const getValueColor = (accent: TelemetryRow['accent']) => {
    if (accent === 'emerald') return 'text-emerald-400';
    if (accent === 'amber') return 'text-amber-400';
    if (accent === 'rose') return 'text-rose-400';
    if (accent === 'sky') return 'text-sky-400';
    return 'text-white';
  };

  return (
    <section className="rounded-xl bg-[#111827] border border-slate-800 overflow-hidden">
      {/* Top Toolbar: Title + Copy Data & Save Full Report (.TXT) */}
      <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-[#0E1420]">
        <h2 className="font-display text-sm font-bold tracking-wide text-white">
          Tabela Técnica de Telemetria
        </h2>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 hover:border-slate-500 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copyFeedback ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                <span>Copiar Dados</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleExportTxt}
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-[#DC2626]/70 hover:bg-[#DC2626]/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {exportFeedback ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{exportFeedback}</span>
              </>
            ) : (
              <>
                <FileDown className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                <span>Salvar Relatório Completo (.TXT)</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Highlighted 8-Decimal Coordinates Header (LATITUDE / LONGITUDE) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-800 border-b border-slate-800 bg-[#0B0F17]">
        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold tracking-wide text-slate-400">
            LATITUDE (64-bit Double)
          </div>
          <div className="font-mono text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight mt-0.5">
            {latFormatted}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold tracking-wide text-slate-400">
            LONGITUDE (64-bit Double)
          </div>
          <div className="font-mono text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight mt-0.5">
            {lonFormatted}
          </div>
        </div>
      </div>

      {/* 2-Column Technical Telemetry Table in Portuguese */}
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-slate-800 bg-[#0E1420]/70 text-[11px] font-semibold text-slate-400">
            <th scope="col" className="px-4 py-2">
              Parâmetro GNSS
            </th>
            <th scope="col" className="px-4 py-2 text-right">
              Valor em Tempo Real
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70 text-xs sm:text-sm">
          {rows.map((row) => (
            <tr key={row.label} className="hover:bg-slate-800/25 transition-colors">
              <td className="px-4 py-2.5 text-slate-300 font-medium">{row.label}</td>
              <td
                className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${getValueColor(
                  row.accent
                )}`}
              >
                {row.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};
