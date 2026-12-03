import React from 'react';
import { Compass, Mountain, Satellite, Clock } from 'lucide-react';
import type { GnssTelemetry } from '../types/gnss';
import { formatDecimalCoord, formatDmsCoord } from '../utils/nmeaParser';

interface GnssStatusTabProps {
  telemetry: GnssTelemetry;
}

export const GnssStatusTab: React.FC<GnssStatusTabProps> = ({ telemetry }) => {
  const speedText = telemetry.speedKmh.toFixed(1);
  const rateText = telemetry.updateRateHz > 0 ? telemetry.updateRateHz.toFixed(1) : '0.0';
  const headingVal = telemetry.headingDeg !== null ? Math.round(telemetry.headingDeg) : null;

  return (
    <div className="space-y-3.5">
      {/* Giant Centered Rally Speedometer */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800/90 px-4 py-5 sm:p-6">
        <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-400 pb-3 border-b border-slate-800/80">
          <span className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            {telemetry.utcTime} UTC · {telemetry.localTime} Local
          </span>
          <span
            className={`font-bold ${
              telemetry.updateRateHz >= 8 ? 'text-emerald-400' : 'text-slate-300'
            }`}
          >
            {rateText} Hz
          </span>
        </div>

        {/* Center Speed Readout */}
        <div className="py-5 sm:py-7 flex flex-col items-center justify-center text-center">
          <div className="font-display text-[5.25rem] sm:text-[6.5rem] font-bold tracking-tight text-white tabular-nums leading-none">
            {speedText}
          </div>
          <div className="font-display text-lg sm:text-xl font-bold tracking-widest text-[#DC2626] uppercase mt-1">
            km/h
          </div>
        </div>

        {/* High-Precision Coordinates (8 Decimals + DMS) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-4 border-t border-slate-800/80">
          <div className="rounded-xl bg-[#0B0F17] border border-slate-800/80 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Latitude</span>
              {telemetry.staticHoldEngaged && (
                <span className="font-mono text-amber-400 font-semibold">STATIC HOLD</span>
              )}
            </div>
            <div className="font-mono text-base sm:text-lg font-bold text-white tabular-nums mt-0.5">
              {formatDecimalCoord(telemetry.latitude)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
              {formatDmsCoord(telemetry.latitude, true)}
            </div>
          </div>

          <div className="rounded-xl bg-[#0B0F17] border border-slate-800/80 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Longitude</span>
              {telemetry.staticHoldEngaged && (
                <span className="font-mono text-amber-400 font-semibold">STATIC HOLD</span>
              )}
            </div>
            <div className="font-mono text-base sm:text-lg font-bold text-white tabular-nums mt-0.5">
              {formatDecimalCoord(telemetry.longitude)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
              {formatDmsCoord(telemetry.longitude, false)}
            </div>
          </div>
        </div>
      </div>

      {/* Compact Rally Telemetry Grid: Altitude, Satellites, Mode, Heading */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Altitude</span>
            <Mountain className="w-4 h-4 text-slate-400" />
          </div>
          <div className="font-mono text-xl font-bold text-white tabular-nums">
            {telemetry.altitudeM !== null ? `${telemetry.altitudeM.toFixed(1)}m` : '--.-m'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-emerald-400 mt-0.5">
            ± {telemetry.accuracyM !== null ? `${telemetry.accuracyM.toFixed(1)}m` : '--m'}
          </div>
        </div>

        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Satélites</span>
            <Satellite className="w-4 h-4 text-[#DC2626]" />
          </div>
          <div className="font-mono text-xl font-bold text-white tabular-nums">
            {telemetry.satellitesInUse}
            <span className="text-xs font-normal text-slate-400 ml-1">
              / {telemetry.satellitesVisible}
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
            Em uso / visíveis
          </div>
        </div>

        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-3.5">
          <div className="text-xs text-slate-400 mb-1">Modo GNSS</div>
          <div className="font-display text-sm sm:text-base font-bold text-white leading-snug truncate">
            {telemetry.modeLabel}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
            HDOP {telemetry.hdop !== null ? telemetry.hdop.toFixed(2) : '--'}
          </div>
        </div>

        <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Rumo</span>
            <Compass
              className="w-4 h-4 text-[#DC2626] transition-transform duration-150"
              style={{
                transform: headingVal !== null ? `rotate(${headingVal}deg)` : undefined,
              }}
            />
          </div>
          <div className="font-mono text-xl font-bold text-white tabular-nums">
            {headingVal !== null ? `${headingVal}° ${telemetry.headingCardinal}` : '--° --'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
            Bússola GNSS
          </div>
        </div>
      </div>
    </div>
  );
};
