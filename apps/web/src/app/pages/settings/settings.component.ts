import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzDescriptionsModule } from 'ng-zorro-antd/descriptions';
import { NzFormModule } from 'ng-zorro-antd/form';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputNumberModule } from 'ng-zorro-antd/input-number';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzTableModule } from 'ng-zorro-antd/table';
import { NzTagModule } from 'ng-zorro-antd/tag';
import {
  METRIC_META,
  MetricKey,
  Thresholds,
} from '../../core/models/telemetry.model';
import { ThresholdsService } from '../../core/services/thresholds.service';
import { TelemetryStore } from '../../core/services/telemetry.store';

const SENSOR_CATALOG = [
  { nodeId: 'TMP-01', type: 'Temperature', model: 'DHT22 / SHT31', location: 'Room 1 · Rack A', calDate: '2026-06-02', interval: '5s', conn: 'USB Serial' },
  { nodeId: 'HUM-01', type: 'Humidity', model: 'DHT22 / Capacitive', location: 'Room 1 · Rack A', calDate: '2026-06-02', interval: '5s', conn: 'USB Serial' },
  { nodeId: 'CO2-01', type: 'CO₂ Gas (NDIR)', model: 'MH-Z19B / MQ-135', location: 'Room 1 · Rack A', calDate: '2026-05-28', interval: '5s', conn: 'USB Serial' },
  { nodeId: 'LUX-01', type: 'Ambient Photoperiod', model: 'BH1750 / LDR', location: 'Room 1 · Rack A', calDate: '2026-06-02', interval: '5s', conn: 'USB Serial' },
  { nodeId: 'MOI-01', type: 'Substrate Moisture', model: 'Capacitive FDR Probe', location: 'Room 1 · Rack A, Bag 4', calDate: '2026-05-28', interval: '5s', conn: 'Analog FDR' },
];

const KEYS = Object.keys(METRIC_META) as MetricKey[];

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    NzButtonModule,
    NzCardModule,
    NzDescriptionsModule,
    NzFormModule,
    NzGridModule,
    NzIconModule,
    NzInputNumberModule,
    NzTableModule,
    NzTagModule,
  ],
  template: `
    <div class="page-header">
      <h2>Farm Settings &amp; Hardware</h2>
      <p>Configure environment alert bounds and review connected chamber probe metadata.</p>
    </div>

    <div nz-row [nzGutter]="[16, 16]">
      <div nz-col [nzXs]="24" [nzLg]="12">
        <nz-card nzTitle="Chamber Alert Thresholds" [nzBordered]="true">
          <p class="card-sub">Readings beyond these bounds trigger warnings across the dashboard. Saved on this device.</p>
          <form nz-form nzLayout="vertical" [formGroup]="form" (ngSubmit)="save()">
            @for (key of keys; track key) {
              <div class="threshold-row">
                <span class="threshold-label">
                  <span nz-icon [nzType]="meta[key].icon" class="metric-icon" [style.color]="meta[key].color"></span>
                  {{ meta[key].label }} <span class="muted">({{ meta[key].unit }})</span>
                </span>
                <span class="bounds">
                  <nz-input-number class="bound-input" [formControlName]="key + 'Min'" [nzStep]="meta[key].step" [nzPrecision]="key === 'co2' || key === 'light' ? 0 : 1" [attr.aria-label]="meta[key].label + ' minimum'"></nz-input-number>
                  <span class="muted">to</span>
                  <nz-input-number class="bound-input" [formControlName]="key + 'Max'" [nzStep]="meta[key].step" [nzPrecision]="key === 'co2' || key === 'light' ? 0 : 1" [attr.aria-label]="meta[key].label + ' maximum'"></nz-input-number>
                </span>
              </div>
            }
            <div class="actions">
              <button nz-button nzType="primary" type="submit">
                <span nz-icon nzType="save"></span> Save Thresholds
              </button>
              <button nz-button type="button" (click)="reset()">
                <span nz-icon nzType="undo"></span> Reset defaults
              </button>
            </div>
          </form>
        </nz-card>
      </div>

      <div nz-col [nzXs]="24" [nzLg]="12">
        <nz-card nzTitle="Ecosystem Topology" [nzBordered]="true">
          <p class="card-sub">Infrastructure links across hardware &amp; cloud</p>
          <nz-descriptions nzBordered [nzColumn]="1" nzSize="small" class="desc-single">
            <nz-descriptions-item nzTitle="Microcontroller">Arduino (C++ on PlatformIO)</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Edge Processor">Raspberry Pi (Python edge daemon)</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Telemetry Buffer">Moving Average Noise Filter (Window: 5)</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Cloud Runtime">Prisma Compute (Bun) + Angular SPA</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Database">PostgreSQL (Prisma managed)</nz-descriptions-item>
            <nz-descriptions-item nzTitle="API">/api/status · /api/telemetry · /api/batches</nz-descriptions-item>
          </nz-descriptions>
        </nz-card>
      </div>
    </div>

    <nz-card nzTitle="Sensor Hardware Registry" [nzBordered]="true" class="mt">
      <p class="card-sub">Active chamber sensor directory matching the physical probes installed in Room 1 · Rack A</p>
      <div class="table-responsive">
        <nz-table #tbl [nzData]="sensors" nzSize="middle" [nzShowPagination]="false" [nzScroll]="{ x: '900px' }">
          <thead>
            <tr>
              <th nzWidth="100px">Node ID</th><th>Sensor Type</th><th>Hardware Model</th>
              <th>Physical Location</th><th>Calibrated</th><th>Sampling</th><th>Bus / Link</th>
            </tr>
          </thead>
          <tbody>
            @for (s of tbl.data; track s.nodeId) {
              <tr>
                <td><b>{{ s.nodeId }}</b></td><td>{{ s.type }}</td><td>{{ s.model }}</td>
                <td>{{ s.location }}</td><td>{{ s.calDate }}</td><td>{{ s.interval }}</td>
                <td><nz-tag nzColor="success">{{ s.conn }}</nz-tag></td>
              </tr>
            }
          </tbody>
        </nz-table>
      </div>
    </nz-card>
  `,
  styles: [
    `
      .muted { color:#6b728a; font-size:12px; }
      .card-sub { color:#6b728a; font-size:13px; margin:0 0 14px; }
      .mt { margin-top:16px; }
      .threshold-row { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 0; border-bottom:1px solid #f0f1f7; flex-wrap:wrap; }
      .threshold-label { font-size:13px; font-weight:600; color:#262571; display:inline-flex; align-items:center; gap:7px; }
      .bounds { display:inline-flex; align-items:center; gap:8px; }
      .bound-input { width: 104px; }
      .actions { display:flex; gap:10px; margin-top:16px; flex-wrap:wrap; }
      .table-responsive { width:100%; overflow-x:auto; -webkit-overflow-scrolling:touch; }
      ::ng-deep .desc-single .ant-descriptions-view { overflow-x: auto; }
      ::ng-deep .desc-single table { width: 100%; }
      @media (max-width:767px){
        .threshold-row{ align-items:flex-start; flex-direction:column; }
        .bounds{ width:100%; }
        .bound-input{ width:auto; flex:1; min-width:0; }
        .actions button{ flex:1 1 160px; }
      }
    `,
  ],
})
export class SettingsComponent {
  private readonly fb = inject(FormBuilder);
  private readonly thresholdsService = inject(ThresholdsService);
  private readonly store = inject(TelemetryStore);
  private readonly message = inject(NzMessageService);

  protected readonly keys = KEYS;
  protected readonly meta = METRIC_META;
  protected readonly sensors = SENSOR_CATALOG;
  protected readonly saved = signal(false);

  readonly form = this.fb.group({
    temperatureMin: this.fb.nonNullable.control(20),
    temperatureMax: this.fb.nonNullable.control(24),
    humidityMin: this.fb.nonNullable.control(85),
    humidityMax: this.fb.nonNullable.control(95),
    co2Min: this.fb.nonNullable.control(0),
    co2Max: this.fb.nonNullable.control(800),
    lightMin: this.fb.nonNullable.control(200),
    lightMax: this.fb.nonNullable.control(500),
    moistureMin: this.fb.nonNullable.control(55),
    moistureMax: this.fb.nonNullable.control(70),
  });

  constructor() {
    this.syncForm(this.store.thresholds());
  }

  private syncForm(t: Thresholds): void {
    this.form.patchValue({
      temperatureMin: t.temperature.min,
      temperatureMax: t.temperature.max,
      humidityMin: t.humidity.min,
      humidityMax: t.humidity.max,
      co2Min: t.co2.min,
      co2Max: t.co2.max,
      lightMin: t.light.min,
      lightMax: t.light.max,
      moistureMin: t.moisture.min,
      moistureMax: t.moisture.max,
    }, { emitEvent: false });
  }

  save(): void {
    const v = this.form.getRawValue();
    const next: Thresholds = {
      temperature: { min: Number(v.temperatureMin), max: Number(v.temperatureMax), unit: '°C' },
      humidity: { min: Number(v.humidityMin), max: Number(v.humidityMax), unit: '%' },
      co2: { min: Number(v.co2Min), max: Number(v.co2Max), unit: 'ppm' },
      light: { min: Number(v.lightMin), max: Number(v.lightMax), unit: 'lux' },
      moisture: { min: Number(v.moistureMin), max: Number(v.moistureMax), unit: '%' },
    };
    this.thresholdsService.save(next);
    this.saved.set(true);
    this.message.success('Thresholds updated — dashboard alerts will use the new bounds');
    setTimeout(() => this.saved.set(false), 3000);
  }

  reset(): void {
    this.thresholdsService.reset();
    this.message.success('Thresholds reset to defaults');
  }
}
