import { Component, inject } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzFormModule } from 'ng-zorro-antd/form';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { AuthStore } from '../../core/services/auth.store';
import { AuthLayoutComponent } from '../../shared/auth-layout.component';

const passwordMismatch: ValidatorFn = (group: AbstractControl): ValidationErrors | null => {
  const password = group.get('password')?.value;
  const confirm = group.get('confirmPassword')?.value;
  return password && confirm && password !== confirm ? { passwordMismatch: true } : null;
};

@Component({
  selector: 'app-register',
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
    <app-auth-layout title="Create your account" subtitle="Register to monitor your mushroom farm in real time.">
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
          <nz-form-label nzRequired nzFor="name">Full name</nz-form-label>
          <nz-form-control nzErrorTip="Please enter your name (at least 2 characters)">
            <nz-input-wrapper>
              <span nz-icon nzType="user" nzInputPrefix></span>
              <input
                id="name"
                nz-input
                formControlName="name"
                placeholder="e.g. Caroline Mwangi"
                autocomplete="name"
              />
            </nz-input-wrapper>
          </nz-form-control>
        </nz-form-item>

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
          <nz-form-control nzErrorTip="Password must be at least 8 characters">
            <nz-input-wrapper>
              <span nz-icon nzType="lock" nzInputPrefix></span>
              <input
                id="password"
                nz-input
                type="password"
                nz-input-password
                formControlName="password"
                placeholder="At least 8 characters"
                autocomplete="new-password"
              />
            </nz-input-wrapper>
          </nz-form-control>
        </nz-form-item>

        <nz-form-item>
          <nz-form-label nzRequired nzFor="confirmPassword">Confirm password</nz-form-label>
          <nz-form-control>
            <nz-input-wrapper>
              <span nz-icon nzType="lock" nzInputPrefix></span>
              <input
                id="confirmPassword"
                nz-input
                type="password"
                nz-input-password
                formControlName="confirmPassword"
                placeholder="Repeat your password"
                autocomplete="new-password"
              />
            </nz-input-wrapper>
          </nz-form-control>
          @if (showMismatch()) {
            <div class="field-error">Passwords do not match</div>
          }
        </nz-form-item>

        <button nz-button nzType="primary" nzBlock nzSize="large" type="submit" [nzLoading]="authStore.loading()">
          Create account
        </button>

        <p class="auth-hint">You'll be logged in automatically once your account is created.</p>
      </form>

      <p class="auth-switch">
        Already have an account?
        <a routerLink="/login" [queryParams]="returnUrl ? { returnUrl } : {}">Log in</a>
      </p>
    </app-auth-layout>
  `,
  styles: [
    `
      .auth-error {
        margin-bottom: 16px;
      }
      .field-error {
        color: #e6292a;
        font-size: 13px;
        margin-top: 4px;
      }
      .auth-hint {
        margin: 12px 0 0;
        text-align: center;
        color: #6b728a;
        font-size: 12px;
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
export class RegisterComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly authStore = inject(AuthStore);

  readonly returnUrl: string | null = (() => {
    const url = this.route.snapshot.queryParamMap.get('returnUrl');
    return url && url.startsWith('/') && !url.startsWith('//') ? url : null;
  })();

  readonly form = this.fb.group(
    {
      name: this.fb.nonNullable.control('', [Validators.required, Validators.minLength(2)]),
      email: this.fb.nonNullable.control('', [Validators.required, Validators.email]),
      password: this.fb.nonNullable.control('', [Validators.required, Validators.minLength(8)]),
      confirmPassword: this.fb.nonNullable.control('', [Validators.required]),
    },
    { validators: passwordMismatch },
  );

  showMismatch(): boolean {
    return this.form.hasError('passwordMismatch') && !!this.form.get('confirmPassword')?.touched;
  }

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { name, email, password } = this.form.getRawValue();
    const ok = await this.authStore.register(name.trim(), email.trim(), password);
    if (ok) await this.router.navigateByUrl(this.returnUrl ?? '/overview');
  }
}
