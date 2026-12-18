import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, firstValueFrom, take } from 'rxjs';
import { AuthStore } from '../services/auth.store';

/** Resolves once the initial session check has settled. */
async function whenSessionSettled(store: InstanceType<typeof AuthStore>): Promise<void> {
  await firstValueFrom(
    toObservable(store.status).pipe(
      filter((s) => s === 'authenticated' || s === 'anonymous'),
      take(1),
    ),
    { defaultValue: 'anonymous' as const },
  );
}

/** Dashboard routes: require a logged-in user when auth is enabled (via API AUTH_REQUIRED or environment.authEnabled). */
export const authGuard: CanActivateFn = async (_route, state) => {
  const store = inject(AuthStore);
  const router = inject(Router);
  await whenSessionSettled(store);
  if (!store.isAuthRequired()) return true;
  return store.isAuthenticated()
    ? true
    : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** Login/register routes: already-authenticated users go to the dashboard when auth is enabled. */
export const guestGuard: CanActivateFn = async () => {
  const store = inject(AuthStore);
  const router = inject(Router);
  await whenSessionSettled(store);
  if (!store.isAuthRequired()) return true;
  return store.isAuthenticated() ? router.createUrlTree(['/overview']) : true;
};
