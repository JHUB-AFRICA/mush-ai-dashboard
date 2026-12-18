import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, DestroyRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NzAvatarModule } from 'ng-zorro-antd/avatar';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzDropdownModule } from 'ng-zorro-antd/dropdown';
import { NzDrawerModule } from 'ng-zorro-antd/drawer';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzLayoutModule } from 'ng-zorro-antd/layout';
import { NzMenuModule } from 'ng-zorro-antd/menu';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { filter } from 'rxjs';
import { formatAge } from '../core/models/telemetry.model';
import { AuthStore } from '../core/services/auth.store';
import { TelemetryStore } from '../core/services/telemetry.store';

interface NavItem {
  path: string;
  label: string;
  icon: string;
}

const NAV: NavItem[] = [
  { path: '/overview', label: 'Overview', icon: 'dashboard' },
  { path: '/monitoring', label: 'Live Monitoring', icon: 'radar-chart' },
  { path: '/cameras', label: 'Cameras', icon: 'video-camera' },
  { path: '/batches', label: 'Batches', icon: 'experiment' },
  { path: '/graphs', label: 'Graphs & Export', icon: 'line-chart' },
  { path: '/settings', label: 'Settings', icon: 'setting' },
];

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    NzAvatarModule,
    NzButtonModule,
    NzDropdownModule,
    NzDrawerModule,
    NzIconModule,
    NzLayoutModule,
    NzMenuModule,
    NzTagModule,
  ],
  template: `
    <nz-layout class="app-layout">
      <!-- Desktop / tablet sider -->
      @if (!isMobile()) {
        <nz-sider
          class="sider"
          [nzWidth]="232"
          [nzCollapsedWidth]="72"
          [nzCollapsible]="true"
          [(nzCollapsed)]="siderCollapsed"
          [nzTrigger]="null"
          [nzTheme]="'dark'"
        >
          <div class="logo" [class.collapsed]="effectiveCollapsed()">
            <div class="logo-dots" aria-hidden="true">
              <span class="d navy"></span><span class="d blue"></span><span class="d red"></span><span class="d green"></span>
            </div>
            @if (!effectiveCollapsed()) {
              <div class="logo-text">
                <div class="logo-title">JHUB <span>AFRICA</span></div>
                <div class="logo-sub">Smart Mushroom Farm</div>
              </div>
            }
          </div>
          <ul nz-menu nzMode="inline" nzTheme="dark" class="side-menu" [nzInlineCollapsed]="effectiveCollapsed()">
            @for (item of nav; track item.path) {
              <li nz-menu-item [nzSelected]="isActive(item.path)">
                <a [routerLink]="item.path" routerLinkActive="active-link" (click)="closeMobileNav()">
                  <span nz-icon [nzType]="item.icon"></span>
                  @if (!effectiveCollapsed()) { <span>{{ item.label }}</span> }
                </a>
              </li>
            }
          </ul>
          @if (!effectiveCollapsed()) {
            <div class="sider-footer">
              <div class="sider-live">
                <span class="dot" [class]="store.isLive() ? 'dot-ok' : 'dot-offline'"></span>
                <span>{{ store.isLive() ? 'Edge node live' : 'Edge node offline' }}</span>
              </div>
              <div class="sider-sync">Last sync: {{ formatAge(store.health()?.ageSeconds) }}</div>
            </div>
          }
        </nz-sider>
      }

      <nz-layout>
        <nz-header class="header">
          <button
            nz-button
            nzType="text"
            class="icon-btn"
            (click)="toggleSiderOrDrawer()"
            [attr.aria-label]="isMobile() ? 'Open navigation' : 'Toggle sidebar'"
          >
            <span nz-icon [nzType]="isMobile() ? 'menu' : siderCollapsed() ? 'menu-unfold' : 'menu-fold'"></span>
          </button>

          <div class="header-brand">
            <span class="brand-mark" aria-hidden="true"><span class="d navy"></span><span class="d blue"></span><span class="d red"></span><span class="d green"></span></span>
            <div class="brand-text">
              <div class="brand-title">Smart Mushroom Farm</div>
              <div class="brand-sub">JHUB Africa · JKUAT Smart Farm Zone</div>
            </div>
          </div>

          <div class="header-actions">
            <nz-tag [nzColor]="store.isLive() ? 'success' : 'default'" class="live-tag">
              <span nz-icon [nzType]="store.isLive() ? 'wifi' : 'disconnect'"></span>
              <span class="hide-sm">{{ store.isLive() ? 'LIVE' : 'OFFLINE' }}</span>
            </nz-tag>
            <span class="sync-text hide-md">{{ formatAge(store.health()?.ageSeconds) }}</span>
            <button nz-button nzType="primary" nzShape="round" class="refresh-btn" (click)="store.refresh()" aria-label="Refresh data">
              <span nz-icon nzType="reload"></span><span class="hide-sm">Refresh</span>
            </button>

            @if (authStore.isAuthenticated()) {
              <button
                nz-button
                nzType="text"
                nz-dropdown
                [nzDropdownMenu]="userMenu"
                class="user-btn"
                aria-label="Account menu"
              >
                <nz-avatar [nzText]="authStore.userInitials()" nzSize="small" class="user-avatar"></nz-avatar>
                <span class="user-name">{{ authStore.user()?.name }}</span>
                <span nz-icon nzType="down" class="user-caret"></span>
              </button>
              <nz-dropdown-menu #userMenu="nzDropdownMenu">
                <ul nz-menu>
                  <li nz-menu-item nzDisabled>
                    <span nz-icon nzType="user"></span> {{ authStore.user()?.email }}
                  </li>
                  <li nz-menu-divider></li>
                  <li nz-menu-item (click)="authStore.logout()">
                    <span nz-icon nzType="logout"></span> Log out
                  </li>
                </ul>
              </nz-dropdown-menu>
            }
          </div>
        </nz-header>

        <nz-content class="content" [class.with-bottom-nav]="isMobile()">
          <router-outlet></router-outlet>
          <div class="footer muted">JHUB Africa · Innovations for Transformation · Mush-AI Dashboard</div>
        </nz-content>
      </nz-layout>
    </nz-layout>

    <!-- Mobile drawer nav -->
    <nz-drawer
      [nzVisible]="mobileNavOpen()"
      nzPlacement="left"
      nzTitle="Smart Mushroom Farm"
      [nzWidth]="drawerWidth()"
      (nzOnClose)="closeMobileNav()"
    >
      <ng-container *nzDrawerContent>
        <ul nz-menu nzMode="inline" class="drawer-menu">
          @for (item of nav; track item.path) {
            <li nz-menu-item [nzSelected]="isActive(item.path)">
              <a [routerLink]="item.path" routerLinkActive="active-link" (click)="closeMobileNav()">
                <span nz-icon [nzType]="item.icon"></span><span>{{ item.label }}</span>
              </a>
            </li>
          }
        </ul>
        <div class="drawer-foot muted">
          <span class="dot" [class]="store.isLive() ? 'dot-ok' : 'dot-offline'"></span>
          {{ store.isLive() ? 'Edge node live' : 'Edge node offline' }} · {{ formatAge(store.health()?.ageSeconds) }}
        </div>
      </ng-container>
    </nz-drawer>

    <!-- Mobile bottom tab bar (tablet/desktop use the sider) -->
    @if (isMobile()) {
      <nav class="bottom-nav" aria-label="Primary">
        @for (item of bottomNav(); track item.path) {
          <a
            [routerLink]="item.path"
            routerLinkActive="bottom-active"
            class="bottom-item"
            [attr.aria-label]="item.label"
          >
            <span nz-icon [nzType]="item.icon" class="bottom-icon"></span>
            <span class="bottom-label">{{ item.shortLabel }}</span>
          </a>
        }
      </nav>
    }
  `,
  styles: [
    `
      .app-layout { min-height: 100vh; }
      .sider { background: #1b1a52 !important; }
      .sider ::ng-deep .ant-layout-sider-trigger { background: #141338; }
      .logo {
        display: flex; align-items: center; gap: 10px;
        padding: 18px 16px 14px; min-height: 64px;
      }
      .logo.collapsed { justify-content: center; padding-left: 0; padding-right: 0; }
      .logo-dots, .brand-mark { display: inline-flex; gap: 4px; flex: none; }
      .d { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
      .d.navy { background: #4f4dc4; }
      .d.blue { background: #2a4695; box-shadow: inset 0 0 0 1px rgba(255,255,255,.35); }
      .d.red { background: #e6292a; }
      .d.green { background: #3ea945; }
      .logo-title { color: #fff; font-weight: 800; font-size: 17px; letter-spacing: .02em; line-height: 1.1; }
      .logo-title span { color: #9fb3e8; }
      .logo-sub { color: rgba(255,255,255,.62); font-size: 11px; }
      .side-menu { background: transparent !important; border-right: none !important; padding: 4px 8px; }
      .side-menu ::ng-deep .ant-menu-item { border-radius: 10px; margin: 2px 0; color: rgba(255,255,255,.78); }
      .side-menu ::ng-deep .ant-menu-item-selected { background: #262571 !important; color: #fff !important; }
      .side-menu ::ng-deep .ant-menu-item-active { background: rgba(255,255,255,.08) !important; color:#fff !important; }
      .side-menu a.active-link { color: #fff; font-weight: 600; }
      .sider-footer { padding: 14px 18px; color: rgba(255,255,255,.65); font-size: 12px; border-top: 1px solid rgba(255,255,255,.12); margin-top: 12px; }
      .sider-live { display:flex; align-items:center; gap:8px; color:#fff; font-weight:600; font-size:13px; margin-bottom:4px; }
      .sider-sync { margin-left: 16px; }

      .dot { display:inline-block; width:8px; height:8px; border-radius:50%; flex:none; }
      .dot-ok { background:#3ea945; }
      .dot-offline { background:#c7bfa9; }

      .header {
        position: sticky; top: 0; z-index: 20;
        height: 64px; line-height: 64px;
        background: rgba(255,255,255,.96);
        border-bottom: 1px solid #e6e8f2;
        padding: 0 20px;
        display: flex; align-items: center; gap: 12px;
        backdrop-filter: blur(8px);
      }
      .icon-btn { font-size: 18px; color: #262571; flex: none; }
      .header-brand { display:flex; align-items:center; gap:10px; min-width: 0; flex: 1; }
      .brand-title { font-weight: 700; color: #262571; font-size: 16px; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .brand-sub { color:#6b728a; font-size:11px; line-height:1.2; white-space: nowrap; overflow:hidden; text-overflow:ellipsis; }
      .header-actions { display:flex; align-items:center; gap:10px; margin-left:auto; flex:none; }
      .live-tag { font-weight:700; }
      .sync-text { font-size:12px; color:#6b728a; white-space:nowrap; }
      .refresh-btn { display:inline-flex; align-items:center; gap:6px; }
      .user-btn { display:inline-flex; align-items:center; gap:8px; height:40px; padding:0 8px; }
      .user-btn:hover { background:#f0f0fa; }
      .user-avatar { background:#262571; color:#fff; font-weight:700; flex:none; }
      .user-name { font-weight:600; color:#262571; max-width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .user-caret { font-size:11px; color:#6b728a; }

      .content { padding: 22px; max-width: 1280px; width: 100%; margin: 0 auto; }
      .content.with-bottom-nav { padding-bottom: calc(84px + env(safe-area-inset-bottom)); }
      .footer { text-align:center; margin-top: 28px; font-size: 12px; }
      .muted { color:#6b728a; }

      .drawer-menu { border-right: none !important; }
      .drawer-foot { margin-top: 20px; display:flex; align-items:center; gap:8px; font-size:13px; }

      .bottom-nav {
        position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
        display: flex; background: #fff; border-top: 1px solid #e6e8f2;
        padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
        box-shadow: 0 -4px 16px rgba(31,36,64,.06);
      }
      .bottom-item {
        flex: 1; display:flex; flex-direction:column; align-items:center; gap:2px;
        color:#6b728a; font-size:10px; font-weight:600; padding: 6px 2px; border-radius:10px;
        text-decoration: none; min-height: 54px; justify-content:center; min-width: 0;
      }
      .bottom-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
      .bottom-icon { font-size: 20px; }
      .bottom-active { color:#262571; background:#f0f0fa; }

      @media (max-width: 1023px) {
        .content { padding: 16px; }
        /* tablet: hide the "last sync" text, keep icon actions */
        .sync-text { display: none; }
      }
      @media (max-width: 767px) {
        .header { padding: 0 10px; height: 58px; gap: 8px; }
        .brand-sub { display: none; }
        .brand-title { font-size: 14px; }
        .hide-sm { display: none !important; }
        .user-name { display: none; }
        .content { padding: 14px 12px; }
      }
      @media (max-width: 400px) {
        .brand-mark { display: none; }
      }
    `,
  ],
})
export class LayoutComponent {
  protected readonly store = inject(TelemetryStore);
  protected readonly authStore = inject(AuthStore);
  protected readonly formatAge = formatAge;
  protected readonly nav = NAV;

  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly breakpointObserver = inject(BreakpointObserver);

  readonly siderCollapsed = signal(false);
  readonly mobileNavOpen = signal(false);
  readonly isMobile = signal(false);
  readonly isTablet = signal(false);
  readonly currentRoute = signal('/overview');
  readonly viewportWidth = signal(typeof window !== 'undefined' ? window.innerWidth : 1280);

  // Device classes: mobile <768 (drawer + bottom bar), tablet 768-1023
  // (collapsed icon sider, no bottom bar), desktop >=1024 (full sider).
  readonly effectiveCollapsed = computed(() => this.siderCollapsed());

  readonly drawerWidth = computed(() => Math.min(320, Math.round(this.viewportWidth() * 0.85)));

  readonly bottomNav = computed(() => [
    { path: '/overview', label: 'Overview', icon: 'dashboard', shortLabel: 'Home' },
    { path: '/monitoring', label: 'Live', icon: 'radar-chart', shortLabel: 'Live' },
    { path: '/cameras', label: 'Cameras', icon: 'video-camera', shortLabel: 'Cams' },
    { path: '/batches', label: 'Batches', icon: 'experiment', shortLabel: 'Batches' },
    { path: '/graphs', label: 'Graphs', icon: 'line-chart', shortLabel: 'Graphs' },
    { path: '/settings', label: 'Settings', icon: 'setting', shortLabel: 'Settings' },
  ]);

  constructor() {
    // Close drawer on navigation (safety net if a link is activated via keyboard)
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe((e) => {
        this.currentRoute.set(e.urlAfterRedirects);
        this.mobileNavOpen.set(false);
      });

    this.breakpointObserver
      .observe('(max-width: 767.98px)')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((s) => this.isMobile.set(s.matches));

    this.breakpointObserver
      .observe('(min-width: 768px) and (max-width: 1023.98px)')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((s) => {
        this.isTablet.set(s.matches);
        // Tablets start with a collapsed icon sider; the header toggle can expand it.
        if (s.matches) this.siderCollapsed.set(true);
      });
  }

  isActive(path: string): boolean {
    return this.currentRoute() === path;
  }

  toggleSiderOrDrawer(): void {
    if (this.isMobile()) {
      this.mobileNavOpen.set(true);
    } else {
      this.siderCollapsed.update((v) => !v);
    }
  }

  closeMobileNav(): void {
    this.mobileNavOpen.set(false);
  }

  @HostListener('window:resize')
  onResize(): void {
    this.viewportWidth.set(window.innerWidth);
  }
}
