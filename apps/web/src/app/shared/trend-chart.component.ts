import { Component, computed, input } from '@angular/core';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzEmptyModule } from 'ng-zorro-antd/empty';
import { Telemetry } from '../core/models/telemetry.model';

interface Pt {
  x: number;
  yTemp: number;
  yHum: number;
}

@Component({
  selector: 'app-trend-chart',
  standalone: true,
  imports: [NzCardModule, NzEmptyModule],
  template: `
    <nz-card [nzTitle]="title()" [nzBordered]="true">
      <p class="sub">Real temperature and humidity trajectory logged in the database</p>
      @if (points().length > 1) {
        <div class="chart-wrap">
          <svg viewBox="0 0 800 260" preserveAspectRatio="none" class="chart" role="img" aria-label="Temperature and humidity trend chart">
            @for (g of gridLines(); track g.y) {
              <line [attr.x1]="padL" [attr.x2]="800 - padR" [attr.y1]="g.y" [attr.y2]="g.y" class="grid" />
              <text [attr.x]="padL - 8" [attr.y]="g.y + 4" class="tick" text-anchor="end">{{ g.label }}</text>
            }
            <path [attr.d]="tempArea()" class="area-temp" />
            <path [attr.d]="tempLine()" class="line-temp" />
            <path [attr.d]="humLine()" class="line-hum" />
          </svg>
          <ul class="legend">
            <li><span class="sw temp"></span>Temp (°C)</li>
            <li><span class="sw hum"></span>Humidity (%)</li>
            <li class="right">{{ points().length }} points</li>
          </ul>
        </div>
      } @else if (loading()) {
        <nz-empty nzNotFoundContent="Loading telemetry…"></nz-empty>
      } @else {
        <nz-empty nzNotFoundContent="Waiting for telemetry data…"></nz-empty>
      }
    </nz-card>
  `,
  styles: [
    `
      .sub {
        margin: -6px 0 12px;
        color: #6b728a;
        font-size: 13px;
      }
      .chart-wrap {
        width: 100%;
      }
      .chart {
        width: 100%;
        height: 260px;
        display: block;
      }
      .grid {
        stroke: #e6e8f2;
        stroke-width: 1;
        stroke-dasharray: 3 4;
        vector-effect: non-scaling-stroke;
      }
      .tick {
        font-size: 11px;
        fill: #6b728a;
      }
      .line-temp {
        fill: none;
        stroke: #e6292a;
        stroke-width: 2.5;
        vector-effect: non-scaling-stroke;
        stroke-linejoin: round;
        stroke-linecap: round;
      }
      .line-hum {
        fill: none;
        stroke: #2a4695;
        stroke-width: 2.5;
        vector-effect: non-scaling-stroke;
        stroke-linejoin: round;
        stroke-linecap: round;
      }
      .area-temp {
        fill: rgba(230, 41, 42, 0.08);
        stroke: none;
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 16px;
        list-style: none;
        margin: 8px 0 0;
        padding: 0;
        font-size: 12px;
        color: #6b728a;
      }
      .legend li {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .legend .right {
        margin-left: auto;
      }
      .sw {
        width: 18px;
        height: 3px;
        border-radius: 2px;
        display: inline-block;
      }
      .sw.temp {
        background: #e6292a;
      }
      .sw.hum {
        background: #2a4695;
      }
      @media (max-width: 767px) {
        .chart-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; padding: 0 2px; }
        .chart { min-width: 540px; height: 230px; }
        .legend .right { margin-left: 0; }
      }
    `,
  ],
})
export class TrendChartComponent {
  readonly data = input<Telemetry[]>([]);
  readonly loading = input(false);
  readonly title = input('24h Environment Trend');

  readonly padL = 44;
  readonly padR = 12;
  readonly padT = 12;
  readonly padB = 16;

  private readonly scales = computed(() => {
    const rows = this.data();
    const temps = rows.map((r) => Number(r.temperature)).filter(Number.isFinite);
    const hums = rows.map((r) => Number(r.humidity)).filter(Number.isFinite);
    const tMin = temps.length ? Math.min(...temps) - 2 : 18;
    const tMax = temps.length ? Math.max(...temps) + 2 : 28;
    const hMin = hums.length ? Math.min(...hums, 60) - 2 : 60;
    const hMax = hums.length ? Math.max(...hums, 100) + 2 : 102;
    return { tMin, tMax, hMin, hMax };
  });

  readonly points = computed<Pt[]>(() => {
    const rows = this.data();
    if (rows.length < 2) return [];
    const { tMin, tMax, hMin, hMax } = this.scales();
    const W = 800 - this.padL - this.padR;
    const H = 260 - this.padT - this.padB;
    const sx = (i: number) => this.padL + (i / (rows.length - 1)) * W;
    const syT = (v: number) => this.padT + (1 - (v - tMin) / Math.max(0.001, tMax - tMin)) * H;
    const syH = (v: number) => this.padT + (1 - (v - hMin) / Math.max(0.001, hMax - hMin)) * H;
    return rows.map((r, i) => ({
      x: sx(i),
      yTemp: syT(Number(r.temperature)),
      yHum: syH(Number(r.humidity)),
    }));
  });

  readonly gridLines = computed(() => {
    const { tMin, tMax } = this.scales();
    const H = 260 - this.padT - this.padB;
    return [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      y: this.padT + f * H,
      label: Math.round(tMax - f * (tMax - tMin)),
    }));
  });

  readonly tempLine = computed(() => {
    const p = this.points();
    return p.length ? `M${p.map((pt) => `${pt.x.toFixed(1)},${pt.yTemp.toFixed(1)}`).join(' L')}` : '';
  });

  readonly humLine = computed(() => {
    const p = this.points();
    return p.length ? `M${p.map((pt) => `${pt.x.toFixed(1)},${pt.yHum.toFixed(1)}`).join(' L')}` : '';
  });

  readonly tempArea = computed(() => {
    const p = this.points();
    if (!p.length) return '';
    const base = 260 - this.padB;
    return `${this.tempLine()} L${p[p.length - 1].x.toFixed(1)},${base} L${p[0].x.toFixed(1)},${base} Z`;
  });
}
