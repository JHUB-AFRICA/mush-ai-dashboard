import { HttpErrorResponse } from '@angular/common/http';
import { computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withState,
} from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthUser } from '../models/auth.model';
import { ApiService } from './api.service';

export type AuthStatus = 'unknown' | 'checking' | 'authenticated' | 'anonymous';

interface AuthState {
  user: AuthUser | null;
  status: AuthStatus;
  authRequired: boolean;
  loading: boolean;
  error: string | null;
}

const initialState: AuthState = {
  user: null,
  status: 'unknown',
  authRequired: environment.authEnabled,
  loading: false,
  error: null,
};

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const apiError = (err.error as { error?: unknown } | null)?.error;
    // Friendly API errors (validation / credentials / duplicate account)
    if (typeof apiError === 'string' && apiError && err.status < 500) return apiError;
    // Network failure, proxy error or a non-JSON response (e.g. something
    // else answering on the API port): the API/database is not reachable.
    const unreachable =
      !err.status ||
      [502, 503, 504].includes(err.status) ||
      (typeof err.error === 'string' && err.error.trim().startsWith('<'));
    if (unreachable) {
      return 'Cannot reach the authentication server. Start the full stack with `npm run dev` at the repo root (builds + Prisma dev with its database), or run the API with DATABASE_URL set — then try again.';
    }
    if (err.status >= 500) {
      return 'The server hit an error saving your account. Check the API logs (database connection?) and try again.';
    }
  }
  return fallback;
}

/**
 * Authentication state, managed with an NgRx SignalStore.
 *
 * The session itself lives in an HttpOnly cookie issued by the API
 * (POST /api/auth/*) — the frontend never sees or stores a token.
 * On startup `checkSession()` restores the user from GET /api/auth/me.
 */
export const AuthStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withComputed(({ user, status, authRequired }) => ({
    isAuthenticated: computed(() => status() === 'authenticated' && user() !== null),
    isAuthRequired: computed(() => environment.authEnabled || authRequired()),
    userInitials: computed(() => {
      const name = user()?.name?.trim();
      if (!name) return '';
      return name
        .split(/\s+/)
        .map((part) => part[0])
        .slice(0, 2)
        .join('')
        .toUpperCase();
    }),
  })),
  withMethods(
    (
      store,
      api = inject(ApiService),
      router = inject(Router),
    ) => ({
      /** Restore the session from the HttpOnly cookie and sync server AUTH_REQUIRED. */
      async checkSession(): Promise<void> {
        if (store.status() === 'authenticated' || store.status() === 'checking') return;
        patchState(store, { status: 'checking' });
        try {
          const res = await firstValueFrom(api.me());
          patchState(store, {
            user: res.user,
            status: 'authenticated',
            authRequired: res.authRequired ?? environment.authEnabled,
            error: null,
          });
        } catch (err) {
          const body = err instanceof HttpErrorResponse ? (err.error as { authRequired?: unknown } | null) : null;
          const serverRequired = typeof body?.authRequired === 'boolean' ? body.authRequired : environment.authEnabled;
          patchState(store, { user: null, status: 'anonymous', authRequired: serverRequired });
        }
      },

      async login(email: string, password: string): Promise<boolean> {
        if (store.loading()) return false;
        patchState(store, { loading: true, error: null });
        try {
          const res = await firstValueFrom(api.login({ email, password }));
          patchState(store, { user: res.user, status: 'authenticated', loading: false, error: null });
          return true;
        } catch (err) {
          patchState(store, {
            user: null,
            status: 'anonymous',
            loading: false,
            error: errorMessage(err, 'Could not log in. Please try again.'),
          });
          return false;
        }
      },

      async register(name: string, email: string, password: string): Promise<boolean> {
        if (store.loading()) return false;
        patchState(store, { loading: true, error: null });
        try {
          const res = await firstValueFrom(api.register({ name, email, password }));
          patchState(store, { user: res.user, status: 'authenticated', loading: false, error: null });
          return true;
        } catch (err) {
          patchState(store, {
            user: null,
            status: 'anonymous',
            loading: false,
            error: errorMessage(err, 'Could not create your account. Please try again.'),
          });
          return false;
        }
      },

      async logout(): Promise<void> {
        try {
          await firstValueFrom(api.logout());
        } catch {
          // Server-side session cleanup is best-effort; always clear locally.
        }
        patchState(store, { user: null, status: 'anonymous', loading: false, error: null });
        await router.navigate(['/login']);
      },

      clearError(): void {
        patchState(store, { error: null });
      },
    }),
  ),
  withHooks((store) => ({
    onInit(): void {
      void store.checkSession();
    },
  })),
);
