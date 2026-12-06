/**
 * Small Web Audio siren for the SOS modal.  No audio asset is shipped; an
 * oscillator is modulated by an interval and stopped when the SOS is
 * acknowledged.
 */

let context: AudioContext | null = null;
let oscillator: OscillatorNode | null = null;
let gainNode: GainNode | null = null;
let timer: number | null = null;
let high = false;

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;

  if (!context) {
    const Ctor =
      window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
    if (!Ctor) return null;
    try {
      context = new Ctor();
    } catch {
      return null;
    }
  }

  if (context.state === "suspended") {
    void context.resume().catch(() => undefined);
  }
  return context;
}

/** Call from a user gesture so later alarms are not blocked by autoplay. */
export function unlockAudio(): void {
  ensureContext();
}

function beep(): void {
  const ctx = ensureContext();
  if (!ctx) return;

  if (!oscillator) {
    oscillator = ctx.createOscillator();
    gainNode = ctx.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = 720;
    gainNode.gain.value = 0.0001;
    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    oscillator.start();
  }

  if (!gainNode || !oscillator) return;

  high = !high;
  const now = ctx.currentTime;
  oscillator.frequency.cancelScheduledValues(now);
  oscillator.frequency.setValueAtTime(high ? 880 : 660, now);
  gainNode.gain.cancelScheduledValues(now);
  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.exponentialRampToValueAtTime(0.09, now + 0.04);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
}

function stopTone(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  if (oscillator) {
    try {
      oscillator.stop();
    } catch {
      // already stopped
    }
    oscillator.disconnect();
    oscillator = null;
  }
  if (gainNode) {
    gainNode.disconnect();
    gainNode = null;
  }
}

export function startAlarm(): void {
  if (!ensureContext()) return;
  stopTone();
  beep();
  timer = window.setInterval(beep, 500);
}

export function stopAlarm(): void {
  stopTone();
}
