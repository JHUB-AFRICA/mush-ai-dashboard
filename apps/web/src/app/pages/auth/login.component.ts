import { Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzFormModule } from 'ng-zorro-antd/form';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { AuthStore } from '../../core/services/auth.store';
import { AuthLayoutComponent } from '../../shared/auth-layout.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    NzAlertModule,
    NzButtonModule,
    NzFormModule,
    NzIconModule,
    NzInputModule,
    AuthLayoutComponent,
  ],
  template: `
    <app-auth-layout title="Welcome back" subtitle="Log in to your Mush-AI farm dashboard.">
      @if (authStore.error()) {
        <nz-alert
          nzType="error"
          nzShowIcon
          nzCloseable
          [nzMessage]="authStore.error()!"
          (nzOnClose)="authStore.clearError()"
          class="auth-error"
        ></nz-alert>
      }

      <form nz-form nzLayout="vertical" [formGroup]="form" (ngSubmit)="submit()">
        <nz-form-item>
          <nz-form-label nzRequired nzFor="email">Email address</nz-form-label>
          <nz-form-control nzErrorTip="Please enter a valid email address">
            <nz-input-wrapper>
              <span nz-icon nzType="mail" nzInputPrefix></span>
              <input
                id="email"
                nz-input
                type="email"
                formControlName="email"
                placeholder="you@example.com"
                autocomplete="email"
                inputmode="email"
              />
            </nz-input-wrapper>
          </nz-form-control>
        </nz-form-item>

        <nz-form-item>
          <nz-form-label nzRequired nzFor="password">Password</nz-form-label>
          <nz-form-control nzErrorTip="Please enter your password">
            <nz-input-wrapper>
              <span nz-icon nzType="lock" nzInputPrefix></span>
              <input
                id="password"
                nz-input
                type="password"
                nz-input-password
                formControlName="password"
                placeholder="Your password"
                autocomplete="current-password"
              />
            </nz-input-wrapper>
          </nz-form-control>
        </nz-form-item>

        <button nz-button nzType="primary" nzBlock nzSize="large" type="submit" [nzLoading]="authStore.loading()">
          Log in
        </button>
      </form>

      <p class="auth-switch">
        New to Mush-AI?
        <a routerLink="/register" [queryParams]="returnUrl ? { returnUrl } : {}">Create an account</a>
      </p>
    </app-auth-layout>
  `,
  styles: [
    `
      .auth-error {
        margin-bottom: 16px;
      }
      .auth-switch {
        margin: 18px 0 0;
        text-align: center;
        color: #6b728a;
        font-size: 14px;
      }
      .auth-switch a {
        color: #262571;
        font-weight: 600;
      }
    `,
  ],
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly authStore = inject(AuthStore);

  readonly returnUrl: string | null = (() => {
    const url = this.route.snapshot.queryParamMap.get('returnUrl');
    return url && url.startsWith('/') && !url.startsWith('//') ? url : null;
  })();

  readonly form = this.fb.group({
    email: this.fb.nonNullable.control('', [Validators.required, Validators.email]),
    password: this.fb.nonNullable.control('', [Validators.required]),
  });

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { email, password } = this.form.getRawValue();
    const ok = await this.authStore.login(email.trim(), password);
    if (ok) await this.router.navigateByUrl(this.returnUrl ?? '/overview');
  }
}
