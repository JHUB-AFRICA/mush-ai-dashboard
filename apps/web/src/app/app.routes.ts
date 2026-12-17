import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/auth/login.component').then((m) => m.LoginComponent),
    canActivate: [guestGuard],
    title: 'Log in · Smart Mushroom Farm',
  },
  {
    path: 'register',
    loadComponent: () => import('./pages/auth/register.component').then((m) => m.RegisterComponent),
    canActivate: [guestGuard],
    title: 'Create account · Smart Mushroom Farm',
  },
  {
    path: '',
    loadComponent: () => import('./layout/layout.component').then((m) => m.LayoutComponent),
    canActivate: [authGuard],
    children: [
      { path: '', redirectTo: 'overview', pathMatch: 'full' },
      {
        path: 'overview',
        loadComponent: () =>
          import('./pages/overview/overview.component').then((m) => m.OverviewComponent),
        title: 'Overview · Smart Mushroom Farm',
      },
      {
        path: 'monitoring',
        loadComponent: () =>
          import('./pages/monitoring/monitoring.component').then((m) => m.MonitoringComponent),
        title: 'Live Monitoring · Smart Mushroom Farm',
      },
      {
        path: 'cameras',
        loadComponent: () =>
          import('./pages/cameras/cameras.component').then((m) => m.CamerasComponent),
        title: 'Cameras · Smart Mushroom Farm',
      },
      {
        path: 'batches',
        loadComponent: () =>
          import('./pages/batches/batches.component').then((m) => m.BatchesComponent),
        title: 'Batches · Smart Mushroom Farm',
      },
      {
        path: 'graphs',
        loadComponent: () =>
          import('./pages/graphs/graphs.component').then((m) => m.GraphsComponent),
        title: 'Graphs & Export · Smart Mushroom Farm',
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./pages/settings/settings.component').then((m) => m.SettingsComponent),
        title: 'Settings · Smart Mushroom Farm',
      },
      { path: '**', redirectTo: 'overview' },
    ],
  },
  { path: '**', redirectTo: '' },
];
