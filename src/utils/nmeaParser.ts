import type { GnssConstellation, GnssFixMode, GnssTelemetry, SatelliteInfo } from '../types/gnss';

const KNOTS_TO_MPS = 0.514444444;
const MPS_TO_KMH = 3.6;
const STATIC_HOLD_THRESHOLD_KMH = 1.2;
const STATIC_HOLD_DWELL_MS = 2000;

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

export function validateNmeaChecksum(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (!trimmed.startsWith('$')) return false;
  const starIdx = trimmed.indexOf('*');
  if (starIdx === -1) return true;
  const payload = trimmed.slice(1, starIdx);
  const provided = trimmed.slice(starIdx + 1, starIdx + 3).toUpperCase();
  return computeNmeaChecksum(payload) === provided;
}

/**
 * Formats coordinate in IEEE-754 64-bit double precision with 8 full decimal places (~1.1 mm resolution).
 */
export function formatDecimalCoord(value: number | null): string {
  if (value === null || Number.isNaN(value)) return '---.--------°';
  return `${value.toFixed(8)}°`;
}

export function formatDmsCoord(value: number | null, isLat: boolean): string {
  if (value === null || Number.isNaN(value)) {
    return isLat ? `--°--'--.--"N` : `---°--'--.--"E`;
  }
  const dir = isLat ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'W';
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60.0;
  const min = Math.floor(minFloat);
  const sec = (minFloat - min) * 60.0;
  const degStr = isLat ? String(deg).padStart(2, '0') : String(deg).padStart(3, '0');
  const minStr = String(min).padStart(2, '0');
  const secStr = sec.toFixed(3).padStart(6, '0');
  return `${degStr}°${minStr}'${secStr}"${dir}`;
}

export function degToCardinal(deg: number | null): string {
  if (deg === null || Number.isNaN(deg)) return '--';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = ((deg % 360) + 360) % 360;
  const index = Math.round(normalized / 45) % 8;
  return dirs[index];
}

/**
 * Converts NMEA DDMM.MMMMMM / DDDMM.MMMMMM into pure 64-bit double decimal degrees
 * without intermediate float rounding.
 */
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

function parseUtcTime(rawTime: string): { utc: string; local: string } {
  if (!rawTime || rawTime.length < 6) {
    return { utc: '--:--:--', local: '--:--:--' };
  }
  const hh = parseInt(rawTime.slice(0, 2), 10);
  const mm = parseInt(rawTime.slice(2, 4), 10);
  const ss = parseInt(rawTime.slice(4, 6), 10);
  if ([hh, mm, ss].some(Number.isNaN)) {
    return { utc: '--:--:--', local: '--:--:--' };
  }
  const utc = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;

  const now = new Date();
  const utcDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hh, mm, ss));
  const local = utcDate.toLocaleTimeString('pt-BR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return { utc, local };
}

function talkerToConstellation(talker: string, svId?: number): GnssConstellation {
  if (talker === 'GL') return 'GLONASS';
  if (talker === 'GA') return 'GALILEO';
  if (talker === 'GB' || talker === 'BD') return 'BEIDOU';
  if (svId !== undefined && svId >= 65 && svId <= 96) return 'GLONASS';
  if (svId !== undefined && svId >= 33 && svId <= 64) return 'SBAS';
  return 'GPS';
}

export function createInitialTelemetry(): GnssTelemetry {
  return {
    speedKmh: 0,
    rawSpeedKmh: 0,
    updateRateHz: 0,
    utcTime: '--:--:--',
    localTime: '--:--:--',
    latitude: null,
    longitude: null,
    altitudeM: null,
    ellipsoidalAltitudeM: null,
    geoidSeparationM: null,
    accuracyM: null,
    verticalAccuracyM: null,
    hdop: null,
    vdop: null,
    pdop: null,
    headingDeg: null,
    headingCardinal: '--',
    satellitesInUse: 0,
    satellitesVisible: 0,
    modeLabel: 'AGUARDANDO',
    fixQuality: 0,
    fixType: 'Sem Fix',
    constellationsActive: [],
    bytesPerSec: 0,
    staticHoldEngaged: false,
    receiverBatteryPercent: null,
    receiverBatteryStatus: 'unknown',
    receiverBatteryLow: false,
    receiverBatterySource: '',
    receiverTempC: null,
  };
}

export class NmeaStreamParser {
  private telemetry: GnssTelemetry = createInitialTelemetry();
  private satellitesMap = new Map<string, SatelliteInfo>();
  private activeIdsBySystem = new Map<GnssConstellation, Set<number>>();
  private rmcTimestamps: number[] = [];
  private byteWindow: Array<{ ts: number; bytes: number }> = [];

  private staticHoldEnabled = false;
  private odometerFactor = 1.0;
  private lowSpeedSinceMs: number | null = null;
  private stableLat: number | null = null;
  private stableLon: number | null = null;
  private stableAltMsl: number | null = null;
  private stableEllipsoidalAlt: number | null = null;

  setOptions(options: { staticHoldEnabled?: boolean; odometerFactor?: number }) {
    if (typeof options.staticHoldEnabled === 'boolean') {
      this.staticHoldEnabled = options.staticHoldEnabled;
      if (!this.staticHoldEnabled) {
        this.lowSpeedSinceMs = null;
        this.telemetry.staticHoldEngaged = false;
      }
    }
    if (typeof options.odometerFactor === 'number' && !Number.isNaN(options.odometerFactor)) {
      this.odometerFactor = Math.max(0.8, Math.min(1.2, options.odometerFactor));
    }
  }

  reset() {
    this.telemetry = createInitialTelemetry();
    this.satellitesMap.clear();
    this.activeIdsBySystem.clear();
    this.rmcTimestamps = [];
    this.byteWindow = [];
    this.lowSpeedSinceMs = null;
    this.stableLat = null;
    this.stableLon = null;
    this.stableAltMsl = null;
    this.stableEllipsoidalAlt = null;
  }

  private applyPositionWithStaticHold(lat: number, lon: number, nowMs: number) {
    let engageHold = false;
    if (this.staticHoldEnabled && this.telemetry.rawSpeedKmh < STATIC_HOLD_THRESHOLD_KMH) {
      if (this.lowSpeedSinceMs === null) {
        this.lowSpeedSinceMs = nowMs;
      } else if (
        this.stableLat !== null &&
        this.stableLon !== null &&
        nowMs - this.lowSpeedSinceMs >= STATIC_HOLD_DWELL_MS
      ) {
        engageHold = true;
      }
    } else {
      this.lowSpeedSinceMs = null;
    }

    if (engageHold) {
      this.telemetry.latitude = this.stableLat;
      this.telemetry.longitude = this.stableLon;
      this.telemetry.speedKmh = 0;
      this.telemetry.staticHoldEngaged = true;
    } else {
      this.stableLat = lat;
      this.stableLon = lon;
      this.telemetry.latitude = lat;
      this.telemetry.longitude = lon;
      this.telemetry.speedKmh = this.telemetry.rawSpeedKmh;
      this.telemetry.staticHoldEngaged = false;
    }
  }

  private recomputeAccuracyMetrics() {
    const hdop = this.telemetry.hdop;
    if (hdop !== null) {
      const multiplier = this.telemetry.fixQuality === 2 ? 1.8 : 2.5;
      this.telemetry.accuracyM = Math.max(0.5, hdop * multiplier);
    }
    const vdop = this.telemetry.vdop ?? this.telemetry.hdop;
    if (vdop !== null) {
      this.telemetry.verticalAccuracyM = Math.max(0.5, vdop * 2.5);
    }
  }

  ingestSentence(
    rawSentence: string,
    nowMs = Date.now()
  ): {
    telemetry: GnssTelemetry;
    satellites: SatelliteInfo[];
    talker: string;
    type: string;
  } {
    const trimmed = rawSentence.trim();
    const starIdx = trimmed.indexOf('*');
    const content = starIdx !== -1 ? trimmed.slice(1, starIdx) : trimmed.slice(1);
    const fields = content.split(',');
    const header = (fields[0] || '').toUpperCase();
    const talker = header.slice(0, 2);
    const type = header.slice(2);

    this.byteWindow.push({ ts: nowMs, bytes: trimmed.length + 2 });
    const cutoff = nowMs - 1000;
    while (this.byteWindow.length > 0 && this.byteWindow[0].ts < cutoff) {
      this.byteWindow.shift();
    }
    const bytesSum = this.byteWindow.reduce((acc, item) => acc + item.bytes, 0);
    this.telemetry.bytesPerSec = bytesSum;

    if (type === 'RMC') {
      const timeObj = parseUtcTime(fields[1]);
      if (fields[1]) {
        this.telemetry.utcTime = timeObj.utc;
        this.telemetry.localTime = timeObj.local;
      }
      const status = fields[2];
      if (status === 'A') {
        const knots = Number.parseFloat(fields[7]);
        if (!Number.isNaN(knots)) {
          const mps = Math.max(0, knots) * KNOTS_TO_MPS * this.odometerFactor;
          this.telemetry.rawSpeedKmh = mps * MPS_TO_KMH;
        }

        const lat = parseNmeaLatLon(fields[3], fields[4]);
        const lon = parseNmeaLatLon(fields[5], fields[6]);
        if (lat !== null && lon !== null) {
          this.applyPositionWithStaticHold(lat, lon, nowMs);
        }

        const course = Number.parseFloat(fields[8]);
        if (!Number.isNaN(course)) {
          const normCourse = ((course % 360) + 360) % 360;
          this.telemetry.headingDeg = normCourse;
          this.telemetry.headingCardinal = degToCardinal(normCourse);
        }

        this.rmcTimestamps.push(nowMs);
        const hzCutoff = nowMs - 1000;
        while (this.rmcTimestamps.length > 0 && this.rmcTimestamps[0] <= hzCutoff) {
          this.rmcTimestamps.shift();
        }
        this.telemetry.updateRateHz = Math.min(30, this.rmcTimestamps.length);
      }
    } else if (type === 'GGA') {
      const timeObj = parseUtcTime(fields[1]);
      if (fields[1]) {
        this.telemetry.utcTime = timeObj.utc;
        this.telemetry.localTime = timeObj.local;
      }

      const fixQual = parseInt(fields[6], 10);
      if (!Number.isNaN(fixQual)) {
        this.telemetry.fixQuality = fixQual;
      }

      const lat = parseNmeaLatLon(fields[2], fields[3]);
      const lon = parseNmeaLatLon(fields[4], fields[5]);
      if (lat !== null && lon !== null) {
        this.applyPositionWithStaticHold(lat, lon, nowMs);
        if (this.telemetry.fixQuality > 0) {
          this.rmcTimestamps.push(nowMs);
          const hzCutoff = nowMs - 1000;
          while (this.rmcTimestamps.length > 0 && this.rmcTimestamps[0] <= hzCutoff) {
            this.rmcTimestamps.shift();
          }
          this.telemetry.updateRateHz = Math.min(30, this.rmcTimestamps.length);
        }
      }

      const satsInUse = parseInt(fields[7], 10);
      if (!Number.isNaN(satsInUse)) {
        this.telemetry.satellitesInUse = satsInUse;
      }
      const hdop = Number.parseFloat(fields[8]);
      if (!Number.isNaN(hdop)) {
        this.telemetry.hdop = hdop;
      }

      const altMsl = Number.parseFloat(fields[9]);
      const geoidSep = Number.parseFloat(fields[11]);
      if (!Number.isNaN(altMsl)) {
        const sep = Number.isNaN(geoidSep) ? 0.0 : geoidSep;
        const ellipsoidal = altMsl + sep;
        if (this.telemetry.staticHoldEngaged && this.stableAltMsl !== null) {
          this.telemetry.altitudeM = this.stableAltMsl;
          this.telemetry.ellipsoidalAltitudeM = this.stableEllipsoidalAlt;
        } else {
          this.stableAltMsl = altMsl;
          this.stableEllipsoidalAlt = ellipsoidal;
          this.telemetry.altitudeM = altMsl;
          this.telemetry.ellipsoidalAltitudeM = ellipsoidal;
        }
        if (!Number.isNaN(geoidSep)) {
          this.telemetry.geoidSeparationM = geoidSep;
        }
      }

      this.recomputeAccuracyMetrics();
    } else if (type === 'GSA') {
      const fixModeNum = parseInt(fields[2], 10);
      let fixType: GnssFixMode = 'Sem Fix';
      if (this.telemetry.fixQuality === 2) fixType = 'DGPS';
      else if (this.telemetry.fixQuality === 4 || this.telemetry.fixQuality === 5) fixType = 'RTK';
      else if (fixModeNum === 2) fixType = '2D';
      else if (fixModeNum === 3) fixType = '3D';
      this.telemetry.fixType = fixType;

      const sysFromTalker = talkerToConstellation(talker);
      const activeSet = new Set<number>();
      for (let i = 3; i <= 14; i++) {
        const prn = parseInt(fields[i], 10);
        if (!Number.isNaN(prn) && prn > 0) {
          activeSet.add(prn);
        }
      }
      if (talker === 'GN') {
        const systemId = parseInt(fields[18], 10);
        const mappedSys: GnssConstellation =
          systemId === 2 ? 'GLONASS' : systemId === 3 ? 'GALILEO' : systemId === 4 ? 'BEIDOU' : 'GPS';
        this.activeIdsBySystem.set(mappedSys, activeSet);
      } else {
        this.activeIdsBySystem.set(sysFromTalker, activeSet);
      }

      const pdop = Number.parseFloat(fields[15]);
      const hdop = Number.parseFloat(fields[16]);
      const vdop = Number.parseFloat(fields[17]);
      if (!Number.isNaN(pdop)) this.telemetry.pdop = pdop;
      if (!Number.isNaN(hdop)) this.telemetry.hdop = hdop;
      if (!Number.isNaN(vdop)) this.telemetry.vdop = vdop;

      this.recomputeAccuracyMetrics();
      this.syncSatellitesActiveFlags();
    } else if (type === 'GSV') {
      const system = talkerToConstellation(talker);
      for (let i = 4; i + 3 < fields.length; i += 4) {
        const id = parseInt(fields[i], 10);
        const elevation = parseInt(fields[i + 1], 10);
        const azimuth = parseInt(fields[i + 2], 10);
        const snr = parseInt(fields[i + 3], 10);
        if (Number.isNaN(id)) continue;

        const satSys = talker === 'GP' && id >= 33 && id <= 64 ? 'SBAS' : system;
        const key = `${satSys}-${id}`;
        const prefix =
          satSys === 'GLONASS'
            ? 'R'
            : satSys === 'GALILEO'
              ? 'E'
              : satSys === 'BEIDOU'
                ? 'C'
                : satSys === 'SBAS'
                  ? 'S'
                  : 'G';
        const activeSet = this.activeIdsBySystem.get(satSys);
        const inUse =
          (activeSet?.has(id) ?? false) ||
          (this.activeIdsBySystem.get('GPS')?.has(id) ?? false) ||
          (satSys === 'SBAS' && !Number.isNaN(snr) && snr > 20);

        this.satellitesMap.set(key, {
          id,
          prn: `${prefix}${String(id).padStart(2, '0')}`,
          system: satSys,
          elevation: Number.isNaN(elevation) ? 0 : elevation,
          azimuth: Number.isNaN(azimuth) ? 0 : azimuth,
          snr: Number.isNaN(snr) ? 0 : snr,
          inUse,
        });
      }
      this.telemetry.satellitesVisible = this.satellitesMap.size;
    } else if (type === 'VTG') {
      const course = Number.parseFloat(fields[1]);
      if (!Number.isNaN(course)) {
        const normCourse = ((course % 360) + 360) % 360;
        this.telemetry.headingDeg = normCourse;
        this.telemetry.headingCardinal = degToCardinal(normCourse);
      }
      const knots = Number.parseFloat(fields[5]);
      if (!Number.isNaN(knots)) {
        const mps = Math.max(0, knots) * KNOTS_TO_MPS * this.odometerFactor;
        this.telemetry.rawSpeedKmh = mps * MPS_TO_KMH;
        this.telemetry.speedKmh = this.telemetry.staticHoldEngaged ? 0 : this.telemetry.rawSpeedKmh;
      } else {
        const kmh = Number.parseFloat(fields[7]);
        if (!Number.isNaN(kmh)) {
          this.telemetry.rawSpeedKmh = Math.max(0, kmh) * this.odometerFactor;
          this.telemetry.speedKmh = this.telemetry.staticHoldEngaged ? 0 : this.telemetry.rawSpeedKmh;
        }
      }
    } else if (header === 'PGRMT') {
      // Garmin Sensor Status: $PGRMT,<model>,<rom>,<rx_fail>,<stored_data>,<rtc_bat>,<osc>,<data>,<temp_C>,<cfg>
      const powerFlag = (fields[5] || '').trim().toUpperCase();
      const tempVal = Number.parseFloat((fields[8] || '').trim());
      if (!Number.isNaN(tempVal) && tempVal >= -40 && tempVal <= 100) {
        this.telemetry.receiverTempC = tempVal;
      }

      const numericMatch = powerFlag.match(/^(\d{1,3})%?$/);
      if (numericMatch) {
        const pct = Math.max(0, Math.min(100, Number.parseInt(numericMatch[1], 10)));
        this.telemetry.receiverBatteryPercent = pct;
        this.telemetry.receiverBatteryLow = pct < 20;
        this.telemetry.receiverBatteryStatus = pct < 20 ? 'low' : 'ok';
        this.telemetry.receiverBatterySource = '$PGRMT';
      } else if (powerFlag === 'L' || powerFlag === 'LOW') {
        this.telemetry.receiverBatteryLow = true;
        this.telemetry.receiverBatteryStatus = 'low';
        this.telemetry.receiverBatterySource = '$PGRMT';
      } else if (powerFlag === 'R' || powerFlag === 'OK') {
        this.telemetry.receiverBatteryLow =
          this.telemetry.receiverBatteryPercent !== null && this.telemetry.receiverBatteryPercent < 20;
        this.telemetry.receiverBatteryStatus = this.telemetry.receiverBatteryLow ? 'low' : 'ok';
        if (!this.telemetry.receiverBatterySource) {
          this.telemetry.receiverBatterySource = '$PGRMT';
        }
      }
    } else if (header === 'PGRMB') {
      // Garmin Beacon / Extended Power Status
      for (let i = 1; i < fields.length; i++) {
        const token = (fields[i] || '').trim().toUpperCase();
        if (!token) continue;
        const pctMatch = token.match(/^(?:BAT(?:TERY)?[=:]?)?(\d{1,3})%$/);
        if (pctMatch) {
          const pct = Math.max(0, Math.min(100, Number.parseInt(pctMatch[1], 10)));
          this.telemetry.receiverBatteryPercent = pct;
          this.telemetry.receiverBatteryLow = pct < 20;
          this.telemetry.receiverBatteryStatus = pct < 20 ? 'low' : 'ok';
          this.telemetry.receiverBatterySource = '$PGRMB';
          break;
        }
        if (token === 'LOW' || token === 'LOW_BAT' || (i >= 6 && token === 'L')) {
          this.telemetry.receiverBatteryLow = true;
          this.telemetry.receiverBatteryStatus = 'low';
          this.telemetry.receiverBatterySource = '$PGRMB';
          break;
        }
      }
    }

    this.updateModeLabel();

    return {
      telemetry: { ...this.telemetry },
      satellites: this.getSortedSatellites(),
      talker,
      type,
    };
  }

  private syncSatellitesActiveFlags() {
    let totalInUse = 0;
    for (const [key, sat] of this.satellitesMap.entries()) {
      const sysSet = this.activeIdsBySystem.get(sat.system);
      const isActive =
        (sysSet?.has(sat.id) ?? false) ||
        (sat.system === 'SBAS' && sat.snr > 20 && this.telemetry.fixQuality >= 2);
      if (isActive !== sat.inUse) {
        this.satellitesMap.set(key, { ...sat, inUse: isActive });
      }
      if (isActive) totalInUse++;
    }
    if (totalInUse > 0 && this.telemetry.satellitesInUse === 0) {
      this.telemetry.satellitesInUse = totalInUse;
    }
  }

  private updateModeLabel() {
    const activeSystems = new Set<GnssConstellation>();
    for (const sat of this.satellitesMap.values()) {
      if (sat.inUse) activeSystems.add(sat.system);
    }
    this.telemetry.constellationsActive = Array.from(activeSystems);

    if (this.telemetry.fixQuality === 0 && this.telemetry.latitude === null) {
      this.telemetry.modeLabel = 'AGUARDANDO';
      return;
    }

    const hasGps = activeSystems.has('GPS');
    const hasGlonass = activeSystems.has('GLONASS');
    const hasSbas = activeSystems.has('SBAS') || this.telemetry.fixQuality === 2;

    if (hasGps && hasGlonass) {
      this.telemetry.modeLabel = hasSbas ? 'GPS + GLONASS · DGPS' : 'GPS + GLONASS';
    } else if (hasSbas) {
      this.telemetry.modeLabel = 'DGPS';
    } else if (hasGlonass) {
      this.telemetry.modeLabel = 'GLONASS';
    } else {
      this.telemetry.modeLabel = 'GPS 3D';
    }
  }

  getSortedSatellites(): SatelliteInfo[] {
    return Array.from(this.satellitesMap.values()).sort((a, b) => {
      if (a.inUse !== b.inUse) return a.inUse ? -1 : 1;
      if (b.snr !== a.snr) return b.snr - a.snr;
      return a.id - b.id;
    });
  }
}
