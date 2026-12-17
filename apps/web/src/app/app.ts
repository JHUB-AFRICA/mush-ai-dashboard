import { Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NzSpinModule } from 'ng-zorro-antd/spin';
import { AuthStore } from './core/services/auth.store';

/**
 * Root component: restores the session (via AuthStore.onInit) and shows a
 * brief brand splash while the initial /api/auth/me check is in flight,
 * so unauthenticated users never see a flash of the dashboard.
 */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, NzSpinModule],
  template: `
    @if (checking()) {
      <div class="splash">
        <span class="logo-dots" aria-hidden="true">
          <span class="d navy"></span><span class="d blue"></span><span class="d red"></span><span class="d green"></span>
        </span>
        <div class="splash-title">Smart Mushroom Farm</div>
        <nz-spin nzSimple></nz-spin>
      </div>
    } @else {
      <router-outlet></router-outlet>
    }
  `,
  styles: [
    `
      .splash {
        min-height: 100dvh;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        background: linear-gradient(135deg, #1b1a52 0%, #262571 52%, #2a4695 100%);
      }
      .logo-dots {
        display: inline-flex;
        gap: 5px;
      }
      .d {
        width: 11px;
        height: 11px;
        border-radius: 50%;
        display: inline-block;
      }
      .d.navy {
        background: #8f8dd8;
      }
      .d.blue {
        background: #5b7fd4;
      }
      .d.red {
        background: #e6292a;
      }
      .d.green {
        background: #3ea945;
      }
      .splash-title {
        color: #fff;
        font-weight: 700;
        font-size: 17px;
      }
    `,
  ],
})
export class App {
  private readonly authStore = inject(AuthStore);

  protected readonly checking = computed(
    () => this.authStore.status() === 'unknown' || this.authStore.status() === 'checking',
  );
}
