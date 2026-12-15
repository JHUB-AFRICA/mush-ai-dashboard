import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzDescriptionsModule } from 'ng-zorro-antd/descriptions';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzRadioModule } from 'ng-zorro-antd/radio';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { METRIC_META, MetricKey } from '../../core/models/telemetry.model';
import { TelemetryStore } from '../../core/services/telemetry.store';
import { LineChartComponent } from '../../shared/line-chart.component';

const RANGES: { label: string; hours: number }[] = [
  { label: '1h', hours: 1 },
  { label: '6h', hours: 6 },
  { label: '12h', hours: 12 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
];

@Component({
  selector: 'app-graphs',
  standalone: true,
  imports: [
    FormsModule,
    NzButtonModule,
    NzCardModule,
    NzDescriptionsModule,
    NzGridModule,
    NzIconModule,
    NzRadioModule,
    NzSelectModule,
    LineChartComponent,
  ],
  template: `
    <div class="page-header row-head">
      <div>
        <h2>Historical Trends &amp; Export</h2>
        <p>Telemetry trajectory, target threshold bands, and manual CSV export (BRIDGE-AI compliance).</p>
      </div>
      <button nz-button nzType="default" (click)="exportCSV()" [disabled]="!store.history().length">
        <span nz-icon nzType="download"></span> Export CSV
      </button>
    </div>

    <nz-card [nzBordered]="true" class="controls-card">
      <div class="controls">
        <div class="control-group">
          <label class="control-label">Variable</label>
          <nz-select
            [ngModel]="activeVar()"
            (ngModelChange)="activeVar.set($event)"
            class="var-select"
            [nzDropdownMatchSelectWidth]="false"
            aria-label="Select variable"
          >
            @for (v of variables; track v.key) {
              <nz-option [nzValue]="v.key" [nzLabel]="v.label"></nz-option>
            }
          </nz-select>
        </div>
        <div class="control-group">
          <label class="control-label">Time range</label>
          <nz-radio-group
            [ngModel]="store.rangeHours()"
            (ngModelChange)="onRangeChange($event)"
            nzButtonStyle="solid"
            class="range-group"
            aria-label="Select time range"
          >
            @for (r of ranges; track r.hours) {
              <label nz-radio-button [nzValue]="r.hours">{{ r.label }}</label>
            }
          </nz-radio-group>
        </div>
      </div>
    </nz-card>

    <nz-card [nzBordered]="true">
      <nz-card-meta [nzTitle]="chartTitle()" [nzDescription]="chartSub()"></nz-card-meta>
      <div class="chart-head">
        <span class="muted">Target Growth Zone: <b>{{ targetMin() }} – {{ targetMax() }} {{ unit() }}</b></span>
        <span class="muted">Data points: <b>{{ store.history().length }}</b></span>
      </div>
      <app-line-chart
        [data]="store.history()"
        [metric]="activeVar()"
        [min]="targetMin()"
        [max]="targetMax()"
        [unit]="unit()"
        [color]="color()"
      />
    </nz-card>

    @if (stats(); as s) {
      <nz-card nzTitle="Range Summary" [nzBordered]="true" class="mt">
        <nz-descriptions nzBordered [nzColumn]="{ xs: 1, sm: 2, md: 4 }" nzSize="small">
          <nz-descriptions-item nzTitle="Minimum">{{ s.min }} {{ unit() }}</nz-descriptions-item>
          <nz-descriptions-item nzTitle="Maximum">{{ s.max }} {{ unit() }}</nz-descriptions-item>
          <nz-descriptions-item nzTitle="Average">{{ s.avg }} {{ unit() }}</nz-descriptions-item>
          <nz-descriptions-item nzTitle="Latest">{{ s.latest }} {{ unit() }}</nz-descriptions-item>
        </nz-descriptions>
      </nz-card>
    }
  `,
  styles: [
    `
      .muted { color:#6b728a; font-size:13px; }
      .mt { margin-top:16px; }
      .row-head { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; flex-wrap:wrap; }
      .controls-card { margin-bottom:16px; }
      .controls { display:flex; gap:20px; flex-wrap:wrap; align-items:flex-end; }
      .control-group { display:flex; flex-direction:column; gap:6px; }
      .control-label { font-size:11px; font-weight:600; color:#6b728a; text-transform:uppercase; letter-spacing:.05em; }
      .var-select { min-width: 240px; }
      .chart-head { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; margin: 8px 0 12px; }
      @media (max-width:767px){
        .var-select{ display:block; min-width:0; width:100%; }
        .control-group{ width:100%; }
        .range-group{ display:flex; width:100%; }
        .range-group ::ng-deep .ant-radio-button-wrapper { flex:1; text-align:center; }
        .row-head button{ width:100%; }
        .chart-head{ flex-direction:column; gap:2px; }
      }
    `,
  ],
})
export class GraphsComponent {
  protected readonly store = inject(TelemetryStore);
  protected readonly ranges = RANGES;
  protected readonly variables = (Object.keys(METRIC_META) as MetricKey[]).map((key) => ({
    key,
    label: `${METRIC_META[key].label} (${METRIC_META[key].unit})`,
  }));

  readonly activeVar = signal<MetricKey>('temperature');

  readonly meta = computed(() => METRIC_META[this.activeVar()]);
  readonly unit = computed(() => this.meta().unit);
  readonly color = computed(() => this.meta().color);
  readonly chartTitle = computed(() => `${this.meta().label} Trajectory`);
  readonly chartSub = computed(() => 'Shaded band = your target growth zone from Settings');
  readonly targetMin = computed(() => this.store.thresholds()[this.activeVar()].min);
  readonly targetMax = computed(() => this.store.thresholds()[this.activeVar()].max);

  readonly stats = computed(() => {
    const rows = this.store.history();
    if (!rows.length) return null;
    const key = this.activeVar();
    const vals = rows.map((r) => Number(r[key])).filter(Number.isFinite);
    if (!vals.length) return null;
    const round = (n: number) => Math.round(n * 10) / 10;
    return {
      min: round(Math.min(...vals)),
      max: round(Math.max(...vals)),
      avg: round(vals.reduce((a, b) => a + b, 0) / vals.length),
      latest: round(vals[vals.length - 1]),
    };
  });

  onRangeChange(hours: number): void {
    this.store.setRange(hours);
  }

  exportCSV(): void {
    const history = this.store.history();
    if (!history.length) return;
    const headers = ['Timestamp', 'Device ID', 'Temperature (°C)', 'Humidity (%)', 'CO2 (ppm)', 'Moisture (%)', 'Light (lux)'];
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = history.map((r) =>
      [r.timestamp, r.deviceId || 'pie-node-01', r.temperature, r.humidity, r.co2, r.moisture, r.light].map(esc).join(','),
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `mush_ai_telemetry_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}
