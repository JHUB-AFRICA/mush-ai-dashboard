import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzListModule } from 'ng-zorro-antd/list';
import { NzSkeletonModule } from 'ng-zorro-antd/skeleton';
import { NzEmptyModule } from 'ng-zorro-antd/empty';
import { NzStepsModule } from 'ng-zorro-antd/steps';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { RouterLink } from '@angular/router';
import {
  METRIC_META,
  MetricKey,
  formatAge,
  metricStatus,
} from '../../core/models/telemetry.model';
import { TelemetryStore } from '../../core/services/telemetry.store';
import { TrendChartComponent } from '../../shared/trend-chart.component';

const STAGES = ['Inoculation', 'Incubation', 'Colonisation', 'Pinning', 'Fruiting', 'Harvest'];

@Component({
  selector: 'app-overview',
  standalone: true,
  imports: [
    NzAlertModule,
    NzButtonModule,
    NzCardModule,
    NzGridModule,
    NzIconModule,
    NzListModule,
    NzSkeletonModule,
    NzStepsModule,
    NzEmptyModule,
    NzTagModule,
    TrendChartComponent,
    RouterLink,
  ],
  template: `
    @if (store.error()) {
      <nz-alert
        nzType="warning"
        nzShowIcon
        nzMessage="Backend unreachable"
        [nzDescription]="store.error()!"
        [nzAction]="retryTpl"
        class="mb"
      ></nz-alert>
      <ng-template #retryTpl>
        <button nz-button nzSize="small" (click)="store.refresh()">Retry</button>
      </ng-template>
    }

    <!-- Hero -->
    <nz-card class="hero" [nzBordered]="false">
      <div class="hero-top">
        <div>
          <div class="eyebrow">JHUB Africa · Smart Mushroom Farm</div>
          <h1 class="greeting">Welcome back, Hodari</h1>
          <p class="hero-sub">
            {{ today() }}
            ·
            @if (store.isLive()) {
              1 edge node actively streaming live
            } @else if (store.telemetry()) {
              Edge node standby (offline) — last reading {{ formatAge(store.health()?.ageSeconds) }}
            } @else {
              Waiting for first edge node telemetry
            }
          </p>
        </div>
        <nz-tag [nzColor]="store.isLive() ? 'success' : 'default'" class="live-tag">
          <span nz-icon [nzType]="store.isLive() ? 'wifi' : 'disconnect'"></span>
          {{ store.isLive() ? 'LIVE' : 'OFFLINE' }}
        </nz-tag>
      </div>

      <div nz-row [nzGutter]="[12, 12]" class="chip-row">
        @for (chip of heroChips(); track chip.key) {
          <div nz-col [nzXs]="12" [nzSm]="12" [nzMd]="6" [nzLg]="6" [nzXl]="6">
            <div class="chip">
              <div class="chip-label">
                <span class="dot" [class]="'dot-' + chip.status"></span>
                {{ chip.label }}
              </div>
              <div class="chip-value mono">
                {{ chip.value ?? '—' }}<span class="unit">{{ chip.unit }}</span>
              </div>
              <div class="chip-range">{{ chip.range }}</div>
            </div>
          </div>
        }
      </div>
    </nz-card>

    <!-- Health strip -->
    <nz-card class="health-card" [nzBordered]="true">
      <div class="health-row">
        <span class="health-item"><span class="dot" [class]="store.isLive() ? 'dot-ok' : 'dot-offline'"></span>Sensors <b>{{ store.isLive() ? '5/5 active' : '0/5 offline' }}</b></span>
        <span class="health-item"><span class="dot" [class]="store.isLive() ? 'dot-ok' : 'dot-offline'"></span>RPi Edge (PIE) <b>{{ store.isLive() ? 'Connected' : 'Offline' }}</b></span>
        <span class="health-item"><span class="dot" [class]="store.isLive() ? 'dot-ok' : 'dot-offline'"></span>Arduino USB Serial <b>{{ store.isLive() ? 'Streaming' : 'Waiting' }}</b></span>
        <span class="health-item last">Last heartbeat <b>{{ formatAge(store.health()?.ageSeconds) }}</b></span>
      </div>
    </nz-card>

    <!-- Grow cycle -->
    <nz-card nzTitle="Grow cycle" [nzExtra]="stageExtraTpl" class="mb">
      <ng-template #stageExtraTpl>
        @if (store.activeBatch(); as batch) {
          <span class="muted">Stage: <b>{{ currentStageLabel() }}</b> · {{ batch.code }}</span>
        } @else {
          <span class="muted">No active batch</span>
        }
      </ng-template>
      @if (store.activeBatch()) {
        <div class="steps-scroll">
          <nz-steps [nzCurrent]="activeStageIndex()" nzSize="small" [nzDirection]="isMobile() ? 'vertical' : 'horizontal'">
            @for (s of stages; track s) {
              <nz-step [nzTitle]="s"></nz-step>
            }
          </nz-steps>
        </div>
      } @else {
        <nz-empty
          nzNotFoundContent="No active batch yet — create one to start tracking the grow cycle."
          [nzNotFoundFooter]="emptyBatchTpl"
        ></nz-empty>
        <ng-template #emptyBatchTpl>
          <a nz-button nzType="primary" routerLink="/batches">Go to Batches</a>
        </ng-template>
      }
    </nz-card>

    <div nz-row [nzGutter]="[16, 16]">
      <div nz-col [nzXs]="24" [nzLg]="16">
        @if (store.loading() && !store.hasData()) {
          <nz-card><nz-skeleton [nzActive]="true" [nzParagraph]="{ rows: 6 }"></nz-skeleton></nz-card>
        } @else {
          <app-trend-chart [data]="store.history()" [loading]="store.loading()" />
        }
      </div>
      <div nz-col [nzXs]="24" [nzLg]="8">
        <div nz-row [nzGutter]="[16, 16]">
          <div nz-col [nzXs]="24">
            <nz-card nzTitle="Live Chamber Alerts" [nzBordered]="true">
              <p class="card-sub">Calculated from incoming sensor readings &amp; your thresholds</p>
              @if (store.alerts().length) {
                <nz-list nzBordered="false">
                  @for (a of store.alerts(); track a.text) {
                    <nz-list-item>
                      <span class="dot" style="margin-top:5px" [class]="'dot-' + a.level"></span>
                      <span class="alert-text">{{ a.text }}</span>
                      <span class="alert-time">{{ a.time }}</span>
                    </nz-list-item>
                  }
                </nz-list>
              } @else {
                <p class="muted">Waiting for telemetry…</p>
              }
            </nz-card>
          </div>
        </div>
      </div>
    </div>

    <p class="footnote muted">
      Metrics update every 5 seconds. Thresholds are configurable in
      <a routerLink="/settings">Settings</a> and stored on this device.
    </p>
  `,
  styles: [
    `
      .mb { margin-bottom: 16px; }
      .muted { color: #6b728a; font-size: 13px; }
      .card-sub { color: #6b728a; font-size: 13px; margin: 0 0 10px; }
      .footnote { margin-top: 16px; }
      .footnote a { color: #262571; font-weight: 600; }

      .hero {
        margin-bottom: 16px;
        border-radius: 16px;
        overflow: hidden;
        background: linear-gradient(120deg, #1b1a52 0%, #262571 45%, #2a4695 100%);
        color: #fff;
      }
      ::ng-deep .hero .ant-card-body { padding: 24px 28px; }
      .hero-top { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
      .eyebrow { color: #9dbb80; color: #7ee2a0; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 6px; }
      .greeting { color: #fff; font-size: clamp(26px, 4vw, 36px); font-weight: 700; line-height: 1.15; margin: 0 0 6px; }
      .hero-sub { color: rgba(255,255,255,.82); font-size: 14px; margin: 0; }
      .live-tag { font-weight: 700; letter-spacing: .04em; }
      .chip-row { margin-top: 22px; }
      .chip {
        background: rgba(255,255,255,.12);
        border: 1px solid rgba(255,255,255,.22);
        border-radius: 14px;
        padding: 12px 16px;
        min-height: 92px;
        backdrop-filter: blur(8px);
        height: 100%;
      }
      .chip-label { color: rgba(255,255,255,.72); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; display:flex; align-items:center; gap:6px; }
      .chip-value { font-size: clamp(20px, 2.6vw, 26px); font-weight: 600; color: #fff; margin-top: 4px; }
      .chip-value .unit { font-size: 13px; opacity: .75; margin-left: 3px; }
      .chip-range { color: rgba(255,255,255,.6); font-size: 11px; margin-top: 3px; }

      .dot { display:inline-block; width:8px; height:8px; border-radius:50%; flex: none; }
      .dot-ok { background:#3ea945; }
      .dot-warn { background:#e6a23c; }
      .dot-offline { background:#c7bfa9; }

      .health-card { margin-bottom: 16px; }
      .health-row { display:flex; gap: 12px 28px; flex-wrap: wrap; align-items:center; font-size:13px; }
      .health-item { display:inline-flex; align-items:center; gap:7px; }
      .health-item.last { margin-left:auto; }
      .health-item b { color:#262571; }

      .steps-scroll { padding-bottom: 4px; }
      @media (min-width: 768px) {
        .steps-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .steps-scroll ::ng-deep .ant-steps { min-width: 680px; }
      }
      ::ng-deep .ant-list-item { flex-wrap: wrap; row-gap: 6px; }

      .delta { color:#3ea945; font-size:12px; margin-top:6px; font-weight:600; }
      .alert-text { flex:1 1 200px; min-width: 0; font-size:13px; }
      .alert-time { color:#6b728a; font-size:11px; white-space:nowrap; margin-left:auto; }

      @media (max-width: 767px) {
        ::ng-deep .hero .ant-card-body { padding: 18px 16px; }
        .health-item.last { margin-left: 0; }
        .health-row { gap: 8px 18px; }
        .hero-top { gap: 10px; }
      }
      @media (max-width: 400px) {
        .chip { padding: 10px 12px; min-height: 84px; }
        .chip-label { font-size: 10px; }
      }
    `,
  ],
})
export class OverviewComponent {
  private readonly destroyRef = inject(DestroyRef);
  protected readonly store = inject(TelemetryStore);
  protected readonly isMobile = signal(false);

  constructor() {
    inject(BreakpointObserver)
      .observe('(max-width: 1023.98px)')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((s) => this.isMobile.set(s.matches));
  }
  protected readonly stages = STAGES;
  protected readonly formatAge = formatAge;

  readonly today = computed(() =>
    new Date().toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  );

  readonly activeStageIndex = computed(() => {
    const stage = this.store.activeBatch()?.currentStage;
    if (!stage) return -1;
    const i = STAGES.findIndex((s) => s.toLowerCase() === stage.toLowerCase());
    return i >= 0 ? i : 3;
  });

  readonly currentStageLabel = computed(() => {
    const i = this.activeStageIndex();
    return i >= 0 ? STAGES[i] : 'No active batch';
  });

  readonly heroChips = computed(() => {
    const t = this.store.telemetry();
    const th = this.store.thresholds();
    const keys: MetricKey[] = ['temperature', 'humidity', 'co2', 'light'];
    return keys.map((key) => {
      const meta = METRIC_META[key];
      const val = t ? Number(t[key]) : null;
      return {
        key,
        label: meta.label === 'CO₂' ? 'Avg. CO₂' : `Avg. ${meta.label}`,
        value: val !== null && Number.isFinite(val) ? val : null,
        unit: meta.unit,
        range:
          key === 'co2'
            ? `<${th.co2.max}ppm`
            : `${th[key].min}–${th[key].max}${meta.unit}`,
        status: metricStatus(val, key, th),
      };
    });
  });
}
