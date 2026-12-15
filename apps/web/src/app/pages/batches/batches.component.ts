import { DatePipe } from '@angular/common';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzDatePickerModule } from 'ng-zorro-antd/date-picker';
import { NzDescriptionsModule } from 'ng-zorro-antd/descriptions';
import { NzDrawerModule } from 'ng-zorro-antd/drawer';
import { NzFormModule } from 'ng-zorro-antd/form';
import { NzGridModule } from 'ng-zorro-antd/grid';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NzInputNumberModule } from 'ng-zorro-antd/input-number';
import { NzListModule } from 'ng-zorro-antd/list';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzProgressModule } from 'ng-zorro-antd/progress';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzTableModule } from 'ng-zorro-antd/table';
import { NzTabsModule } from 'ng-zorro-antd/tabs';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { ApiService } from '../../core/services/api.service';
import { TelemetryStore } from '../../core/services/telemetry.store';

const STAGES = ['Inoculation', 'Incubation', 'Colonisation', 'Pinning', 'Fruiting', 'Harvest'];
const STRAINS = ['Oyster PoHu', 'Oyster Grey', 'Shiitake', 'Lion’s Mane', 'Enoki'];

@Component({
  selector: 'app-batches',
  standalone: true,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    FormsModule,
    NzButtonModule,
    NzCardModule,
    NzDatePickerModule,
    NzDescriptionsModule,
    NzDrawerModule,
    NzFormModule,
    NzGridModule,
    NzIconModule,
    NzInputModule,
    NzInputNumberModule,
    NzListModule,
    NzProgressModule,
    NzSelectModule,
    NzTableModule,
    NzTabsModule,
    NzTagModule,
  ],
  template: `
    <div class="page-header row-head">
      <div>
        <h2>Batch Cultivation &amp; Phenology</h2>
        <p>Batch specifications, biological efficiency (BE%), and harvest records.</p>
      </div>
      <button nz-button nzType="primary" (click)="openDrawer()">
        <span nz-icon nzType="plus"></span> Start New Batch
      </button>
    </div>

    @if (store.batches().length > 1) {
      <div class="batch-picker">
        <label>Active batch</label>
        <nz-select
          [ngModel]="selectedBatchId()"
          (ngModelChange)="selectedBatchId.set($event)"
          nzPlaceHolder="Select a batch"
          class="batch-select"
          [nzDropdownMatchSelectWidth]="false"
        >
          @for (b of store.batches(); track b.id) {
            <nz-option [nzValue]="b.id" [nzLabel]="b.code + ' · ' + b.strain"></nz-option>
          }
        </nz-select>
      </div>
    }

    <nz-tabs [(nzSelectedIndex)]="activeTab">
      <!-- Overview -->
      <nz-tab [nzTitle]="tabOverviewTpl">
        <nz-card [nzBordered]="true">
          <nz-card-meta [nzTitle]="'Batch Setup: ' + currentBatch().code"></nz-card-meta>
          <div nz-row [nzGutter]="[16, 16]" class="stats-row">
            <div nz-col [nzXs]="24" [nzSm]="12" [nzLg]="8">
              <div class="stat-box">
                <div class="stat-label"><span nz-icon nzType="database"></span> Substrate Dry Weight</div>
                <div class="stat-value mono">{{ currentBatch().substrateDryWeightKg }}<span class="unit">kg</span></div>
              </div>
            </div>
            <div nz-col [nzXs]="24" [nzSm]="12" [nzLg]="8">
              <div class="stat-box">
                <div class="stat-label"><span nz-icon nzType="experiment"></span> Moisture at Filling</div>
                <div class="stat-value mono">{{ currentBatch().substrateMoisturePct ?? 62 }}<span class="unit">%</span></div>
              </div>
            </div>
            <div nz-col [nzXs]="24" [nzSm]="12" [nzLg]="8">
              <div class="stat-box">
                <div class="stat-label"><span nz-icon nzType="appstore"></span> Cultivation Strain</div>
                <div class="stat-value strain">{{ currentBatch().strain }}</div>
              </div>
            </div>
          </div>

          <nz-descriptions nzBordered [nzColumn]="{ xs: 1, md: 2 }">
            <nz-descriptions-item nzTitle="Substrate">{{ currentBatch().substrateComposition || '70% wheat straw, 30% sawdust' }}</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Inoculated">{{ currentBatch().inoculationDate | date: 'mediumDate' }}</nz-descriptions-item>
            <nz-descriptions-item nzTitle="Current Stage"><nz-tag nzColor="processing">{{ currentBatch().currentStage }}</nz-tag></nz-descriptions-item>
            <nz-descriptions-item nzTitle="Location">Room 1 · Rack A</nz-descriptions-item>
          </nz-descriptions>
        </nz-card>
      </nz-tab>

      <!-- Yield -->
      <nz-tab [nzTitle]="tabYieldTpl">
        <div nz-row [nzGutter]="[16, 16]" class="stats-row">
          <div nz-col [nzXs]="24" [nzSm]="8">
            <div class="stat-box">
              <div class="stat-label">Total Fresh Yield</div>
              <div class="stat-value mono">{{ totalYield().toFixed(1) }}<span class="unit">kg</span></div>
            </div>
          </div>
          <div nz-col [nzXs]="24" [nzSm]="8">
            <div class="stat-box">
              <div class="stat-label">Flushes Harvested</div>
              <div class="stat-value mono">{{ yields().length }}</div>
            </div>
          </div>
          <div nz-col [nzXs]="24" [nzSm]="8">
            <div class="stat-box">
              <div class="stat-label">Biological Efficiency (BE%)</div>
              <div class="be-row">
                <span class="stat-value mono be">{{ bePct().toFixed(1) }}<span class="unit">%</span></span>
                <nz-progress
                  nzType="circle"
                  [nzPercent]="bePercentCapped()"
                  [nzWidth]="56"
                  [nzStrokeColor]="'#3EA945'"
                ></nz-progress>
              </div>
            </div>
          </div>
        </div>

        <div nz-row [nzGutter]="[16, 16]">
          <div nz-col [nzXs]="24" [nzLg]="16">
            <nz-card nzTitle="Harvest Flush Logs" [nzBordered]="true">
              <p class="card-sub">Recorded flushes for {{ currentBatch().code }}</p>
              <div class="table-responsive">
                <nz-table #tbl [nzData]="yields()" nzSize="middle" [nzShowPagination]="false">
                  <thead>
                    <tr><th>Flush</th><th>Harvest Date</th><th>Fresh Weight</th></tr>
                  </thead>
                  <tbody>
                    @for (y of tbl.data; track $index) {
                      <tr>
                        <td>Flush {{ y.flushNumber || $index + 1 }}</td>
                        <td>{{ y.harvestDate | date: 'mediumDate' }}</td>
                        <td><b>{{ y.freshWeightKg }} kg</b></td>
                      </tr>
                    } @empty {
                      <tr><td colspan="3" class="muted center">No flushes harvested yet. Record your first harvest using the form.</td></tr>
                    }
                  </tbody>
                </nz-table>
              </div>
              <p class="muted" style="margin-top:10px">BE% = (Total Fresh Yield ÷ Substrate Dry Weight) × 100</p>
            </nz-card>
          </div>

          <div nz-col [nzXs]="24" [nzLg]="8">
            <nz-card nzTitle="Log Flush Harvest" [nzBordered]="true">
              <p class="card-sub">Captures actual weight from the chamber scale</p>
              <form nz-form nzLayout="vertical" [formGroup]="yieldForm" (ngSubmit)="submitYield()">
                <nz-form-item>
                  <nz-form-label nzFor="flushNumber">Flush Number</nz-form-label>
                  <nz-form-control>
                    <nz-input-number formControlName="flushNumber" [nzMin]="1" [nzStep]="1" style="width:100%"></nz-input-number>
                  </nz-form-control>
                </nz-form-item>
                <nz-form-item>
                  <nz-form-label nzFor="freshWeightKg">Fresh Weight (kg)</nz-form-label>
                  <nz-form-control nzErrorTip="Enter a weight greater than 0">
                    <nz-input-number formControlName="freshWeightKg" [nzMin]="0" [nzStep]="0.05" nzPlaceHolder="e.g. 3.4" style="width:100%"></nz-input-number>
                  </nz-form-control>
                </nz-form-item>
                <button nz-button nzType="primary" nzBlock type="submit" [nzLoading]="submittingYield()">
                  <span nz-icon nzType="save"></span> Save Harvest Record
                </button>
              </form>
            </nz-card>
          </div>
        </div>
      </nz-tab>

      <!-- Records -->
      <nz-tab [nzTitle]="tabRecordsTpl">
        <nz-card nzTitle="Chamber Anomaly & Contamination Log" [nzBordered]="true">
          <p class="card-sub">Field events for {{ currentBatch().code }}</p>
          <nz-list>
            <nz-list-item>
              <nz-tag nzColor="success">Clean</nz-tag>
              <div class="record-main">
                <b>Trichoderma Inspection Clean</b>
                <div class="muted">No green mold or fungal contaminants detected during flush 1 inspection.</div>
              </div>
              <span class="muted record-time">Yesterday</span>
            </nz-list-item>
            <nz-list-item>
              <nz-tag nzColor="warning">Power</nz-tag>
              <div class="record-main">
                <b>Power Supply Fluctuation</b>
                <div class="muted">Edge node rebooted gracefully after a minor line voltage dip (12m downtime).</div>
              </div>
              <span class="muted record-time">3 days ago</span>
            </nz-list-item>
          </nz-list>
        </nz-card>
      </nz-tab>
    </nz-tabs>

    <ng-template #tabOverviewTpl><span class="tab-full">Overview &amp; Phenology</span><span class="tab-short">Overview</span></ng-template>
    <ng-template #tabYieldTpl><span class="tab-full">Yield &amp; Biological Efficiency</span><span class="tab-short">Yield &amp; BE%</span></ng-template>
    <ng-template #tabRecordsTpl><span class="tab-full">Anomaly &amp; Event Records</span><span class="tab-short">Records</span></ng-template>

    <!-- New batch drawer -->
    <nz-drawer
      [nzVisible]="drawerOpen()"
      nzTitle="Register New Mushroom Batch"
      [nzWidth]="drawerWidth()"
      nzPlacement="right"
      (nzOnClose)="closeDrawer()"
    >
      <ng-container *nzDrawerContent>
        <form nz-form nzLayout="vertical" [formGroup]="batchForm" (ngSubmit)="submitBatch()">
          <nz-form-item>
            <nz-form-label nzRequired nzFor="code">Batch Code</nz-form-label>
            <nz-form-control nzErrorTip="Batch code is required">
              <input nz-input formControlName="code" id="code" placeholder="B2026-02" />
            </nz-form-control>
          </nz-form-item>
          <nz-form-item>
            <nz-form-label nzFor="strain">Strain</nz-form-label>
            <nz-form-control>
              <nz-select formControlName="strain" nzPlaceHolder="Select strain" [nzDropdownMatchSelectWidth]="false">
                @for (s of strains; track s) { <nz-option [nzValue]="s" [nzLabel]="s"></nz-option> }
              </nz-select>
            </nz-form-control>
          </nz-form-item>
          <nz-form-item>
            <nz-form-label nzFor="substrateComposition">Substrate Composition</nz-form-label>
            <nz-form-control>
              <textarea nz-input formControlName="substrateComposition" rows="3" placeholder="70% wheat straw, 30% sawdust"></textarea>
            </nz-form-control>
          </nz-form-item>
          <div nz-row [nzGutter]="12">
            <div nz-col [nzXs]="24" [nzSm]="12">
              <nz-form-item>
                <nz-form-label nzFor="substrateDryWeightKg">Dry Weight (kg)</nz-form-label>
                <nz-form-control>
                  <nz-input-number formControlName="substrateDryWeightKg" [nzMin]="0.1" [nzStep]="0.5" style="width:100%"></nz-input-number>
                </nz-form-control>
              </nz-form-item>
            </div>
            <div nz-col [nzXs]="24" [nzSm]="12">
              <nz-form-item>
                <nz-form-label nzFor="substrateMoisturePct">Moisture at Filling (%)</nz-form-label>
                <nz-form-control>
                  <nz-input-number formControlName="substrateMoisturePct" [nzMin]="0" [nzMax]="100" [nzStep]="1" style="width:100%"></nz-input-number>
                </nz-form-control>
              </nz-form-item>
            </div>
          </div>
          <nz-form-item>
            <nz-form-label nzFor="currentStage">Starting Stage</nz-form-label>
            <nz-form-control>
              <nz-select formControlName="currentStage" [nzDropdownMatchSelectWidth]="false">
                @for (s of stages; track s) { <nz-option [nzValue]="s" [nzLabel]="s"></nz-option> }
              </nz-select>
            </nz-form-control>
          </nz-form-item>
          <div class="drawer-actions">
            <button nz-button type="button" (click)="closeDrawer()">Cancel</button>
            <button nz-button nzType="primary" type="submit" [nzLoading]="submittingBatch()">
              <span nz-icon nzType="plus"></span> Create Batch
            </button>
          </div>
        </form>
      </ng-container>
    </nz-drawer>
  `,
  styles: [
    `
      .muted { color:#6b728a; font-size:13px; }
      .center { text-align:center; }
      .card-sub { color:#6b728a; font-size:13px; margin:0 0 12px; }
      .row-head { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; flex-wrap:wrap; }
      .batch-picker { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
      .batch-picker label { font-weight:600; color:#262571; font-size:13px; }
      .batch-select { min-width: 260px; }
      .stats-row { margin-bottom:16px; }
      .stat-box { background:#fff; border:1px solid #e6e8f2; border-radius:14px; padding:18px 20px; height:100%; }
      .stat-label { font-size:11px; font-weight:600; color:#6b728a; text-transform:uppercase; letter-spacing:.05em; margin-bottom:6px; display:flex; align-items:center; gap:6px; }
      .stat-value { font-size:clamp(21px, 5vw, 28px); font-weight:600; color:#262571; line-height:1.2; }
      .stat-value .unit { font-size:14px; color:#6b728a; margin-left:4px; }
      .stat-value.strain { font-size:20px; }
      .be { color:#3ea945; }
      .be-row { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
      .table-responsive { width:100%; overflow-x:auto; -webkit-overflow-scrolling:touch; }
      .record-main { flex:1 1 200px; margin-left:8px; min-width: 0; }
      .record-time { margin-left: auto; white-space: nowrap; }
      .drawer-actions { display:flex; gap:10px; justify-content:flex-end; margin-top:8px; flex-wrap:wrap; }
      .tab-short { display: none; }
      ::ng-deep .ant-list-item { flex-wrap: wrap; row-gap: 6px; }
      @media (max-width:767px){
        .tab-full { display: none; }
        .tab-short { display: inline; }
        .batch-picker { flex-direction: column; align-items: stretch; }
        .batch-select{ display:block; min-width:0; width:100%; }
        .row-head button{ width:100%; }
        .drawer-actions button{ flex: 1 1 140px; }
      }
    `,
  ],
})
export class BatchesComponent {
  protected readonly store = inject(TelemetryStore);
  private readonly api = inject(ApiService);
  private readonly fb = inject(FormBuilder);
  private readonly message = inject(NzMessageService);

  protected readonly stages = STAGES;
  protected readonly strains = STRAINS;

  activeTab = 0;
  readonly drawerOpen = signal(false);
  readonly submittingYield = signal(false);
  readonly submittingBatch = signal(false);
  readonly selectedBatchId = signal<string | null>(null);

  readonly currentBatch = computed(() => {
    const all = this.store.batches();
    if (!all.length) return this.store.activeBatch();
    const id = this.selectedBatchId();
    return all.find((b) => b.id === id) ?? all[0];
  });

  readonly yields = computed(() => this.currentBatch().yields ?? []);
  readonly totalYield = computed(() => this.yields().reduce((s, y) => s + Number(y.freshWeightKg || 0), 0));
  readonly bePct = computed(() => {
    const dry = this.currentBatch().substrateDryWeightKg;
    return dry > 0 ? (this.totalYield() / dry) * 100 : 0;
  });
  readonly bePercentCapped = computed(() => Math.min(100, Math.round(this.bePct())));

  readonly viewportWidth = signal(typeof window !== 'undefined' ? window.innerWidth : 1280);
  readonly drawerWidth = computed(() => Math.min(440, Math.round(this.viewportWidth() * 0.92)));

  @HostListener('window:resize')
  onResize(): void {
    this.viewportWidth.set(window.innerWidth);
  }

  readonly yieldForm = this.fb.group({
    flushNumber: this.fb.nonNullable.control(1, [Validators.required, Validators.min(1)]),
    freshWeightKg: this.fb.nonNullable.control<number | null>(null, [Validators.required, Validators.min(0.01)]),
  });

  readonly batchForm = this.fb.group({
    code: this.fb.nonNullable.control('B2026-02', [Validators.required]),
    strain: this.fb.nonNullable.control<string>('Oyster PoHu'),
    substrateComposition: this.fb.nonNullable.control('70% wheat straw, 30% sawdust'),
    substrateDryWeightKg: this.fb.nonNullable.control<number>(12, [Validators.required, Validators.min(0.1)]),
    substrateMoisturePct: this.fb.nonNullable.control<number>(62),
    currentStage: this.fb.nonNullable.control<string>('Pinning'),
  });

  openDrawer(): void { this.drawerOpen.set(true); }
  closeDrawer(): void { this.drawerOpen.set(false); }

  submitYield(): void {
    if (this.yieldForm.invalid) {
      this.yieldForm.markAllAsTouched();
      return;
    }
    const v = this.yieldForm.getRawValue();
    this.submittingYield.set(true);
    this.api
      .logYield({
        batchId: this.currentBatch().id,
        flushNumber: Number(v.flushNumber),
        freshWeightKg: Number(v.freshWeightKg),
      })
      .subscribe({
        next: (res) => {
          this.submittingYield.set(false);
          if (res.success) {
            this.message.success('Harvest recorded');
            this.yieldForm.patchValue({ flushNumber: Number(v.flushNumber) + 1, freshWeightKg: null });
            this.store.refreshBatches();
          } else {
            this.message.error(res.error ?? 'Could not save harvest');
          }
        },
        error: () => {
          this.submittingYield.set(false);
          this.message.error('Could not save harvest — is the API reachable?');
        },
      });
  }

  submitBatch(): void {
    if (this.batchForm.invalid) {
      this.batchForm.markAllAsTouched();
      return;
    }
    const v = this.batchForm.getRawValue();
    this.submittingBatch.set(true);
    this.api
      .createBatch({
        code: v.code,
        strain: v.strain,
        substrateComposition: v.substrateComposition,
        substrateDryWeightKg: Number(v.substrateDryWeightKg),
        substrateMoisturePct: Number(v.substrateMoisturePct),
        currentStage: v.currentStage,
      })
      .subscribe({
        next: (res) => {
          this.submittingBatch.set(false);
          if (res.success) {
            this.message.success(`Batch ${v.code} created`);
            this.closeDrawer();
            this.store.refreshBatches();
          } else {
            this.message.error(res.error ?? 'Could not create batch');
          }
        },
        error: () => {
          this.submittingBatch.set(false);
          this.message.error('Could not create batch — is the API reachable?');
        },
      });
  }
}
