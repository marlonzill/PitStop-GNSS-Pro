import React from 'react';
import { Compass, Mountain, Satellite, Clock, Activity, Lock } from 'lucide-react';
import type { ConnectionState, GnssTelemetry } from '../types/gnss';
import { formatDecimalCoord, formatDmsCoord } from '../utils/nmeaParser';

const OFFICIAL_LOGO_SRC =
  '/assets/aistudio/seedream-5.0-flash_Using_the_exact_layout_metallic_chrome_and_crimson_red_typography_style_and_pure-0_fdd5a4e6.jpg';

interface GnssStatusTabProps {
  telemetry: GnssTelemetry;
  connectionState: ConnectionState;
}

export const GnssStatusTab: React.FC<GnssStatusTabProps> = ({ telemetry, connectionState }) => {
  const isConnected = connectionState === 'connected';
  const isReconnecting = connectionState === 'reconnecting';
  const speedText = telemetry.speedKmh.toFixed(1);
  const rateText = telemetry.updateRateHz > 0 ? telemetry.updateRateHz.toFixed(1) : '0.0';
  const headingVal = telemetry.headingDeg !== null ? Math.round(telemetry.headingDeg) : null;

  return (
    <div className="space-y-4">
      {/* Primary Rally Speedometer & Rate Card */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
            <img
              src={OFFICIAL_LOGO_SRC}
              alt="PitStop GNSS Pro"
              className="h-8 w-auto object-contain mix-blend-lighten select-none shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="flex items-center gap-1.5">
              <Activity
                className={`w-4 h-4 ${
                  isReconnecting
                    ? 'text-amber-400'
                    : isConnected
                      ? 'text-[#DC2626]'
                      : 'text-slate-500'
                }`}
              />
              <span
                className={
                  isReconnecting
                    ? 'text-amber-400 font-semibold'
                    : isConnected
                      ? 'text-emerald-400 font-semibold'
                      : 'text-slate-400'
                }
              >
                {isReconnecting
                  ? '● Watchdog 500ms · Reconectando SPP...'
                  : isConnected
                    ? `● Fluxo Ativo · ${telemetry.fixType}`
                    : '○ Receptor em Espera'}
              </span>
            </span>

            {telemetry.staticHoldEngaged && (
              <span className="flex items-center gap-1 text-amber-400 font-semibold">
                <Lock className="w-3.5 h-3.5" />
                Static Hold (&lt; 0,4 km/h)
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              {telemetry.utcTime} UTC
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400">{telemetry.localTime} Local</span>
          </div>
        </div>

        {/* Giant Speed Readout + Real-Time Hz */}
        <div className="py-5 sm:py-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-400 mb-1">Velocidade Terrestre</div>
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-6xl sm:text-7xl font-bold tracking-tight text-white tabular-nums leading-none">
                {speedText}
              </span>
              <span className="font-display text-xl sm:text-2xl font-semibold text-[#DC2626] uppercase">
                km/h
              </span>
            </div>
          </div>

          <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-1 bg-[#0B0F17] border border-slate-800/80 rounded-xl px-4 py-3">
            <span className="text-xs text-slate-400">Taxa Real de Atualização</span>
            <div className="flex items-baseline gap-1.5">
              <span
                className={`font-mono text-2xl sm:text-3xl font-bold tabular-nums ${
                  telemetry.updateRateHz >= 8 ? 'text-emerald-400' : 'text-slate-200'
                }`}
              >
                {rateText}
              </span>
              <span className="font-mono text-xs font-semibold text-slate-400">Hz</span>
            </div>
          </div>
        </div>

        {/* High-Precision Coordinates (64-bit 8 Decimals + DMS) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-4 border-t border-slate-800/80">
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800/80 p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>Latitude (64-bit · 8 casas)</span>
              {telemetry.staticHoldEngaged && (
                <span className="text-[11px] font-mono text-amber-400">TRAVADA</span>
              )}
            </div>
            <div className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums">
              {formatDecimalCoord(telemetry.latitude)}
            </div>
            <div className="font-mono text-xs text-slate-400 tabular-nums mt-0.5">
              {formatDmsCoord(telemetry.latitude, true)}
            </div>
          </div>

          <div className="rounded-xl bg-[#0B0F17] border border-slate-800/80 p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>Longitude (64-bit · 8 casas)</span>
              {telemetry.staticHoldEngaged && (
                <span className="text-[11px] font-mono text-amber-400">TRAVADA</span>
              )}
            </div>
            <div className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums">
              {formatDecimalCoord(telemetry.longitude)}
            </div>
            <div className="font-mono text-xs text-slate-400 tabular-nums mt-0.5">
              {formatDmsCoord(telemetry.longitude, false)}
            </div>
          </div>
        </div>
      </div>

      {/* 4 Telemetry Bottom Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* 1. Satélites em Uso */}
        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Satélites em Uso</span>
            <Satellite className="w-4 h-4 text-[#DC2626]" />
          </div>
          <div className="font-mono text-2xl font-bold text-white tabular-nums">
            {telemetry.satellitesInUse}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400 mt-1">
            {telemetry.satellitesVisible} visíveis
          </div>
        </div>

        {/* 2. Modo */}
        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Modo GNSS</span>
          </div>
          <div className="font-display text-base sm:text-lg font-bold text-white leading-snug">
            {telemetry.modeLabel}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400 mt-1">
            HDOP {telemetry.hdop !== null ? telemetry.hdop.toFixed(2) : '--'} · VDOP{' '}
            {telemetry.vdop !== null ? telemetry.vdop.toFixed(2) : '--'}
          </div>
        </div>

        {/* 3. Altitude (Ellipsoidal + MSL + H/V Accuracy) */}
        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Altitude</span>
            <Mountain className="w-4 h-4 text-slate-400" />
          </div>
          <div className="font-mono text-xl sm:text-2xl font-bold text-white tabular-nums">
            {telemetry.altitudeM !== null ? `${telemetry.altitudeM.toFixed(1)}m` : '--.-m'}
          </div>
          <div className="text-xs font-mono tabular-nums text-emerald-400 mt-1">
            ± {telemetry.accuracyM !== null ? `${telemetry.accuracyM.toFixed(1)}m` : '--m'} H
            {telemetry.verticalAccuracyM !== null
              ? ` · ${telemetry.verticalAccuracyM.toFixed(1)}m V`
              : ''}
          </div>
        </div>

        {/* 4. Rumo / Bússola */}
        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Rumo / Bússola</span>
            <Compass
              className="w-4 h-4 text-[#DC2626] transition-transform duration-150"
              style={{
                transform: headingVal !== null ? `rotate(${headingVal}deg)` : undefined,
              }}
            />
          </div>
          <div className="font-mono text-2xl font-bold text-white tabular-nums">
            {headingVal !== null ? `${headingVal}° ${telemetry.headingCardinal}` : '--° --'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400 mt-1">
            Precisão ± 1.5°
          </div>
        </div>
      </div>
    </div>
  );
};
