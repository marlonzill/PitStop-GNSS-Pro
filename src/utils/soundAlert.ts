let audioCtx: AudioContext | null = null;
let lastBeepAtMs = 0;
const BEEP_COOLDOWN_MS = 2500;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      audioCtx = new Ctor();
    }
  }
  return audioCtx;
}

export function unlockAudioContext(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore audio context errors on restricted environments
  }
}

export function playSignalLossAlarm(): void {
  const now = Date.now();
  if (now - lastBeepAtMs < BEEP_COOLDOWN_MS) return;
  lastBeepAtMs = now;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const t0 = ctx.currentTime;

    const scheduleTone = (startTime: number, duration: number, freq: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.exponentialRampToValueAtTime(0.28, startTime + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.01);
    };

    // Distinct dual-tone rally cockpit safety alarm
    scheduleTone(t0, 0.14, 920);
    scheduleTone(t0 + 0.18, 0.18, 680);
  } catch {
    // Ignore audio errors
  }
}

let lastLowBatteryAlertAtMs = 0;
const LOW_BATTERY_ALERT_COOLDOWN_MS = 60_000;

export function resetLowBatteryAlertCooldown(): void {
  lastLowBatteryAlertAtMs = 0;
}

export function playLowBatteryAlert(): void {
  const now = Date.now();
  if (now - lastLowBatteryAlertAtMs < LOW_BATTERY_ALERT_COOLDOWN_MS) return;
  lastLowBatteryAlertAtMs = now;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const t0 = ctx.currentTime;
    const scheduleGentleTone = (startTime: number, duration: number, freq: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.exponentialRampToValueAtTime(0.14, startTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.01);
    };

    // Discrete reminder chime to plug in 12V car charger
    scheduleGentleTone(t0, 0.12, 587.33);
    scheduleGentleTone(t0 + 0.15, 0.16, 440.0);
  } catch {
    // Ignore audio errors
  }
}
