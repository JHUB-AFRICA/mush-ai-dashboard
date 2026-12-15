import { Component, computed, input } from '@angular/core';
import { NzEmptyModule } from 'ng-zorro-antd/empty';
import { MetricKey, Telemetry } from '../core/models/telemetry.model';

@Component({
  selector: 'app-line-chart',
  standalone: true,
  imports: [NzEmptyModule],
  template: `
    @if (points().length > 1) {
      <div class="chart-wrap">
        <svg viewBox="0 0 900 360" preserveAspectRatio="none" class="chart" role="img" aria-label="Metric trend chart">
          <!-- target band -->
          <rect
            [attr.x]="padL"
            [attr.width]="900 - padL - padR"
            [attr.y]="bandTop()"
            [attr.height]="bandHeight()"
            class="band"
          />
          @for (g of gridLines(); track g.y) {
            <line [attr.x1]="padL" [attr.x2]="900 - padR" [attr.y1]="g.y" [attr.y2]="g.y" class="grid" />
            <text [attr.x]="padL - 8" [attr.y]="g.y + 4" class="tick" text-anchor="end">{{ g.label }}</text>
          }
          <line [attr.x1]="padL" [attr.x2]="900 - padR" [attr.y1]="minY()" [attr.y2]="minY()" class="ref-ok" />
          <line [attr.x1]="padL" [attr.x2]="900 - padR" [attr.y1]="maxY()" [attr.y2]="maxY()" class="ref-ok" />
          <text [attr.x]="padL + 4" [attr.y]="maxY() - 6" class="ref-label">Max {{ max() }}{{ unit() }}</text>
          <text [attr.x]="padL + 4" [attr.y]="minY() + 16" class="ref-label">Min {{ min() }}{{ unit() }}</text>
          <path [attr.d]="areaPath()" class="area" [attr.fill]="color() + '14'" />
          <path [attr.d]="linePath()" class="line" [attr.stroke]="color()" />
          @for (t of ticks(); track t.x) {
            <text [attr.x]="t.x" [attr.y]="348" class="tick" text-anchor="middle">{{ t.label }}</text>
          }
        </svg>
      </div>
    } @else {
      <nz-empty nzNotFoundContent="No telemetry captured in this timeframe yet."></nz-empty>
    }
  `,
  styles: [
    `
      .chart-wrap {
        width: 100%;
      }
      .chart {
        width: 100%;
        height: 360px;
        display: block;
      }
      .band {
        fill: rgba(62, 169, 69, 0.12);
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
      .ref-ok {
        stroke: #3ea945;
        stroke-width: 1.5;
        stroke-dasharray: 5 4;
        vector-effect: non-scaling-stroke;
      }
      .ref-label {
        font-size: 11px;
        fill: #2d8a35;
        font-weight: 600;
      }
      .line {
        fill: none;
        stroke-width: 2.5;
        vector-effect: non-scaling-stroke;
        stroke-linejoin: round;
        stroke-linecap: round;
      }
      .area {
        stroke: none;
      }
      @media (max-width: 767px) {
        .chart-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; padding: 0 2px; }
        .chart { min-width: 560px; height: 270px; }
      }
    `,
  ],
})
export class LineChartComponent {
  readonly data = input<Telemetry[]>([]);
  readonly metric = input<MetricKey>('temperature');
  readonly min = input<number>(20);
  readonly max = input<number>(24);
  readonly unit = input('°C');
  readonly color = input('#262571');

  readonly padL = 52;
  readonly padR = 14;
  readonly padT = 14;
  readonly padB = 28;

  private readonly scales = computed(() => {
    const rows = this.data();
    const m = this.metric();
    const vals = rows.map((r) => Number(r[m])).filter(Number.isFinite);
    let lo = vals.length ? Math.min(...vals, this.min()) : this.min();
    let hi = vals.length ? Math.max(...vals, this.max()) : this.max();
    const span = Math.max(hi - lo, 1);
    lo -= span * 0.15;
    hi += span * 0.15;
    return { lo, hi };
  });

  readonly points = computed(() => {
    const rows = this.data();
    if (rows.length < 2) return [];
    const { lo, hi } = this.scales();
    const W = 900 - this.padL - this.padR;
    const H = 360 - this.padT - this.padB;
    const m = this.metric();
    return rows.map((r, i) => ({
      x: this.padL + (i / (rows.length - 1)) * W,
      y: this.padT + (1 - (Number(r[m]) - lo) / Math.max(0.001, hi - lo)) * H,
      raw: r,
    }));
  });

  private yFor(v: number): number {
    const { lo, hi } = this.scales();
    const H = 360 - this.padT - this.padB;
    return this.padT + (1 - (v - lo) / Math.max(0.001, hi - lo)) * H;
  }

  readonly minY = computed(() => this.yFor(this.min()));
  readonly maxY = computed(() => this.yFor(this.max()));
  readonly bandTop = computed(() => this.maxY());
  readonly bandHeight = computed(() => Math.max(0, this.minY() - this.maxY()));

  readonly gridLines = computed(() => {
    const { lo, hi } = this.scales();
    const H = 360 - this.padT - this.padB;
    return [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const v = hi - f * (hi - lo);
      return { y: this.padT + f * H, label: Math.round(v * 10) / 10 };
    });
  });

  readonly linePath = computed(() => {
    const p = this.points();
    return p.length ? `M${p.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' L')}` : '';
  });

  readonly areaPath = computed(() => {
    const p = this.points();
    if (!p.length) return '';
    const base = 360 - this.padB;
    return `${this.linePath()} L${p[p.length - 1].x.toFixed(1)},${base} L${p[0].x.toFixed(1)},${base} Z`;
  });

  readonly ticks = computed(() => {
    const p = this.points();
    if (p.length < 2) return [];
    const idxs = [0, Math.floor(p.length / 2), p.length - 1];
    return idxs.map((i) => {
      const d = new Date(p[i].raw.timestamp);
      return {
        x: p[i].x,
        label: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
    });
  });
}
