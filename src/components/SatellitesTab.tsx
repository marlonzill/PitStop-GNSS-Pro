import React, { useMemo, useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import type { GnssConstellation, SatelliteInfo } from '../types/gnss';

interface SatellitesTabProps {
  satellites: SatelliteInfo[];
  satellitesInUse: number;
  satellitesVisible: number;
}

type SystemFilter = 'ALL' | GnssConstellation;

export const SatellitesTab: React.FC<SatellitesTabProps> = ({
  satellites,
  satellitesInUse,
  satellitesVisible,
}) => {
  const [filter, setFilter] = useState<SystemFilter>('ALL');

  const computedInUse = useMemo(() => {
    const activeCount = satellites.filter((s) => s.inUse).length;
    return Math.max(satellitesInUse, activeCount);
  }, [satellites, satellitesInUse]);

  const computedVisible = Math.max(satellitesVisible, satellites.length);

  const filteredSatellites = useMemo(() => {
    if (filter === 'ALL') return satellites;
    return satellites.filter((s) => s.system === filter);
  }, [satellites, filter]);

  const getSnrBarColor = (snr: number, inUse: boolean) => {
    if (!inUse && snr < 22) return 'bg-slate-600';
    if (snr >= 38) return 'bg-emerald-500';
    if (snr >= 25) return 'bg-amber-500';
    return 'bg-[#DC2626]';
  };

  const formatShortSystem = (sys: GnssConstellation): string => {
    if (sys === 'GLONASS') return 'GLO';
    if (sys === 'GALILEO') return 'GAL';
    if (sys === 'BEIDOU') return 'BDS';
    return sys;
  };

  return (
    <div className="space-y-4">
      {/* Top Counter & Filter Bar */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-white">
            Constelação ao Vivo
          </h2>
          <p className="text-sm font-mono tabular-nums text-slate-300 mt-0.5">
            <span className="text-emerald-400 font-bold">{computedInUse} em uso</span>
            <span className="mx-2 text-slate-600">•</span>
            <span>{computedVisible} visíveis</span>
          </p>
        </div>

        {/* Constellation Filter Buttons */}
        <div className="grid grid-cols-4 gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-xl w-full sm:w-auto">
          {(['ALL', 'GPS', 'GLONASS', 'SBAS'] as SystemFilter[]).map((sys) => (
            <button
              key={sys}
              type="button"
              onClick={() => setFilter(sys)}
              className={`min-h-[36px] px-2 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === sys
                  ? 'bg-[#DC2626] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {sys === 'ALL' ? 'Todos' : sys === 'GLONASS' ? 'GLONASS' : sys}
            </button>
          ))}
        </div>
      </div>

      {/* Skyplot Polar Radar + Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Compact Polar Skyplot Radar */}
        <div className="xl:col-span-4 rounded-2xl bg-[#111827] border border-slate-800/90 p-4 flex flex-col items-center justify-center">
          <div className="w-full flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Mapa Celeste (Azimute / Elevação)</span>
            <span className="font-mono text-[11px] text-emerald-400">● Ativo</span>
          </div>

          <svg viewBox="0 0 220 220" className="w-48 h-48 sm:w-52 sm:h-52">
            <circle cx="110" cy="110" r="90" fill="#0B0F17" stroke="#1E293B" strokeWidth="1" />
            <circle cx="110" cy="110" r="60" fill="none" stroke="#1E293B" strokeWidth="1" strokeDasharray="3 3" />
            <circle cx="110" cy="110" r="30" fill="none" stroke="#1E293B" strokeWidth="1" strokeDasharray="3 3" />
            <line x1="110" y1="20" x2="110" y2="200" stroke="#1E293B" strokeWidth="1" />
            <line x1="20" y1="110" x2="200" y2="110" stroke="#1E293B" strokeWidth="1" />
            <text x="110" y="13" textAnchor="middle" fill="#DC2626" fontSize="10" fontWeight="700">N</text>
            <text x="209" y="113" textAnchor="middle" fill="#64748B" fontSize="10" fontWeight="600">L</text>
            <text x="110" y="214" textAnchor="middle" fill="#64748B" fontSize="10" fontWeight="600">S</text>
            <text x="11" y="113" textAnchor="middle" fill="#64748B" fontSize="10" fontWeight="600">O</text>

            {filteredSatellites.map((sat) => {
              const r = ((90 - Math.max(0, Math.min(90, sat.elevation))) / 90) * 90;
              const rad = ((sat.azimuth - 90) * Math.PI) / 180;
              const x = 110 + r * Math.cos(rad);
              const y = 110 + r * Math.sin(rad);
              return (
                <g key={`${sat.system}-${sat.id}`}>
                  <circle
                    cx={x}
                    cy={y}
                    r={sat.inUse ? 5 : 3.5}
                    fill={sat.inUse ? '#10B981' : '#64748B'}
                    stroke="#0B0F17"
                    strokeWidth="1.5"
                  />
                  {sat.inUse && (
                    <text
                      x={x}
                      y={y - 7}
                      textAnchor="middle"
                      fill="#E2E8F0"
                      fontSize="8"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {sat.prn}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Detailed Satellites Table — Compact Mobile-Fit Headers (ID | SIST. | SINAL | ELEV. | AZIM. | USO) */}
        <div className="xl:col-span-8 rounded-2xl bg-[#111827] border border-slate-800/90 overflow-hidden">
          {filteredSatellites.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              Conecte o receptor Garmin GLO 2 ou outro dispositivo NMEA para visualizar os satélites em tempo real.
            </div>
          ) : (
            <div className="max-h-[440px] overflow-y-auto rally-scroll">
              <table className="w-full text-left border-collapse table-fixed sm:table-auto">
                <thead className="sticky top-0 bg-[#0B0F17] border-b border-slate-800 text-[10px] sm:text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-2 sm:px-3.5 w-[13%] sm:w-auto">ID</th>
                    <th className="py-2.5 px-1.5 sm:px-3 w-[15%] sm:w-auto">SIST.</th>
                    <th className="py-2.5 px-1.5 sm:px-3 w-[32%] sm:w-44">SINAL</th>
                    <th className="py-2.5 px-1.5 sm:px-3 text-right w-[13%] sm:w-auto">ELEV.</th>
                    <th className="py-2.5 px-1.5 sm:px-3 text-right w-[14%] sm:w-auto">AZIM.</th>
                    <th className="py-2.5 px-1.5 sm:px-3.5 text-center w-[13%] sm:w-auto">USO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {filteredSatellites.map((sat) => {
                    const pct = Math.min(100, Math.max(0, (sat.snr / 55) * 100));
                    return (
                      <tr
                        key={`${sat.system}-${sat.id}`}
                        className="hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="py-2.5 px-2 sm:px-3.5 font-mono font-bold text-white tabular-nums whitespace-nowrap">
                          {sat.prn}
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-3 text-slate-300 font-medium whitespace-nowrap">
                          <span className="sm:hidden">{formatShortSystem(sat.system)}</span>
                          <span className="hidden sm:inline">{sat.system}</span>
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-3">
                          <div className="flex items-center gap-1.5 sm:gap-2">
                            <span className="font-mono tabular-nums text-slate-200 w-5 text-right shrink-0">
                              {sat.snr}
                            </span>
                            <div className="flex-1 h-2 bg-[#0B0F17] rounded-sm overflow-hidden border border-slate-800">
                              <div
                                className={`h-full transition-all duration-150 ${getSnrBarColor(
                                  sat.snr,
                                  sat.inUse
                                )}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-3 font-mono tabular-nums text-slate-300 text-right whitespace-nowrap">
                          {sat.elevation}°
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-3 font-mono tabular-nums text-slate-300 text-right whitespace-nowrap">
                          {sat.azimuth}°
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-3.5 text-center">
                          {sat.inUse ? (
                            <span className="inline-flex items-center justify-center gap-1 text-emerald-400 font-semibold">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span className="hidden md:inline">Ativo</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center justify-center gap-1 text-slate-500">
                              <Circle className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden md:inline">Visível</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
