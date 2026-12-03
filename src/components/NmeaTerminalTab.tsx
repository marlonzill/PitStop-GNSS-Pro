import React, { useMemo, useState } from 'react';
import { Download, Pause, Play, Trash2 } from 'lucide-react';
import type { NmeaLogEntry } from '../types/gnss';

interface NmeaTerminalTabProps {
  logs: NmeaLogEntry[];
  bytesPerSec: number;
  isPaused: boolean;
  onTogglePause: () => void;
  onClearLogs: () => void;
  onDownloadLogs: () => void;
}

type SentenceFilter = 'ALL' | 'GGA' | 'RMC' | 'GSV' | 'GSA';

export const NmeaTerminalTab: React.FC<NmeaTerminalTabProps> = ({
  logs,
  bytesPerSec,
  isPaused,
  onTogglePause,
  onClearLogs,
  onDownloadLogs,
}) => {
  const [typeFilter, setTypeFilter] = useState<SentenceFilter>('ALL');

  const kbps = (bytesPerSec / 1024).toFixed(2);

  const visibleLogs = useMemo(() => {
    if (typeFilter === 'ALL') return logs;
    return logs.filter((entry) => entry.type === typeFilter);
  }, [logs, typeFilter]);

  const getTalkerColor = (talker: string) => {
    if (talker === 'GL') return 'text-sky-400';
    if (talker === 'GN') return 'text-[#EF4444]';
    return 'text-emerald-400';
  };

  return (
    <div className="space-y-4">
      {/* Terminal Controls Header */}
      <div className="rounded-2xl bg-[#111827] border border-slate-800/90 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-white">
              Terminal NMEA 0183
            </h2>
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400 mt-0.5">
              <span>
                Taxa: <strong className="text-emerald-400">{kbps} KB/s</strong>
              </span>
              <span className="text-slate-600">·</span>
              <span>{logs.length} sentenças</span>
              {isPaused && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="text-amber-400 font-semibold">Pausado</span>
                </>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onTogglePause}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                isPaused
                  ? 'bg-emerald-600 border-emerald-500 text-white'
                  : 'bg-[#0B0F17] border-slate-700 hover:border-slate-600 text-slate-200'
              }`}
            >
              {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {isPaused ? 'Retomar' : 'Pausar'}
            </button>

            <button
              type="button"
              onClick={onClearLogs}
              disabled={logs.length === 0}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-[#0B0F17] border border-slate-700 hover:border-slate-600 disabled:opacity-40 text-xs font-semibold text-slate-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpar
            </button>

            <button
              type="button"
              onClick={onDownloadLogs}
              disabled={logs.length === 0}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Salvar Log (.txt)
            </button>
          </div>
        </div>

        {/* Fixed Equal 5-Column Sentence Filter Grid (No Horizontal Scroll) */}
        <div className="grid grid-cols-5 gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-xl w-full">
          {(['ALL', 'GGA', 'RMC', 'GSV', 'GSA'] as SentenceFilter[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`min-h-[36px] px-1 py-1.5 rounded-lg text-[11px] sm:text-xs font-mono font-semibold text-center transition-colors truncate cursor-pointer ${
                typeFilter === t ? 'bg-[#DC2626] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t === 'ALL' ? 'Todas' : t}
            </button>
          ))}
        </div>
      </div>

      {/* Live Raw Stream Box */}
      <div className="rounded-2xl bg-[#070A10] border border-slate-800/90 p-3.5 sm:p-4">
        <div className="h-[360px] sm:h-[420px] overflow-y-auto rally-scroll font-mono text-[11px] sm:text-xs leading-relaxed space-y-1">
          {visibleLogs.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500 text-center px-4">
              Aguardando fluxo NMEA 0183 ($GPGGA, $GPRMC, $GPGSV, $GPGSA)... Conecte um receptor para iniciar a leitura.
            </div>
          ) : (
            visibleLogs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 py-0.5 border-b border-slate-900/80 break-all"
              >
                <span className="text-slate-500 tabular-nums shrink-0 select-none">
                  {entry.timestamp}
                </span>
                <span className="text-slate-200">
                  <span className={`font-semibold ${getTalkerColor(entry.talker)}`}>
                    {entry.sentence.slice(0, 6)}
                  </span>
                  <span>{entry.sentence.slice(6)}</span>
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
