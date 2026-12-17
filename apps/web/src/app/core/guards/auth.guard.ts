import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, firstValueFrom, take } from 'rxjs';
import { environment } from '../../../environments/environment';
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

/** Dashboard routes: require a logged-in user, else redirect to /login.
 *  Temporarily bypassed while environment.authEnabled is false. */
export const authGuard: CanActivateFn = async (_route, state) => {
  if (!environment.authEnabled) return true;
  const store = inject(AuthStore);
  const router = inject(Router);
  await whenSessionSettled(store);
  return store.isAuthenticated()
    ? true
    : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** Login/register routes: already-authenticated users go to the dashboard.
 *  Temporarily bypassed while environment.authEnabled is false. */
export const guestGuard: CanActivateFn = async () => {
  if (!environment.authEnabled) return true;
  const store = inject(AuthStore);
  const router = inject(Router);
  await whenSessionSettled(store);
  return store.isAuthenticated() ? router.createUrlTree(['/overview']) : true;
};
