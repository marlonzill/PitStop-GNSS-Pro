import type { BlackboxDiagnostics, GnssTelemetrySnapshot } from '../types/gnss';
import { degToCardinal, formatDecimalCoord } from './nmeaParser';
import { APP_VERSION } from '../version';

export function buildClipboardTelemetryText(snapshot: GnssTelemetrySnapshot): string {
  const hasPos = snapshot.latitude !== null && snapshot.longitude !== null;
  const latStr = hasPos ? formatDecimalCoord(snapshot.latitude) : '---.--------°';
  const lonStr = hasPos ? formatDecimalCoord(snapshot.longitude) : '---.--------°';
  const fixStatus = snapshot.hasFix ? 'ATIVO' : 'SEM FIX';
  const rateText = snapshot.updateRateHz > 0 ? snapshot.updateRateHz.toFixed(1) : '0.0';
  const bearingCard = degToCardinal(snapshot.bearingDeg);

  return [
    'PITSTOP GNSS PRO · TELEMETRIA AO VIVO',
    `Latitude: ${latStr}`,
    `Longitude: ${lonStr}`,
    `Hora do Satélite (GNSS): ${snapshot.gnssTime}`,
    `Hora Injetada no Android (Mock): ${snapshot.injectedTime}`,
    `Atraso Real (Latência Mock): ${snapshot.hasFix ? `${snapshot.mockLatencyMs} ms` : '-- ms'}`,
    `Status / Qualidade: ${fixStatus} · ${snapshot.fixQualityLabel}`,
    `Taxa Atualização: ${rateText} Hz`,
    `Velocidade: ${snapshot.speedKmh.toFixed(1)} km/h (${snapshot.speedMps.toFixed(2)} m/s)`,
    `Rumo / Direção: ${snapshot.bearingDeg.toFixed(1)}° ${bearingCard}`,
    `Altitude Elipsoidal (Android): ${snapshot.ellipsoidalAltitudeM.toFixed(2)} m`,
    `Altitude Ortométrica (Mar): ${snapshot.orthometricAltitudeM.toFixed(2)} m`,
    `Separação Geoidal: ${snapshot.geoidSeparationM.toFixed(2)} m`,
    `Precisão Horizontal: HDOP ${snapshot.hdop.toFixed(2)} · ±${snapshot.accuracyM.toFixed(1)} m`,
    `Satélites em Uso: ${snapshot.totalSatsInUse} (GPS: ${snapshot.gpsSatsInUse} | GLONASS: ${snapshot.glonassSatsInUse})`,
    `Pacotes GGA: ${snapshot.ggaPackets} | RMC: ${snapshot.rmcPackets} | Descartados: ${snapshot.droppedPackets} | Corrompidos: ${snapshot.corruptedPackets}`,
  ].join('\n');
}

export function buildFullReportText(
  snapshot: GnssTelemetrySnapshot,
  diagnostics: BlackboxDiagnostics | null
): string {
  const lines: string[] = [
    `=== PITSTOP GNSS PRO ${APP_VERSION} · RELATÓRIO TÉCNICO & CAIXA-PRETA ===`,
    `Data/Hora Local: ${new Date().toLocaleString('pt-BR')}`,
    `Aparelho: ${diagnostics?.deviceModel || 'Não identificado'}`,
    `Versão Android: ${diagnostics?.androidVersion || 'Não identificada'}`,
    `Modo de Execução: ${diagnostics?.isBackgroundMode ? 'Segundo Plano Puro' : 'Primeiro Plano'}`,
    '',
    '--- Telemetria GNSS Atual ---',
    buildClipboardTelemetryText(snapshot),
    '',
    '--- Métricas de Engenharia & Watchdog ---',
    `Taxa Recebida Garmin: ${diagnostics ? diagnostics.garminRxHz.toFixed(1) : '0.0'} Hz`,
    `Taxa Injetada Android: ${diagnostics ? diagnostics.androidInjectHz.toFixed(1) : '0.0'} Hz`,
    `Intervalo Máximo entre Pacotes: ${diagnostics?.maxPacketGapMs ?? 0} ms`,
    `Linhas Antigas de Fila Descartadas (>15 linhas): ${diagnostics?.droppedPackets ?? snapshot.droppedPackets}`,
    `Pacotes Corrompidos Rejeitados (Checksum): ${diagnostics?.corruptedPackets ?? snapshot.corruptedPackets}`,
    `Picos Cinemáticos Filtrados (>260 km/h): ${diagnostics?.filteredSpikes ?? 0}`,
    `Status Watchdog SPP: Ativo (${diagnostics?.watchdogTimeoutMs ?? 10000} ms)`,
    '',
    '--- Histórico Completo de Eventos da Sessão ---',
  ];

  if (!diagnostics || diagnostics.events.length === 0) {
    lines.push('Nenhum evento registrado na sessão.');
  } else {
    for (const ev of diagnostics.events) {
      lines.push(`[${ev.timestamp}] [${ev.type}] ${ev.message}`);
    }
  }

  return lines.join('\n');
}

export async function copyTelemetryToClipboard(snapshot: GnssTelemetrySnapshot): Promise<boolean> {
  const text = buildClipboardTelemetryText(snapshot);
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback ignored
  }
  return false;
}

export async function exportFullReportTxt(
  snapshot: GnssTelemetrySnapshot,
  diagnostics: BlackboxDiagnostics | null
): Promise<'shared' | 'saved'> {
  const report = buildFullReportText(snapshot, diagnostics);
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
          title: 'Relatório Técnico PitStop GNSS Pro',
        });
        return 'shared';
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw err;
        }
      }
    }
  }

  try {
    const blob = new Blob([report], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // Ignore restricted WebView download failures
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(report);
    }
  } catch {
    // Ignore clipboard restrictions
  }

  return 'saved';
}
