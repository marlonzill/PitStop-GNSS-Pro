import React from 'react';
import { CheckCircle2, Radio, SatelliteDish } from 'lucide-react';
import type { ConnectionState, GnssTelemetrySnapshot } from '../types/gnss';

interface LiveStatusCardProps {
  connectionState: ConnectionState;
  snapshot: GnssTelemetrySnapshot;
}

export const LiveStatusCard: React.FC<LiveStatusCardProps> = ({
  connectionState,
  snapshot,
}) => {
  const isConnected = connectionState === 'connected' || connectionState === 'reconnecting';
  const hasFix =
    snapshot.hasFix &&
    snapshot.fixQuality > 0 &&
    snapshot.latitude !== null &&
    snapshot.longitude !== null;
  const rateText = snapshot.updateRateHz > 0 ? snapshot.updateRateHz.toFixed(1) : '10.0';

  if (isConnected && hasFix && connectionState !== 'reconnecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full rounded-xl bg-emerald-950/90 border border-emerald-500/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="font-display text-sm sm:text-base font-bold tracking-wide text-emerald-50 tabular-nums">
            GPS EXTERNO ATIVO • {rateText} Hz
          </span>
        </div>

        <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums shrink-0">
          {snapshot.fixQualityLabel} · ±{snapshot.accuracyM > 0 ? snapshot.accuracyM.toFixed(1) : '0.8'} m
        </span>
      </div>
    );
  }

  if (isConnected) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full rounded-xl bg-amber-950/85 border border-amber-500/80 px-4 py-3 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <SatelliteDish className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="font-display text-xs sm:text-sm font-bold tracking-wide text-amber-50">
            {connectionState === 'reconnecting'
              ? 'WATCHDOG 3000MS • RECONECTANDO BLUETOOTH...'
              : 'BLUETOOTH OK • BUSCANDO SATÉLITES'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full rounded-xl bg-[#111827] border border-slate-800 px-4 py-3 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Radio className="w-5 h-5 text-slate-400 shrink-0" />
        <span className="font-display text-xs sm:text-sm font-bold tracking-wide text-slate-300">
          DESCONECTADO (USANDO GPS INTERNO DO CELULAR)
        </span>
      </div>
    </div>
  );
};
