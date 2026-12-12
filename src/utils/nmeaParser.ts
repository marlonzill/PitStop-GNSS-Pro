import type { GnssTelemetrySnapshot } from '../types/gnss';

const KNOTS_TO_KMH = 1.852;
const STATIONARY_NOISE_CUTOFF_KMH = 1.5;
const MAX_VALID_SPEED_KMH = 260.0;
const MAX_VALID_SPEED_MPS = MAX_VALID_SPEED_KMH / 3.6;

export function computeNmeaChecksum(bodyWithoutDollarOrStar: string): string {
  let xor = 0;
  for (let i = 0; i < bodyWithoutDollarOrStar.length; i++) {
    xor ^= bodyWithoutDollarOrStar.charCodeAt(i);
  }
  return xor.toString(16).toUpperCase().padStart(2, '0');
}

export function buildNmeaSentence(body: string): string {
  const cleanBody = body.startsWith('$') ? body.slice(1) : body;
  const checksum = computeNmeaChecksum(cleanBody);
  return `$${cleanBody}*${checksum}`;
}

/**
 * Strict NMEA-0183 XOR checksum validator:
 * - Must begin with '$' and contain no concatenated '$'
 * - Must end with '*' followed by exactly 2 hex characters
 * - XOR of all characters between '$' and '*' must match the 2 hex digits
 */
export function validateNmeaChecksum(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (trimmed.length < 6 || !trimmed.startsWith('$')) return false;
  if (trimmed.indexOf('$', 1) !== -1) return false;

  const starIdx = trimmed.indexOf('*');
  if (starIdx <= 1 || starIdx + 3 !== trimmed.length) return false;

  const provided = trimmed.slice(starIdx + 1, starIdx + 3).toUpperCase();
  if (!/^[0-9A-F]{2}$/.test(provided)) return false;

  const payload = trimmed.slice(1, starIdx);
  return computeNmeaChecksum(payload) === provided;
}

export function formatDecimalCoord(value: number | null): string {
  if (value === null || Number.isNaN(value)) return '---.--------°';
  return `${value.toFixed(8)}°`;
}

export function degToCardinal(deg: number | null): string {
  if (deg === null || Number.isNaN(deg)) return '--';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = ((deg % 360) + 360) % 360;
  const index = Math.round(normalized / 45) % 8;
  return dirs[index];
}

function parseNmeaLatLon(coordStr: string, hemi: string): number | null {
  if (!coordStr || !hemi) return null;
  const raw = Number.parseFloat(coordStr);
  if (Number.isNaN(raw)) return null;
  const degrees = Math.floor(raw / 100.0);
  const minutes = raw - degrees * 100.0;
  let decimal = degrees + minutes / 60.0;
  if (hemi === 'S' || hemi === 'W') decimal = -decimal;
  return decimal;
}

function formatLocalTimeMs(epochMs: number): string {
  const d = new Date(epochMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function createInitialTelemetrySnapshot(): GnssTelemetrySnapshot {
  return {
    connectionState: 'disconnected',
    deviceName: '',
    latitude: null,
    longitude: null,
    gnssTime: '--:--:--.---',
    gnssUtc: '',
    injectedTime: '--:--:--.---',
    mockLatencyMs: 0,
    hasFix: false,
    fixQuality: 0,
    fixQualityLabel: 'SEM FIX',
    updateRateHz: 0,
    speedKmh: 0,
    speedMps: 0,
    bearingDeg: 0,
    ellipsoidalAltitudeM: 0,
    orthometricAltitudeM: 0,
    geoidSeparationM: 0,
    hdop: 0,
    accuracyM: 0,
    totalSatsInUse: 0,
    gpsSatsInUse: 0,
    glonassSatsInUse: 0,
    ggaPackets: 0,
    rmcPackets: 0,
    droppedPackets: 0,
    corruptedPackets: 0,
  };
}

export class NmeaStreamParser {
  private snap: GnssTelemetrySnapshot = createInitialTelemetrySnapshot();
  private odometerFactor = 1.0;
  private rxStamps: number[] = [];
  private gnssYear = -1;
  private gnssMonth = -1;
  private gnssDay = -1;
  private lastGnssEpochMs = 0;
  private gsaMode = 0;
  private cachedGstRmsM: number | null = null;
  private cachedGstAtMs = 0;

  setOdometerFactor(factor: number) {
    if (!Number.isNaN(factor)) {
      this.odometerFactor = Math.max(0.8, Math.min(1.2, factor));
    }
  }

  reset() {
    this.snap = createInitialTelemetrySnapshot();
    this.rxStamps = [];
    this.gnssYear = -1;
    this.gnssMonth = -1;
    this.gnssDay = -1;
    this.lastGnssEpochMs = 0;
    this.gsaMode = 0;
    this.cachedGstRmsM = null;
    this.cachedGstAtMs = 0;
  }

  getSnapshot(): GnssTelemetrySnapshot {
    const cutoff = Date.now() - 1000;
    while (this.rxStamps.length > 0 && this.rxStamps[0] <= cutoff) {
      this.rxStamps.shift();
    }
    return {
      ...this.snap,
      updateRateHz: this.snap.hasFix ? this.rxStamps.length : 0,
    };
  }

  private updateFixQualityLabel() {
    if (this.snap.fixQuality <= 0) {
      this.snap.fixQualityLabel = 'SEM FIX';
    } else if (this.snap.fixQuality === 2) {
      this.snap.fixQualityLabel = 'DGPS / SBAS';
    } else if (this.snap.fixQuality === 4 || this.snap.fixQuality === 5) {
      this.snap.fixQualityLabel = 'RTK';
    } else if (this.gsaMode === 2) {
      this.snap.fixQualityLabel = 'NORMAL 2D';
    } else {
      this.snap.fixQualityLabel = 'NORMAL 3D';
    }
  }

  private parseGnssUtcEpochMs(rawUtc: string, nowMs: number): number | null {
    if (!rawUtc || rawUtc.length < 6) return null;
    const hh = Number.parseInt(rawUtc.slice(0, 2), 10);
    const mm = Number.parseInt(rawUtc.slice(2, 4), 10);
    const ss = Number.parseInt(rawUtc.slice(4, 6), 10);
    if ([hh, mm, ss].some(Number.isNaN)) return null;

    let ms = 0;
    const dotIdx = rawUtc.indexOf('.');
    if (dotIdx >= 0 && dotIdx + 1 < rawUtc.length) {
      const frac = rawUtc.slice(dotIdx + 1).padEnd(3, '0').slice(0, 3);
      const parsedMs = Number.parseInt(frac, 10);
      if (!Number.isNaN(parsedMs)) ms = parsedMs;
    }

    const nowDate = new Date(nowMs);
    const year = this.gnssYear > 0 ? this.gnssYear : nowDate.getUTCFullYear();
    const month = this.gnssMonth > 0 ? this.gnssMonth - 1 : nowDate.getUTCMonth();
    const day = this.gnssDay > 0 ? this.gnssDay : nowDate.getUTCDate();

    let epoch = Date.UTC(year, month, day, hh, mm, ss, ms);
    if (this.gnssYear <= 0) {
      if (epoch - nowMs > 43_200_000) epoch -= 86_400_000;
      else if (nowMs - epoch > 43_200_000) epoch += 86_400_000;
    }
    return epoch;
  }

  ingestSentence(rawSentence: string, nowMs = Date.now()) {
    const trimmed = rawSentence.trim();
    if (!trimmed) return;

    // Rule 1: Strict XOR Checksum validation before parsing any field
    if (!validateNmeaChecksum(trimmed)) {
      this.snap.corruptedPackets += 1;
      return;
    }

    const starIdx = trimmed.indexOf('*');
    const content = trimmed.slice(1, starIdx);
    const fields = content.split(',');
    const header = (fields[0] || '').toUpperCase();
    const talker = header.slice(0, 2);
    const type = header.slice(2);

    if (type === 'RMC') {
      this.snap.rmcPackets += 1;
      const ddmmyy = fields[9] || '';
      if (ddmmyy.length >= 6) {
        const dd = Number.parseInt(ddmmyy.slice(0, 2), 10);
        const mo = Number.parseInt(ddmmyy.slice(2, 4), 10);
        const yy = Number.parseInt(ddmmyy.slice(4, 6), 10);
        if (!Number.isNaN(dd) && !Number.isNaN(mo) && !Number.isNaN(yy)) {
          this.gnssDay = dd;
          this.gnssMonth = mo;
          this.gnssYear = 2000 + yy;
        }
      }
      if (fields[1]) {
        this.snap.gnssUtc = fields[1].trim();
        const epoch = this.parseGnssUtcEpochMs(fields[1], nowMs);
        if (epoch !== null) {
          this.lastGnssEpochMs = epoch;
          this.snap.gnssTime = formatLocalTimeMs(epoch);
        }
      }
      if (fields[2] === 'A') {
        this.snap.hasFix = true;
        if (this.snap.fixQuality === 0) {
          this.snap.fixQuality = 1;
          this.updateFixQualityLabel();
        }
        const lat = parseNmeaLatLon(fields[3], fields[4]);
        const lon = parseNmeaLatLon(fields[5], fields[6]);
        if (lat !== null && lon !== null) {
          this.snap.latitude = lat;
          this.snap.longitude = lon;
        }
        const knots = Number.parseFloat(fields[7]);
        if (!Number.isNaN(knots)) {
          const rawKmh = Math.max(0, knots) * KNOTS_TO_KMH * this.odometerFactor;
          const speedKmh = rawKmh < STATIONARY_NOISE_CUTOFF_KMH ? 0.0 : rawKmh;
          const mps = speedKmh / 3.6;
          if (mps <= MAX_VALID_SPEED_MPS) {
            this.snap.speedKmh = speedKmh;
            this.snap.speedMps = mps;
          }
        }
        const bearing = Number.parseFloat(fields[8]);
        if (!Number.isNaN(bearing)) {
          this.snap.bearingDeg = ((bearing % 360) + 360) % 360;
        }
        this.snap.injectedTime = formatLocalTimeMs(nowMs);
        if (this.lastGnssEpochMs > 0) {
          this.snap.mockLatencyMs = Math.max(0, nowMs - this.lastGnssEpochMs);
        }
      } else if (fields[2] === 'V') {
        this.snap.hasFix = false;
        this.snap.fixQuality = 0;
        this.updateFixQualityLabel();
      }
    } else if (type === 'GGA') {
      this.snap.ggaPackets += 1;
      if (fields[1]) {
        this.snap.gnssUtc = fields[1].trim();
        const epoch = this.parseGnssUtcEpochMs(fields[1], nowMs);
        if (epoch !== null) {
          this.lastGnssEpochMs = epoch;
          this.snap.gnssTime = formatLocalTimeMs(epoch);
        }
      }
      const qual = Number.parseInt(fields[6], 10);
      if (!Number.isNaN(qual)) {
        this.snap.fixQuality = qual;
        this.snap.hasFix = qual > 0;
        this.updateFixQualityLabel();
      }
      const satsInUse = Number.parseInt(fields[7], 10);
      if (!Number.isNaN(satsInUse)) {
        this.snap.totalSatsInUse = satsInUse;
      }
      const hdop = Number.parseFloat(fields[8]);
      if (!Number.isNaN(hdop)) {
        this.snap.hdop = hdop;
        if (this.cachedGstRmsM !== null && nowMs - this.cachedGstAtMs <= 5000) {
          this.snap.accuracyM = this.cachedGstRmsM;
        } else {
          const mult = this.snap.fixQuality === 2 ? 1.5 : 2.5;
          this.snap.accuracyM = Math.max(0.5, hdop * mult);
        }
      }
      const altMsl = Number.parseFloat(fields[9]);
      const geoidSep = Number.parseFloat(fields[11]);
      if (!Number.isNaN(altMsl)) {
        const sep = Number.isNaN(geoidSep) ? 0.0 : geoidSep;
        this.snap.orthometricAltitudeM = altMsl;
        this.snap.geoidSeparationM = sep;
        this.snap.ellipsoidalAltitudeM = altMsl + sep;
      }

      if (this.snap.hasFix) {
        const lat = parseNmeaLatLon(fields[2], fields[3]);
        const lon = parseNmeaLatLon(fields[4], fields[5]);
        if (lat !== null && lon !== null) {
          this.snap.latitude = lat;
          this.snap.longitude = lon;
        }
        this.rxStamps.push(nowMs);
        const cutoff = nowMs - 1000;
        while (this.rxStamps.length > 0 && this.rxStamps[0] <= cutoff) {
          this.rxStamps.shift();
        }
        this.snap.updateRateHz = this.rxStamps.length;
        this.snap.injectedTime = formatLocalTimeMs(nowMs);
        if (this.lastGnssEpochMs > 0) {
          this.snap.mockLatencyMs = Math.max(0, nowMs - this.lastGnssEpochMs);
        }
      }
    } else if (type === 'GSA') {
      const mode = Number.parseInt(fields[2], 10);
      if (!Number.isNaN(mode)) {
        this.gsaMode = mode;
        this.updateFixQualityLabel();
      }
      let gps = 0;
      let glonass = 0;
      const sysId = fields.length >= 19 ? Number.parseInt(fields[18], 10) : -1;
      for (let i = 3; i <= 14; i++) {
        const prn = Number.parseInt(fields[i], 10);
        if (Number.isNaN(prn) || prn <= 0) continue;
        if (talker === 'GL' || sysId === 2 || (prn >= 65 && prn <= 96)) {
          glonass += 1;
        } else if (talker === 'GP' || sysId === 1 || (prn >= 1 && prn <= 32)) {
          gps += 1;
        }
      }
      if (talker === 'GP' || sysId === 1) this.snap.gpsSatsInUse = gps;
      else if (talker === 'GL' || sysId === 2) this.snap.glonassSatsInUse = glonass;
      else if (talker === 'GN') {
        if (gps > 0) this.snap.gpsSatsInUse = gps;
        if (glonass > 0) this.snap.glonassSatsInUse = glonass;
      }
    } else if (type === 'GST' && fields.length >= 8) {
      const latErr = Number.parseFloat(fields[6]);
      const lonErr = Number.parseFloat(fields[7]);
      if (!Number.isNaN(latErr) && !Number.isNaN(lonErr) && latErr >= 0 && lonErr >= 0) {
        const rms = Math.max(0.1, Math.sqrt(latErr * latErr + lonErr * lonErr));
        this.cachedGstRmsM = rms;
        this.cachedGstAtMs = nowMs;
        this.snap.accuracyM = rms;
      }
    }
  }
}
