import React from 'react';
import { CheckCircle2, Radio, SatelliteDish, Lock } from 'lucide-react';
import type { ConnectionState, GnssTelemetry } from '../types/gnss';

interface LiveStatusCardProps {
  connectionState: ConnectionState;
  telemetry: GnssTelemetry;
}

export const LiveStatusCard: React.FC<LiveStatusCardProps> = ({
  connectionState,
  telemetry,
}) => {
  const isConnected = connectionState === 'connected' || connectionState === 'reconnecting';
  const hasFix = telemetry.fixQuality > 0 && telemetry.latitude !== null && telemetry.longitude !== null;
  const rateText = telemetry.updateRateHz > 0 ? telemetry.updateRateHz.toFixed(1) : '10.0';
  const accText = telemetry.accuracyM !== null ? telemetry.accuracyM.toFixed(1) : '0.8';

  if (isConnected && hasFix && connectionState !== 'reconnecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full rounded-2xl bg-emerald-950/90 border border-emerald-500/80 px-4 py-3.5 flex flex-wrap items-center justify-between gap-2 shadow-lg shadow-emerald-950/40"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="font-display text-sm sm:text-base font-bold tracking-wide text-emerald-50 tabular-nums">
            GPS {rateText} HZ ATIVO • PRECISÃO ±{accText}m
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono text-emerald-300 shrink-0">
          {telemetry.staticHoldEngaged && (
            <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
              <Lock className="w-3.5 h-3.5" />
              STATIC HOLD
            </span>
          )}
          <span>{telemetry.fixType}</span>
        </div>
      </div>
    );
  }

  if (isConnected) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full rounded-2xl bg-amber-950/85 border border-amber-500/80 px-4 py-3.5 flex items-center justify-between gap-3 animate-pulse"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <SatelliteDish className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="font-display text-xs sm:text-base font-bold tracking-wide text-amber-50">
            {connectionState === 'reconnecting'
              ? 'WATCHDOG 3000MS • RECONECTANDO BLUETOOTH...'
              : 'BLUETOOTH OK • BUSCANDO SATÉLITES (VÁ PARA ÁREA ABERTA)'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full rounded-2xl bg-[#111827] border border-slate-800 px-4 py-3.5 flex items-center justify-between gap-3"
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
