import { DatePipe } from '@angular/common';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzDescriptionsModule } from 'ng-zorro-antd/descriptions';
import { NzEmptyModule } from 'ng-zorro-antd/empty';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzModalModule } from 'ng-zorro-antd/modal';
import { NzRadioModule } from 'ng-zorro-antd/radio';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzSkeletonModule } from 'ng-zorro-antd/skeleton';
import { NzStatisticModule } from 'ng-zorro-antd/statistic';
import { NzSwitchModule } from 'ng-zorro-antd/switch';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { Capture, SnapshotRequest } from '../../core/models/telemetry.model';
import { ApiService } from '../../core/services/api.service';
import { TelemetryStore } from '../../core/services/telemetry.store';

interface CameraGroup {
  cam: string;
  node: string;
  captures: Capture[];
  latest: Capture;
  color: string;
}

type DateRange = 'all' | 'today' | '24h' | '7d';

const TAG_COLORS = ['processing', 'purple', 'success', 'warning', 'cyan', 'magenta', 'geekblue', 'lime'];
const LIVE_WINDOW_MS = 15 * 60 * 1000;

@Component({
  selector: 'app-cameras',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    NzAlertModule,
    NzButtonModule,
    NzCardModule,
    NzDescriptionsModule,
    NzEmptyModule,
    NzGridModule,
    NzIconModule,
    NzInputModule,
    NzModalModule,
    NzRadioModule,
    NzSelectModule,
    NzSkeletonModule,
    NzStatisticModule,
    NzSwitchModule,
    NzTagModule,
  ],
  template: `
    <div class="page-header row-head">
      <div>
        <h2>Cameras</h2>
        <p>Live labelled cameras in the mushroom house — latest photos from each ESP32-CAM node.</p>
      </div>
      <button nz-button nzType="default" (click)="refreshAll()" [nzLoading]="store.capturesLoading()">
        <span nz-icon nzType="reload"></span> Refresh photos
      </button>
    </div>

    @if (streamUrl(); as url) {
      <nz-card class="mb stream-card" [nzBordered]="true">
        <div class="stream-head">
          <span class="stream-title">
            <nz-tag nzColor="error" class="live-tag"><span class="live-dot"></span>LIVE</nz-tag>
            VIGI Camera — Live Stream
          </span>
          <a nz-button nzType="link" [href]="url" target="_blank" rel="noreferrer">
            Open stream <span nz-icon nzType="export"></span>
          </a>
        </div>
        <div class="stream-frame-wrap">
          @if (safeStreamUrl(); as safeUrl) {
            <iframe
              class="stream-frame"
              [src]="safeUrl"
              title="Live VIGI camera stream"
              allow="autoplay; fullscreen; picture-in-picture"
              allowfullscreen
            ></iframe>
          }
        </div>
      </nz-card>
    }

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
    } @else if (groups().length) {
      <!-- Per-camera overview cards -->
      <div nz-row [nzGutter]="[16, 16]" class="mb">
        @for (group of groups(); track group.cam) {
          <div nz-col [nzXs]="24" [nzSm]="12" [nzLg]="12" [nzXl]="8">
            <nz-card class="ov-card" [nzBordered]="true">
              <button type="button" class="ov-img-btn" (click)="openCapture(group.latest)" [attr.aria-label]="'View latest photo from ' + group.cam">
                <img [src]="group.latest.url" [alt]="'Latest photo from camera ' + group.cam" loading="lazy" class="ov-img" />
              </button>
              <div class="ov-body">
                <div class="ov-head">
                  <nz-tag [nzColor]="group.color" class="cam-tag">
                    <span nz-icon nzType="video-camera"></span> {{ group.cam }}
                  </nz-tag>
                  @if (group.node) {
                    <span class="muted">node {{ group.node }}</span>
                  }
                  @if (isRecent(group.latest.takenAt)) {
                    <nz-tag nzColor="success"><span class="live-dot"></span>LIVE</nz-tag>
                  } @else {
                    <nz-tag>Last capture {{ takenAgo(group.latest.takenAt) }}</nz-tag>
                  }
                </div>

                <div class="ov-stats">
                  <nz-statistic [nzValue]="group.captures.length" nzTitle="Photos"></nz-statistic>
                  <div class="ov-latest">
                    <div class="ov-latest-label">Latest</div>
                    <div class="mono ov-latest-value">{{ group.latest.takenAt | date: 'short' : 'Africa/Nairobi' }}</div>
                  </div>
                </div>

                @if (snapshotFor(group.cam); as snap) {
                  <div class="snap-status">
                    @switch (snap.status) {
                      @case ('pending') {
                        <nz-tag nzColor="processing">Snapshot requested · {{ takenAgo(snap.createdAt) }}</nz-tag>
                      }
                      @case ('signaled') {
                        <nz-tag nzColor="warning">Camera waking — capturing…</nz-tag>
                      }
                      @case ('completed') {
                        <nz-tag nzColor="success">Snapshot received {{ snap.completedAt | date: 'shortTime' : 'Africa/Nairobi' }}</nz-tag>
                      }
                      @case ('expired') {
                        <nz-tag nzColor="error">Snapshot expired — camera didn't wake in time</nz-tag>
                      }
                    }
                  </div>
                }

                <div class="ov-actions">
                  <button
                    nz-button
                    nzType="primary"
                    (click)="requestSnapshot(group.cam)"
                    [nzLoading]="requestingCam() === group.cam"
                    [disabled]="isSnapshotBusy(group.cam)"
                  >
                    <span nz-icon nzType="camera"></span> Take snapshot
                  </button>
                  <button nz-button (click)="selectedCam.set(group.cam)">View photos</button>
                </div>
                <p class="snap-hint muted">Requested snapshots are taken on the camera's next wake (up to 30 min).</p>
              </div>
            </nz-card>
          </div>
        }
      </div>

      <!-- Filter toolbar -->
      <nz-card class="filter-card" [nzBordered]="true">
        <div class="filter-row">
          <div class="filter-group">
            <label class="filter-label">Camera</label>
            <nz-radio-group [(ngModel)]="selectedCam" nzButtonStyle="solid" class="filter-radios" aria-label="Filter by camera">
              <label nz-radio-button value="all">All cameras ({{ groups().length }})</label>
              @for (g of groups(); track g.cam) {
                <label nz-radio-button [nzValue]="g.cam">{{ g.cam }} · {{ g.captures.length }}</label>
              }
            </nz-radio-group>
          </div>

          <div class="filter-group">
            <label class="filter-label">Date range</label>
            <nz-radio-group [(ngModel)]="dateRange" nzButtonStyle="solid" class="filter-radios" aria-label="Filter by date range">
              <label nz-radio-button value="all">All time</label>
              <label nz-radio-button value="today">Today</label>
              <label nz-radio-button value="24h">24h</label>
              <label nz-radio-button value="7d">7d</label>
            </nz-radio-group>
          </div>

          <div class="filter-group">
            <label class="filter-label">Sort</label>
            <nz-select [(ngModel)]="sortOrder" class="sort-select" aria-label="Sort photos">
              <nz-option nzValue="new" nzLabel="Newest first"></nz-option>
              <nz-option nzValue="old" nzLabel="Oldest first"></nz-option>
            </nz-select>
          </div>

          <div class="filter-group filter-search">
            <label class="filter-label">Search</label>
            <nz-input-wrapper>
              <span nz-icon nzType="search" nzInputPrefix></span>
              <input
                nz-input
                [(ngModel)]="searchQuery"
                placeholder="Filename, camera, node…"
                aria-label="Search photos"
              />
            </nz-input-wrapper>
          </div>

          <div class="filter-group filter-switch">
            <label class="filter-label">Latest only</label>
            <nz-switch [(ngModel)]="latestOnly" nzCheckedChildren="On" nzUnCheckedChildren="Off"></nz-switch>
          </div>
        </div>
      </nz-card>

      <!-- Grouped gallery -->
      @if (filteredGroups().length) {
        @for (group of filteredGroups(); track group.cam) {
          <section class="cam-section">
            <div class="cam-section-head">
              <nz-tag [nzColor]="group.color" class="cam-tag">
                <span nz-icon nzType="video-camera"></span> {{ group.cam }}
              </nz-tag>
              @if (group.node) {
                <span class="muted">node {{ group.node }}</span>
              }
              @if (isRecent(group.latest.takenAt)) {
                <nz-tag nzColor="success"><span class="live-dot"></span>LIVE</nz-tag>
              } @else {
                <nz-tag>Last capture {{ takenAgo(group.latest.takenAt) }}</nz-tag>
              }
              <span class="muted cam-count">{{ group.captures.length }} photo{{ group.captures.length === 1 ? '' : 's' }}</span>
            </div>

            <div nz-row [nzGutter]="[16, 16]">
              @for (c of group.captures; track c.key; let first = $first) {
                <div nz-col [nzXs]="24" [nzSm]="12" [nzMd]="8" [nzLg]="8" [nzXl]="6">
                  <article class="cap-card">
                    <nz-card nzHoverable>
                      <button type="button" class="cap-img-btn" (click)="openCapture(c)" [attr.aria-label]="'View photo from ' + c.cam + ' taken ' + (c.takenAt | date: 'medium' : 'Africa/Nairobi')">
                        <img [src]="c.url" [alt]="'Capture from camera ' + c.cam" loading="lazy" class="cap-img" />
                      </button>
                      <div class="cap-meta">
                        <span class="cap-tags">
                          <nz-tag [nzColor]="group.color">{{ c.cam }}</nz-tag>
                          @if (first && sortOrder() === 'new') {
                            <nz-tag nzColor="success">Latest</nz-tag>
                          }
                        </span>
                        <span class="muted cap-date">
                          {{ c.takenAt | date: 'medium' : 'Africa/Nairobi' }} · {{ takenAgo(c.takenAt) }}
                        </span>
                      </div>
                    </nz-card>
                  </article>
                </div>
              }
            </div>
          </section>
        }

        @if (store.capturesUpdated()) {
          <p class="muted updated">Last checked {{ store.capturesUpdated() | date: 'shortTime' }} · auto-refreshes every 5 minutes</p>
        }
      } @else {
        <nz-card>
          <nz-empty
            nzNotFoundContent="No photos match these filters."
            [nzNotFoundFooter]="clearFiltersTpl"
          ></nz-empty>
          <ng-template #clearFiltersTpl>
            <button nz-button (click)="clearFilters()">Clear filters</button>
          </ng-template>
        </nz-card>
      }
    } @else if (!store.capturesError()) {
      <nz-card>
        <nz-empty nzNotFoundContent="No photos yet — ESP32-CAM captures will appear here."></nz-empty>
      </nz-card>
    }

    <!-- Lightbox -->
    <nz-modal
      [nzVisible]="selectedCapture() !== null"
      [nzTitle]="lightboxTitleTpl"
      nzWidth="min(960px, 94vw)"
      [nzFooter]="lightboxFooterTpl"
      (nzOnCancel)="closeCapture()"
      (nzOnClose)="closeCapture()"
    >
      <ng-container *nzModalContent>
        @if (selectedCapture(); as capture) {
          <img [src]="capture.url" [alt]="'Full-size capture from camera ' + capture.cam" class="lb-img" />
          <div class="lb-nav">
            <button nz-button (click)="stepCapture(-1)" [disabled]="flatFiltered().length < 2">
              <span nz-icon nzType="left"></span> Prev
            </button>
            <span class="muted lb-counter">{{ lightboxIndex() + 1 }} / {{ flatFiltered().length }}</span>
            <button nz-button (click)="stepCapture(1)" [disabled]="flatFiltered().length < 2">
              Next <span nz-icon nzType="right"></span>
            </button>
          </div>
          <nz-descriptions nzBordered [nzColumn]="1" nzSize="small" class="lb-meta">
            <nz-descriptions-item nzTitle="Camera">{{ capture.cam }}</nz-descriptions-item>
            @if (capture.node) {
              <nz-descriptions-item nzTitle="Node">{{ capture.node }}</nz-descriptions-item>
            }
            <nz-descriptions-item nzTitle="Captured">
              {{ capture.takenAt | date: 'full' : 'Africa/Nairobi' }} ({{ takenAgo(capture.takenAt) }})
            </nz-descriptions-item>
            <nz-descriptions-item nzTitle="File">{{ fileName(capture.key) }}</nz-descriptions-item>
          </nz-descriptions>
        }
      </ng-container>
    </nz-modal>
      <ng-template #lightboxTitleTpl>
        @if (selectedCapture(); as capture) {
          <span>{{ capture.cam }} · {{ capture.takenAt | date: 'medium' : 'Africa/Nairobi' }}</span>
        }
      </ng-template>
      <ng-template #lightboxFooterTpl>
        @if (selectedCapture(); as capture) {
          <a nz-button [href]="capture.url" target="_blank" rel="noreferrer">
            <span nz-icon nzType="export"></span> Open original
          </a>
        }
        <button nz-button (click)="closeCapture()">Close</button>
      </ng-template>
  `,
  styles: [
    `
      .mb {
        margin-bottom: 16px;
      }
      .muted {
        color: #6b728a;
        font-size: 13px;
      }
      .row-head {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 16px;
        flex-wrap: wrap;
      }
      .live-dot {
        display: inline-block;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: currentColor;
        margin-right: 5px;
        animation: blink 1.6s ease-in-out infinite;
      }
      @keyframes blink {
        0%,
        100% {
          opacity: 1;
        }
        50% {
          opacity: 0.3;
        }
      }

      .stream-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }
      .stream-title {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-weight: 700;
        color: #262571;
        font-size: 15px;
      }
      .live-tag {
        font-weight: 700;
      }
      .stream-frame-wrap {
        aspect-ratio: 16 / 9;
        max-height: 540px;
        background: #000;
        border-radius: 12px;
        overflow: hidden;
      }
      .stream-frame {
        width: 100%;
        height: 100%;
        border: 0;
        display: block;
      }

      .ov-card {
        height: 100%;
      }
      .ov-img-btn {
        display: block;
        width: 100%;
        padding: 0;
        border: 0;
        background: none;
        cursor: zoom-in;
      }
      .ov-img {
        width: 100%;
        height: 150px;
        object-fit: cover;
        display: block;
        border-radius: 8px;
        background: #eef0f7;
      }
      .ov-body {
        padding-top: 12px;
      }
      .ov-head {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .cam-tag {
        font-weight: 700;
        font-size: 13px;
      }
      .ov-stats {
        display: flex;
        gap: 28px;
        align-items: flex-start;
        margin-bottom: 12px;
      }
      .ov-latest-label {
        font-size: 12px;
        color: #6b728a;
        margin-bottom: 4px;
      }
      .ov-latest-value {
        font-size: 15px;
        font-weight: 600;
        color: #262571;
      }
      .snap-status {
        margin-bottom: 12px;
      }
      .ov-actions {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
      }
      .snap-hint {
        margin: 10px 0 0;
        font-size: 12px;
      }

      .filter-card {
        margin-bottom: 20px;
      }
      .filter-row {
        display: flex;
        gap: 16px 24px;
        flex-wrap: wrap;
        align-items: flex-end;
      }
      .filter-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .filter-label {
        font-size: 11px;
        font-weight: 600;
        color: #6b728a;
        text-transform: uppercase;
        letter-spacing: 0.05em;
      }
      .filter-radios {
        display: flex;
        flex-wrap: wrap;
      }
      .sort-select {
        min-width: 160px;
      }
      .filter-search {
        flex: 1 1 220px;
        min-width: 180px;
      }
      .filter-switch {
        padding-bottom: 4px;
      }

      .cam-section {
        margin-bottom: 28px;
      }
      .cam-section-head {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }
      .cam-count {
        margin-left: auto;
      }
      .cap-card {
        display: block;
      }
      .cap-img-btn {
        display: block;
        width: 100%;
        padding: 0;
        border: 0;
        background: none;
        cursor: zoom-in;
      }
      .cap-img {
        width: 100%;
        aspect-ratio: 4 / 3;
        object-fit: cover;
        display: block;
        border-radius: 8px;
        margin-bottom: 10px;
        background: #eef0f7;
      }
      .cap-meta {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .cap-tags {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .cap-date {
        font-size: 12px;
      }
      .updated {
        margin-top: 4px;
      }

      .lb-img {
        width: 100%;
        max-height: 62dvh;
        object-fit: contain;
        background: #000;
        border-radius: 10px;
        display: block;
      }
      .lb-nav {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin: 14px 0;
      }
      .lb-meta {
        margin-top: 4px;
      }

      @media (max-width: 767px) {
        .row-head button {
          width: 100%;
        }
        .row-head > div {
          min-width: 0;
        }
        .cam-count {
          margin-left: 0;
        }
        .filter-group {
          width: 100%;
        }
        .filter-radios {
          width: 100%;
        }
        .filter-radios ::ng-deep .ant-radio-button-wrapper {
          flex: 1;
          text-align: center;
        }
        .sort-select {
          width: 100%;
          min-width: 0;
        }
        .ov-actions button {
          flex: 1 1 140px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .live-dot {
          animation: none;
        }
      }
    `,
  ],
})
export class CamerasComponent implements OnInit {
  protected readonly store = inject(TelemetryStore);
  private readonly api = inject(ApiService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly message = inject(NzMessageService);
  private readonly destroyRef = inject(DestroyRef);

  readonly streamUrl = signal<string | null>(null);
  readonly selectedCam = signal<string>('all');
  readonly dateRange = signal<DateRange>('all');
  readonly sortOrder = signal<'new' | 'old'>('new');
  readonly searchQuery = signal('');
  readonly latestOnly = signal(false);
  readonly selectedCapture = signal<Capture | null>(null);
  readonly snapshotByCam = signal<Record<string, SnapshotRequest | null>>({});
  readonly requestingCam = signal<string | null>(null);

  private readonly nowTick = signal(Date.now());
  private readonly notifiedCompleted = new Set<string>();

  readonly safeStreamUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.streamUrl();
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });

  readonly groups = computed<CameraGroup[]>(() => {
    this.nowTick();
    const byCam = new Map<string, Capture[]>();
    for (const c of this.store.captures()) {
      const list = byCam.get(c.cam) ?? [];
      list.push(c);
      byCam.set(c.cam, list);
    }
    return [...byCam.entries()]
      .map(([cam, captures], i) => ({
        cam,
        node: captures[0]?.node ?? '',
        captures,
        latest: captures[0],
        color: TAG_COLORS[i % TAG_COLORS.length],
      }))
      .filter((g) => g.latest)
      .sort((a, b) => +new Date(b.latest.takenAt) - +new Date(a.latest.takenAt));
  });

  readonly cameraLabels = computed(() => this.groups().map((g) => g.cam));

  readonly filteredGroups = computed<CameraGroup[]>(() => {
    const cutoff = this.dateCutoff();
    const query = this.searchQuery().trim().toLowerCase();
    return this.groups()
      .map((g) => {
        let captures = g.captures.filter((c) => !cutoff || +new Date(c.takenAt) >= cutoff);
        if (query) {
          captures = captures.filter((c) =>
            `${c.cam} ${c.node ?? ''} ${c.key}`.toLowerCase().includes(query),
          );
        }
        if (this.latestOnly()) captures = captures.slice(0, 1);
        if (this.sortOrder() === 'old') captures = [...captures].reverse();
        return { ...g, captures };
      })
      .filter((g) => g.captures.length > 0);
  });

  readonly flatFiltered = computed<Capture[]>(() => this.filteredGroups().flatMap((g) => g.captures));

  readonly lightboxIndex = computed(() => {
    const sel = this.selectedCapture();
    if (!sel) return -1;
    return this.flatFiltered().findIndex((c) => c.key === sel.key);
  });

  ngOnInit(): void {
    this.refreshAll();
    const every = (ms: number, fn: () => void) => {
      const id = setInterval(fn, ms);
      this.destroyRef.onDestroy(() => clearInterval(id));
    };
    // Stream URL changes on tunnel restart; snapshot statuses and the
    // LIVE/recency badges need regular refresh too.
    every(30_000, () => {
      this.nowTick.set(Date.now());
      this.loadStream();
      this.loadSnapshotStatuses();
    });
    every(5 * 60 * 1000, () => this.store.refreshCaptures());
  }

  refreshAll(): void {
    this.store.refreshCaptures();
    this.loadStream();
    this.loadSnapshotStatuses();
  }

  clearFilters(): void {
    this.selectedCam.set('all');
    this.dateRange.set('all');
    this.sortOrder.set('new');
    this.searchQuery.set('');
    this.latestOnly.set(false);
  }

  openCapture(capture: Capture): void {
    this.selectedCapture.set(capture);
  }

  closeCapture(): void {
    this.selectedCapture.set(null);
  }

  stepCapture(dir: 1 | -1): void {
    const list = this.flatFiltered();
    const idx = this.lightboxIndex();
    if (!list.length || idx < 0) return;
    const next = list[(idx + dir + list.length) % list.length];
    this.selectedCapture.set(next);
  }

  @HostListener('window:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (!this.selectedCapture()) return;
    if (event.key === 'ArrowLeft') this.stepCapture(-1);
    if (event.key === 'ArrowRight') this.stepCapture(1);
  }

  snapshotFor(cam: string): SnapshotRequest | null {
    return this.snapshotByCam()[cam] ?? null;
  }

  isSnapshotBusy(cam: string): boolean {
    const s = this.snapshotFor(cam)?.status;
    return s === 'pending' || s === 'signaled';
  }

  requestSnapshot(cam: string): void {
    if (this.requestingCam() || this.isSnapshotBusy(cam)) return;
    this.requestingCam.set(cam);
    this.api.requestSnapshot(cam).subscribe({
      next: (res) => {
        this.requestingCam.set(null);
        if (res.request) this.setSnapshot(cam, res.request);
        this.message.info(
          res.alreadyPending
            ? `A snapshot is already requested for ${cam} — it will be taken on its next wake.`
            : `Snapshot requested for ${cam} — the camera captures on its next wake (up to 30 min).`,
        );
      },
      error: (err) => {
        this.requestingCam.set(null);
        const apiError = err?.error?.error;
        this.message.error(
          typeof apiError === 'string' && apiError
            ? apiError
            : 'Could not request a snapshot. Is the API running?',
        );
      },
    });
  }

  fileName(key: string): string {
    return key.split('/').pop() ?? key;
  }

  isRecent(takenAt: string): boolean {
    return Date.now() - +new Date(takenAt) < LIVE_WINDOW_MS;
  }

  takenAgo(takenAt: string): string {
    const diff = Date.now() - +new Date(takenAt);
    if (!Number.isFinite(diff) || diff < 60_000) return 'just now';
    const mins = Math.floor(diff / 60_000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  private dateCutoff(): number | null {
    const now = Date.now();
    switch (this.dateRange()) {
      case 'today': {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        return start.getTime();
      }
      case '24h':
        return now - 24 * 60 * 60 * 1000;
      case '7d':
        return now - 7 * 24 * 60 * 60 * 1000;
      default:
        return null;
    }
  }

  private setSnapshot(cam: string, request: SnapshotRequest | null): void {
    this.snapshotByCam.update((map) => ({ ...map, [cam]: request }));
  }

  private loadSnapshotStatuses(): void {
    for (const g of this.groups()) {
      this.api.getSnapshotStatus(g.cam).subscribe({
        next: (res) => {
          const req = res.request;
          this.setSnapshot(g.cam, req);
          if (
            req?.status === 'completed' &&
            req.completedAt &&
            !this.notifiedCompleted.has(req.id)
          ) {
            this.notifiedCompleted.add(req.id);
            this.message.success(`New snapshot from ${g.cam} arrived`);
            this.store.refreshCaptures();
          }
        },
        error: () => {},
      });
    }
  }

  private loadStream(): void {
    this.api.getStream().subscribe({
      next: (res) => this.streamUrl.set(res.streamUrl),
      error: () => this.streamUrl.set(null),
    });
  }
}
