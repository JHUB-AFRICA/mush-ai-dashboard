import { Injectable, signal } from '@angular/core';
import { DEFAULT_THRESHOLDS, Thresholds } from '../models/telemetry.model';

const STORAGE_KEY = 'mush_ai_thresholds';

@Injectable({ providedIn: 'root' })
export class ThresholdsService {
  readonly thresholds = signal<Thresholds>(this.load());

  private load(): Thresholds {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_THRESHOLDS);
      const parsed = JSON.parse(raw) as Partial<Thresholds>;
      return {
        temperature: { ...DEFAULT_THRESHOLDS.temperature, ...parsed.temperature },
        humidity: { ...DEFAULT_THRESHOLDS.humidity, ...parsed.humidity },
        co2: { ...DEFAULT_THRESHOLDS.co2, ...parsed.co2 },
        light: { ...DEFAULT_THRESHOLDS.light, ...parsed.light },
        moisture: { ...DEFAULT_THRESHOLDS.moisture, ...parsed.moisture },
      };
    } catch {
      return structuredClone(DEFAULT_THRESHOLDS);
    }
  }

  save(next: Thresholds): void {
    this.thresholds.set(structuredClone(next));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable (private mode) — in-memory value still applies
    }
  }

  reset(): void {
    this.save(structuredClone(DEFAULT_THRESHOLDS));
  }
}
