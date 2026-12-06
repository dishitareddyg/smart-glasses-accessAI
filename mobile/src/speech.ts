import * as Speech from 'expo-speech';

import type { Language, MobileConfig } from './types';
import { LANGUAGES } from './types';

type Priority = 0 | 1 | 2 | 3;

const PRIORITY: Record<'description' | 'sign' | 'hazard' | 'sos', Priority> = {
  description: 0,
  sign: 1,
  hazard: 2,
  sos: 3,
};

const LOCALE: Record<Language, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  kn: 'kn-IN',
};

// expo-speech's Android module passes `language` to Locale.Builder.setLanguage,
// which only accepts a bare ISO 639 code (a tag like "hi-IN" throws).  The
// exact region is selected through `voice` below.
const SPEECH_LANGUAGE: Record<Language, string> = {
  en: 'en',
  hi: 'hi',
  kn: 'kn',
};

type Segment = {
  text: string;
  lang: Language;
};

type Job = {
  id: number;
  priority: Priority;
  segments: Segment[];
  volume: number;
};

type VoiceLookup = {
  exact: Record<string, Speech.Voice | undefined>;
  fallback: Record<string, Speech.Voice | undefined>;
};

function normaliseLanguage(value: string): string {
  return value.trim().replace(/_/g, '-').toLowerCase();
}

function languageFromValue(value: string): Language | null {
  const primary = normaliseLanguage(value).split('-')[0];
  return (LANGUAGES as readonly string[]).includes(primary) ? (primary as Language) : null;
}

export class SpeechManager {
  private config: MobileConfig;
  private voices: Speech.Voice[] = [];
  private lookup: VoiceLookup = { exact: {}, fallback: {} };
  private current: Job | null = null;
  private pending: Job | null = null;
  private token = 0;
  private nextId = 1;
  private missing = new Set<Language>();
  private onMissingVoices: ((missing: Language[]) => void) | null = null;

  constructor(config: MobileConfig) {
    this.config = config;
  }

  setMissingVoicesListener(listener: (missing: Language[]) => void): void {
    this.onMissingVoices = listener;
  }

  async init(): Promise<void> {
    await this.refreshVoices();
    if (this.voices.length === 0) {
      // Some Android engines answer before their voice list is ready.
      await new Promise((resolve) => setTimeout(resolve, 800));
      await this.refreshVoices();
    }
  }

  async refreshVoices(): Promise<void> {
    try {
      this.voices = await Speech.getAvailableVoicesAsync();
    } catch {
      this.voices = [];
    }
    this.lookup = { exact: {}, fallback: {} };
    for (const lang of LANGUAGES) {
      const target = LOCALE[lang];
      const exact = this.voices.find((voice) => normaliseLanguage(voice.language) === target.toLowerCase());
      const fallback = this.voices.find(
        (voice) => languageFromValue(voice.language) === lang,
      );
      this.lookup.exact[lang] = exact;
      this.lookup.fallback[lang] = fallback;
      if (!exact && !fallback) {
        this.missing.add(lang);
      } else {
        this.missing.delete(lang);
      }
    }
    this.onMissingVoices?.(Array.from(this.missing));
  }

  getMissingVoices(): Language[] {
    return Array.from(this.missing);
  }

  hasExactVoice(lang: Language): boolean {
    return Boolean(this.lookup.exact[lang]);
  }

  speakDescription(text: string, lang: Language): void {
    this.enqueue('description', [{ text, lang }], PRIORITY.description);
  }

  speakHazard(text: string, lang: Language): void {
    this.enqueue('hazard', [{ text, lang }], PRIORITY.hazard);
  }

  speakSign(prefix: string, text: string, prefixLang: Language, textLang: Language): void {
    const segments: Segment[] = [];
    if (prefix.trim()) {
      segments.push({ text: prefix, lang: prefixLang });
    }
    if (text.trim()) {
      segments.push({ text, lang: textLang });
    }
    if (segments.length) {
      this.enqueue('sign', segments, PRIORITY.sign);
    }
  }

  speakSos(text: string, lang: Language): void {
    this.enqueue('sos', [{ text, lang }], PRIORITY.sos, this.config.sos_volume);
  }

  speakSession(text: string, lang: Language): void {
    // Session notices are informational, one step above a scene description.
    this.enqueue('sign', [{ text, lang }], PRIORITY.sign);
  }

  stopAll(): void {
    this.token += 1;
    this.current = null;
    this.pending = null;
    void Speech.stop();
  }

  private enqueue(
    _kind: 'description' | 'sign' | 'hazard' | 'sos',
    segments: Segment[],
    priority: Priority,
    volume = this.config.speech_volume,
  ): void {
    const clean = segments.filter((segment) => segment.text.trim().length > 0);
    if (clean.length === 0) {
      return;
    }
    for (const segment of clean) {
      if (
        !this.lookup.exact[segment.lang] &&
        !this.lookup.fallback[segment.lang] &&
        !this.missing.has(segment.lang)
      ) {
        this.missing.add(segment.lang);
        this.onMissingVoices?.(Array.from(this.missing));
      }
    }

    const job: Job = {
      id: this.nextId++,
      priority,
      segments: clean,
      volume,
    };

    if (!this.current) {
      this.start(job);
      return;
    }

    if (priority > this.current.priority) {
      this.interrupt(job);
      return;
    }

    if (priority === this.current.priority) {
      if (priority >= PRIORITY.hazard) {
        // Hazards (and SOS) are never discarded or queued: newest wins.
        this.interrupt(job);
      } else {
        this.pending = job;
      }
      return;
    }

    // Lower-priority speech is dropped while something more important is
    // speaking; fresh descriptions arrive every few seconds anyway.
    this.pending = null;
  }

  private interrupt(job: Job): void {
    this.token += 1;
    this.current = null;
    this.pending = null;
    void Speech.stop();
    this.start(job);
  }

  private start(job: Job): void {
    this.current = job;
    this.pending = null;
    this.speakSegment(job, 0);
  }

  private speakSegment(job: Job, index: number): void {
    if (this.current?.id !== job.id) {
      return;
    }
    if (index >= job.segments.length) {
      this.finish(job);
      return;
    }

    const segment = job.segments[index];
    const token = this.token;
    const options: Speech.SpeechOptions = {
      language: SPEECH_LANGUAGE[segment.lang],
      voice: this.lookup.exact[segment.lang]?.identifier ?? this.lookup.fallback[segment.lang]?.identifier,
      rate: this.config.speech_rate,
      pitch: this.config.speech_pitch,
      volume: job.volume,
      onDone: () => {
        if (token !== this.token || this.current?.id !== job.id) {
          return;
        }
        this.speakSegment(job, index + 1);
      },
      onError: () => {
        if (token !== this.token || this.current?.id !== job.id) {
          return;
        }
        this.speakSegment(job, index + 1);
      },
      onStopped: () => {
        if (token !== this.token || this.current?.id !== job.id) {
          return;
        }
        this.finish(job);
      },
    };

    try {
      Speech.speak(segment.text, options);
    } catch {
      this.speakSegment(job, index + 1);
    }
  }

  private finish(job: Job): void {
    if (this.current?.id !== job.id) {
      return;
    }
    this.current = null;
    const next = this.pending;
    this.pending = null;
    if (next) {
      this.start(next);
    }
  }
}
