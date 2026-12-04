import React from 'react';
import { CheckCircle2, Radio, SatelliteDish } from 'lucide-react';
import type { ConnectionState, GnssTelemetrySnapshot } from '../types/gnss';

interface LiveStatusCardProps {
  connectionState: ConnectionState;
  snapshot: GnssTelemetrySnapshot;
  selectedDeviceName?: string;
}

export const LiveStatusCard: React.FC<LiveStatusCardProps> = ({
  connectionState,
  snapshot,
  selectedDeviceName,
}) => {
  const isConnected = connectionState === 'connected' || connectionState === 'reconnecting';
  const hasFix =
    snapshot.fixQuality > 0 &&
    snapshot.latitude !== null &&
    snapshot.latitude !== 0 &&
    snapshot.longitude !== null &&
    snapshot.longitude !== 0;
  const rateText = snapshot.updateRateHz > 0 ? snapshot.updateRateHz.toFixed(1) : '10.0';
  const deviceLabel = (snapshot.deviceName || selectedDeviceName || 'GARMIN GLO 2')
    .trim()
    .toUpperCase();

  if (isConnected && hasFix && connectionState !== 'reconnecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full rounded-xl bg-emerald-950/90 border border-emerald-500/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="font-display text-sm sm:text-base font-bold tracking-wide text-emerald-50 truncate">
            GPS EXTERNO ATIVO • {deviceLabel}
          </span>
        </div>

        <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums shrink-0">
          {rateText} Hz · {snapshot.fixQualityLabel}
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
              ? 'WATCHDOG 10S • RECONECTANDO BLUETOOTH...'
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
