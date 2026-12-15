import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzEmptyModule } from 'ng-zorro-antd/empty';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzSkeletonModule } from 'ng-zorro-antd/skeleton';
import { NzSpinModule } from 'ng-zorro-antd/spin';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { TelemetryStore } from '../../core/services/telemetry.store';

@Component({
  selector: 'app-cameras',
  standalone: true,
  imports: [
    DatePipe,
    NzAlertModule,
    NzButtonModule,
    NzCardModule,
    NzEmptyModule,
    NzGridModule,
    NzIconModule,
    NzSkeletonModule,
    NzSpinModule,
    NzTagModule,
  ],
  template: `
    <div class="page-header row-head">
      <div>
        <h2>Cameras</h2>
        <p>Latest photos from the chamber ESP32-CAM nodes, plus the on-demand VIGI live stream.</p>
      </div>
      <button nz-button nzType="default" (click)="store.refreshCaptures()" [nzLoading]="store.capturesLoading()">
        <span nz-icon nzType="reload"></span> Refresh photos
      </button>
    </div>

    <!-- Live stream placeholder (edge/video-tunnel pushes a streamUrl when active) -->
    <nz-card nzTitle="Live Stream — VIGI Camera" [nzBordered]="true" class="mb">
      <nz-empty
        nzNotFoundContent="Live stream is on demand"
        [nzNotFoundFooter]="liveFooterTpl"
      ></nz-empty>
      <ng-template #liveFooterTpl>
        <p class="muted center">
          The TP-Link VIGI stream starts only when viewed (edge/video-tunnel · MediaMTX + Cloudflare tunnel).
          When the tunnel posts a stream URL to the backend, it will be embedded here automatically.
        </p>
      </ng-template>
    </nz-card>

    @if (store.capturesError()) {
      <nz-alert
        nzType="warning"
        nzShowIcon
        nzMessage="Photos unavailable"
        [nzDescription]="store.capturesError()!"
        class="mb"
      ></nz-alert>
    }

    @if (store.capturesLoading() && !store.captures().length) {
      <nz-card><nz-skeleton [nzActive]="true" [nzParagraph]="{ rows: 4 }"></nz-skeleton></nz-card>
    } @else if (store.captures().length) {
      <div nz-row [nzGutter]="[16, 16]">
        @for (c of store.captures(); track c.key) {
          <div nz-col [nzXs]="24" [nzSm]="12" [nzMd]="8" [nzLg]="8" [nzXl]="6">
            <a [href]="c.url" target="_blank" rel="noreferrer" class="cap-card">
              <nz-card nzHoverable>
                <img [src]="c.url" [alt]="'Camera capture ' + c.cam" loading="lazy" class="cap-img" />
                <div class="cap-meta">
                  <nz-tag nzColor="processing">{{ c.cam }}</nz-tag>
                  <span class="muted cap-date">{{ c.takenAt | date: 'medium' : 'Africa/Nairobi' }}</span>
                </div>
              </nz-card>
            </a>
          </div>
        }
      </div>
      @if (store.capturesUpdated()) {
        <p class="muted updated">Last checked {{ store.capturesUpdated() | date: 'shortTime' }} · auto-refreshes every 5 minutes</p>
      }
    } @else if (!store.capturesError()) {
      <nz-card>
        <nz-empty nzNotFoundContent="No photos yet — ESP32-CAM captures will appear here."></nz-empty>
      </nz-card>
    }
  `,
  styles: [
    `
      .mb { margin-bottom: 16px; }
      .muted { color: #6b728a; font-size: 13px; }
      .center { text-align:center; max-width:560px; margin: 8px auto 0; }
      .row-head { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; flex-wrap:wrap; }
      .cap-card { display:block; text-decoration:none; }
      .cap-img { width:100%; aspect-ratio:4/3; object-fit:cover; display:block; border-radius:8px; margin-bottom:10px; }
      .cap-meta { display:flex; flex-direction:column; gap:6px; }
      .cap-date { font-size:12px; }
      .updated { margin-top: 12px; }
      @media (max-width:767px){ .row-head button{ width:100%; } .row-head > div { min-width: 0; } }
    `,
  ],
})
export class CamerasComponent implements OnInit {
  protected readonly store = inject(TelemetryStore);
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.store.refreshCaptures();
    interval(5 * 60 * 1000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.store.refreshCaptures());
  }
}
