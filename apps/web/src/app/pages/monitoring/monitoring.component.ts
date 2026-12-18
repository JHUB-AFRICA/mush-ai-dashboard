import { Component, computed, inject } from '@angular/core';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzDescriptionsModule } from 'ng-zorro-antd/descriptions';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { formatAge } from '../../core/models/telemetry.model';
import { TelemetryStore } from '../../core/services/telemetry.store';

@Component({
  selector: 'app-monitoring',
  standalone: true,
  imports: [
    NzCardModule,
    NzDescriptionsModule,
    NzGridModule,
    NzIconModule,
    NzTagModule,
  ],
  template: `
    <div class="page-header">
      <h2>Live Monitoring</h2>
      <p>Environmental readings for the active chamber and its probes.</p>
    </div>

    <div nz-row [nzGutter]="[16, 16]" class="mb">
      <!-- Active chamber -->
      <div nz-col [nzXs]="24" [nzLg]="24">
        <nz-card [nzBordered]="true" [class.warn-card]="roomStatus() === 'warn'" [class.bad-card]="roomStatus() === 'offline'">
          <div class="room-head">
            <div>
              <div class="room-name">Room 1 · Rack A <span class="muted">(Active Chamber)</span></div>
              <div class="muted">Device: {{ store.telemetry()?.deviceId || 'pie-node-01' }}</div>
            </div>
            <nz-tag [nzColor]="statusColor()">{{ statusText() }}</nz-tag>
          </div>

          <div nz-row [nzGutter]="[12, 12]">
            @for (m of roomMetrics(); track m.label) {
              <div nz-col [nzXs]="12" [nzMd]="6">
                <div class="room-metric">
                  <div class="room-metric-label"><span nz-icon [nzType]="m.icon"></span> {{ m.label }}</div>
                  <div class="room-metric-value mono">{{ m.value }}</div>
                </div>
              </div>
            }
          </div>
        </nz-card>
      </div>

    </div>

    <div nz-row [nzGutter]="[16, 16]">
      <div nz-col [nzXs]="24">
        <nz-card nzTitle="Chamber Probe Drill-down" [nzBordered]="true">
          <p class="card-sub">Sensor metrics mapped to the active rack probe</p>
          <nz-descriptions nzBordered [nzColumn]="1" nzSize="small" class="desc-single">
            <nz-descriptions-item nzTitle="Air Exchange (ACH Est.)">4.1 ACH · Adequate circulation</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Substrate FDR Sensor">
              {{ store.telemetry()?.moisture != null ? store.telemetry()!.moisture + '% moisture' : 'Waiting for sensor' }}
            </nz-descriptions-item>
            <nz-descriptions-item nzTitle="Ambient Photoperiod">
              {{ store.telemetry()?.light != null ? store.telemetry()!.light + ' lux' : 'Waiting for sensor' }}
            </nz-descriptions-item>
            <nz-descriptions-item nzTitle="Inoculation Batch Tag">
              @if (store.activeBatch(); as batch) {
                {{ batch.code }} · {{ batch.strain }}
              } @else {
                No batch yet
              }
            </nz-descriptions-item>
            <nz-descriptions-item nzTitle="Edge Gateway Link">115200 Baud /dev/ttyUSB0 (Moving Avg Window: 5)</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Last Heartbeat">{{ formatAge(store.health()?.ageSeconds) }}</nz-descriptions-item>
          </nz-descriptions>
        </nz-card>
      </div>
    </div>
  `,
  styles: [
    `
      .mb { margin-bottom: 16px; }
      .muted { color: #6b728a; font-size: 13px; }
      .card-sub { color: #6b728a; font-size: 13px; margin: 0 0 12px; }
      .room-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap; margin-bottom:14px; }
      .room-name { font-weight:700; color:#262571; font-size:16px; }
      .warn-card { border-color:#e6a23c !important; }
      .bad-card { border-color:#e6e8f2 !important; }

      .room-metric { background:#f7f8fc; border:1px solid #e6e8f2; padding:12px 14px; border-radius:12px; height:100%; }
      .room-metric-label { color:#6b728a; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.04em; margin-bottom:4px; display:flex; gap:6px; align-items:center; }
      .room-metric-value { font-weight:600; color:#262571; font-size:clamp(15px, 4vw, 18px); }
    `,
  ],
})
export class MonitoringComponent {
  protected readonly store = inject(TelemetryStore);
  protected readonly formatAge = formatAge;

  readonly roomStatus = computed<'ok' | 'warn' | 'offline'>(() => {
    if (!this.store.isLive()) return 'offline';
    const t = this.store.telemetry();
    const th = this.store.thresholds();
    if (!t) return 'offline';
    const warn =
      (t.temperature < th.temperature.min || t.temperature > th.temperature.max) ||
      (t.humidity < th.humidity.min || t.humidity > th.humidity.max) ||
      t.co2 > th.co2.max;
    return warn ? 'warn' : 'ok';
  });

  readonly statusText = computed(() => {
    if (this.roomStatus() === 'offline') return formatAge(this.store.health()?.ageSeconds) === 'No data logged' ? 'Offline' : `Offline (${formatAge(this.store.health()?.ageSeconds)})`;
    if (this.roomStatus() === 'warn') return 'Alert · Out of Bounds';
    return 'Online · Optimal';
  });

  readonly statusColor = computed(() => {
    const s = this.roomStatus();
    return s === 'ok' ? 'success' : s === 'warn' ? 'warning' : 'default';
  });

  readonly roomMetrics = computed(() => {
    const t = this.store.telemetry();
    return [
      { label: 'Temperature', icon: 'fire', value: t ? `${t.temperature}°C` : '—' },
      { label: 'Humidity', icon: 'cloud', value: t ? `${t.humidity}%` : '—' },
      { label: 'CO₂ Level', icon: 'sound', value: t ? `${t.co2} ppm` : '—' },
      { label: 'Substrate Moisture', icon: 'experiment', value: t ? `${t.moisture}%` : '—' },
    ];
  });
}
