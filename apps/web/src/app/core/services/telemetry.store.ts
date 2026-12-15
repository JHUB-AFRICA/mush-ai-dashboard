import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, catchError, forkJoin, interval, of, startWith, switchMap } from 'rxjs';
import { ApiService } from './api.service';
import { ThresholdsService } from './thresholds.service';
import {
  AlertItem,
  Batch,
  Capture,
  Health,
  Telemetry,
} from '../models/telemetry.model';

const FALLBACK_BATCH: Batch = {
  id: 'default',
  code: 'B2026-01',
  strain: 'Oyster PoHu',
  substrateComposition: '70% wheat straw, 30% sawdust',
  substrateDryWeightKg: 12,
  substrateMoisturePct: 62,
  inoculationDate: new Date().toISOString(),
  currentStage: 'Pinning',
  yields: [],
};

@Injectable({ providedIn: 'root' })
export class TelemetryStore {
  private readonly api = inject(ApiService);
  private readonly thresholdsService = inject(ThresholdsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly telemetry = signal<Telemetry | null>(null);
  readonly health = signal<Health | null>(null);
  readonly history = signal<Telemetry[]>([]);
  readonly batches = signal<Batch[]>([]);
  readonly captures = signal<Capture[]>([]);
  readonly rangeHours = signal<number>(24);

  readonly loading = signal<boolean>(true);
  readonly capturesLoading = signal<boolean>(false);
  readonly capturesError = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly lastUpdated = signal<Date | null>(null);
  readonly capturesUpdated = signal<Date | null>(null);

  readonly thresholds = this.thresholdsService.thresholds;

  readonly activeBatch = computed<Batch>(
    () => this.batches()[0] ?? FALLBACK_BATCH,
  );
  readonly isLive = computed(() => Boolean(this.health()?.isLive));
  readonly hasData = computed(() => this.telemetry() !== null || this.history().length > 0);

  readonly alerts = computed<AlertItem[]>(() => {
    const t = this.telemetry();
    const th = this.thresholds();
    if (!t) return [];
    const out: AlertItem[] = [];

    if (t.co2 > th.co2.max) {
      out.push({
        level: 'warn',
        text: `CO₂ elevated (${t.co2} ppm) — threshold is ${th.co2.max} ppm`,
        time: 'Active now',
      });
    } else {
      out.push({
        level: 'ok',
        text: `CO₂ levels nominal (${t.co2} ppm) for chamber`,
        time: 'Stable',
      });
    }

    if (t.temperature < th.temperature.min || t.temperature > th.temperature.max) {
      out.push({
        level: 'warn',
        text: `Temperature (${t.temperature}°C) outside target ${th.temperature.min}–${th.temperature.max}°C`,
        time: 'Active now',
      });
    } else {
      out.push({
        level: 'ok',
        text: `Temperature stable (${t.temperature}°C)`,
        time: 'Optimal',
      });
    }

    if (t.humidity < th.humidity.min || t.humidity > th.humidity.max) {
      out.push({
        level: 'warn',
        text: `Humidity (${t.humidity}%) outside target ${th.humidity.min}–${th.humidity.max}%`,
        time: 'Active now',
      });
    } else {
      out.push({
        level: 'ok',
        text: `Humidity stable (${t.humidity}%)`,
        time: 'Optimal',
      });
    }
    return out;
  });

  constructor() {
    // Poll live telemetry every 5s (matches edge-node push cadence in the old UI)
    interval(5000)
      .pipe(
        startWith(0),
        switchMap(() => this.refreshLive(true)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    this.refreshBatches();
  }

  private refreshLive(silent = false): Observable<unknown> {
    if (!silent) this.loading.set(true);
    const hours = this.rangeHours();
    return forkJoin({
      status: this.api.getStatus().pipe(catchError(() => of(null))),
      history: this.api.getHistory(hours).pipe(catchError(() => of(null))),
    }).pipe(
      // forkJoin emits once; apply side-effects in subscribe-like tap via a custom observer
      // (kept simple: callers subscribe, we tap here)
      // eslint-disable-next-line rxjs/no-nested-subscribe
      // Use a map-style side effect through switchMap to void
      switchMap((res) => {
        if (res.status?.success && res.status.telemetry) {
          this.telemetry.set(res.status.telemetry);
          this.health.set(res.status.health);
          this.error.set(null);
        } else if (res.status) {
          this.health.set(res.status.health);
        }
        if (res.history?.success && Array.isArray(res.history.history)) {
          this.history.set(res.history.history);
        }
        if (!res.status && !res.history) {
          this.error.set('Could not reach the farm API. Showing the last known readings.');
        }
        this.lastUpdated.set(new Date());
        this.loading.set(false);
        return of(res);
      }),
      catchError(() => {
        this.error.set('Could not reach the farm API. Showing the last known readings.');
        this.loading.set(false);
        return of(null);
      }),
    );
  }

  refresh(): void {
    this.refreshLive(false).pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
    this.refreshBatches();
  }

  setRange(hours: number): void {
    this.rangeHours.set(hours);
    this.refreshLive(false).pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  refreshBatches(): void {
    this.api
      .getBatches()
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        if (res?.success && Array.isArray(res.batches)) {
          this.batches.set(res.batches);
        }
      });
  }

  refreshCaptures(): void {
    this.capturesLoading.set(true);
    this.api
      .getCaptures()
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        this.capturesLoading.set(false);
        if (!res) {
          this.capturesError.set('Camera service is not configured yet (S3).');
          return;
        }
        if (!res.success) {
          this.capturesError.set(res.error ?? 'Could not load photos.');
          return;
        }
        this.captures.set(res.captures ?? []);
        this.capturesError.set(null);
        this.capturesUpdated.set(new Date());
      });
  }
}
