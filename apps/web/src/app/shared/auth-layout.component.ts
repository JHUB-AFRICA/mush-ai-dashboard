import { Component, input } from '@angular/core';
import { NzCardModule } from 'ng-zorro-antd/card';
import { NzIconModule } from 'ng-zorro-antd/icon';

/**
 * Auth page shell: immersive mushroom-house photo panel with animated IoT
 * sensor nodes on the left (top banner on mobile/tablet), and the login /
 * register form card on the right. The form itself is projected by the
 * page component.
 */
@Component({
  selector: 'app-auth-layout',
  standalone: true,
  imports: [NzCardModule, NzIconModule],
  template: `
    <div class="auth-page">
      <!-- Visual panel: mushroom house + IoT sensor overlay -->
      <section class="visual" aria-label="Inside the smart mushroom house">
        <img
          class="visual-img"
          src="/assets/mushroom_hero.jpg"
          alt="Fresh white mushrooms harvested from the smart mushroom house"
          fetchpriority="high"
        />
        <div class="visual-overlay" aria-hidden="true"></div>

        <svg class="sensor-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polyline points="24,30 52,18 78,34 62,54" />
        </svg>

        <div class="sensor-node node-temp" aria-hidden="true">
          <span class="node-label"><span nz-icon nzType="fire"></span>Temp probe</span>
          <span class="node-dot dot-temp"></span>
        </div>
        <div class="sensor-node node-co2" aria-hidden="true">
          <span class="node-label"><span nz-icon nzType="sound"></span>CO₂ sensor</span>
          <span class="node-dot dot-co2"></span>
        </div>
        <div class="sensor-node node-humidity" aria-hidden="true">
          <span class="node-label"><span nz-icon nzType="cloud"></span>Humidity</span>
          <span class="node-dot dot-humidity"></span>
        </div>
        <div class="sensor-node node-moisture" aria-hidden="true">
          <span class="node-label"><span nz-icon nzType="experiment"></span>Moisture FDR</span>
          <span class="node-dot dot-moisture"></span>
        </div>

        <div class="visual-copy">
          <div class="eyebrow">
            <span class="logo-dots" aria-hidden="true">
              <span class="d navy"></span><span class="d blue"></span><span class="d red"></span><span class="d green"></span>
            </span>
            JHUB AFRICA · SMART MUSHROOM HOUSE
          </div>
          <h2>From sensor to harvest.</h2>
          <p>
            IoT probes across the mushroom house stream temperature, humidity, CO₂, light and substrate
            moisture to your dashboard every 5 seconds — so every flush grows in the perfect climate.
          </p>

          <ul class="stat-chips">
            <li class="stat-chip">
              <span class="chip-top chip-red"><span nz-icon nzType="fire"></span>Temperature</span>
              <span class="chip-value mono">20–24 °C</span>
            </li>
            <li class="stat-chip">
              <span class="chip-top chip-blue"><span nz-icon nzType="cloud"></span>Humidity</span>
              <span class="chip-value mono">85–95 %</span>
            </li>
            <li class="stat-chip">
              <span class="chip-top chip-amber"><span nz-icon nzType="sound"></span>CO₂ level</span>
              <span class="chip-value mono">&lt; 800 ppm</span>
            </li>
            <li class="stat-chip">
              <span class="chip-top chip-green"><span nz-icon nzType="experiment"></span>Moisture</span>
              <span class="chip-value mono">55–70 %</span>
            </li>
          </ul>

          <p class="visual-note">
            <span class="live-dot" aria-hidden="true"></span>
            Arduino sensors + Raspberry Pi edge node · JKUAT Smart Farm Zone
          </p>
        </div>
      </section>

      <!-- Form panel -->
      <section class="form-panel">
        <div class="form-inner">
          <div class="form-brand">
            <span class="logo-dots" aria-hidden="true">
              <span class="d navy-dark"></span><span class="d blue-dark"></span><span class="d red"></span><span class="d green"></span>
            </span>
            <span class="form-brand-name">JHUB <span>AFRICA</span></span>
          </div>

          <nz-card class="auth-card" [nzBordered]="true">
            <h1 class="auth-title">{{ title() }}</h1>
            <p class="auth-subtitle">{{ subtitle() }}</p>
            <ng-content></ng-content>
          </nz-card>

          <p class="auth-foot">JHUB Africa · Innovations for Transformation</p>
        </div>
      </section>
    </div>
  `,
  styles: [
    `
      .auth-page {
        display: grid;
        grid-template-columns: 1.15fr 1fr;
        min-height: 100dvh;
        background: #f5f7fb;
      }

      /* ---------- Visual panel ---------- */
      .visual {
        position: relative;
        overflow: hidden;
        min-height: 100dvh;
        background: #1b1a52;
        color: #fff;
      }
      .visual-img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center;
      }
      .visual-overlay {
        position: absolute;
        inset: 0;
        background:
          linear-gradient(180deg, rgba(27, 26, 82, 0.42) 0%, rgba(27, 26, 82, 0.08) 38%, rgba(27, 26, 82, 0.88) 100%),
          linear-gradient(90deg, rgba(38, 37, 113, 0.38) 0%, rgba(38, 37, 113, 0) 55%);
      }

      .sensor-links {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        z-index: 1;
      }
      .sensor-links polyline {
        fill: none;
        stroke: rgba(255, 255, 255, 0.45);
        stroke-width: 1.2;
        stroke-dasharray: 2.2 2.2;
        vector-effect: non-scaling-stroke;
        animation: march 1.4s linear infinite;
      }
      @keyframes march {
        to {
          stroke-dashoffset: -8.8;
        }
      }

      .sensor-node {
        position: absolute;
        z-index: 2;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 7px;
        transform: translate(-50%, -50%);
      }
      .node-temp {
        left: 24%;
        top: 30%;
      }
      .node-co2 {
        left: 52%;
        top: 18%;
      }
      .node-humidity {
        left: 78%;
        top: 34%;
      }
      .node-moisture {
        left: 62%;
        top: 54%;
      }
      .node-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: rgba(27, 26, 82, 0.62);
        border: 1px solid rgba(255, 255, 255, 0.28);
        backdrop-filter: blur(8px);
        color: #fff;
        font-size: 11px;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .node-dot {
        position: relative;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        border: 2px solid #fff;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
        flex: none;
      }
      .node-dot::before,
      .node-dot::after {
        content: '';
        position: absolute;
        inset: -2px;
        border-radius: 50%;
        border: 2px solid currentColor;
        animation: ping 2.8s ease-out infinite;
      }
      .node-dot::after {
        animation-delay: 1.4s;
      }
      @keyframes ping {
        0% {
          transform: scale(1);
          opacity: 0.9;
        }
        80%,
        100% {
          transform: scale(2.9);
          opacity: 0;
        }
      }
      .dot-temp {
        background: #e6292a;
        color: #e6292a;
      }
      .dot-co2 {
        background: #e6a23c;
        color: #e6a23c;
        animation-delay: 0.4s;
      }
      .dot-humidity {
        background: #5b7fd4;
        color: #5b7fd4;
      }
      .dot-moisture {
        background: #3ea945;
        color: #3ea945;
        animation-delay: 0.9s;
      }

      .visual-copy {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 3;
        padding: clamp(22px, 4vw, 46px);
      }
      .eyebrow {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.1em;
        color: #7ee2a0;
        margin-bottom: 10px;
      }
      .logo-dots {
        display: inline-flex;
        gap: 4px;
        flex: none;
      }
      .d {
        width: 9px;
        height: 9px;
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
      .d.navy-dark {
        background: #262571;
      }
      .d.blue-dark {
        background: #2a4695;
      }
      .visual-copy h2 {
        margin: 0 0 10px;
        color: #fff;
        font-size: clamp(28px, 3.6vw, 46px);
        font-weight: 800;
        line-height: 1.08;
        letter-spacing: -0.01em;
      }
      .visual-copy p {
        margin: 0;
        max-width: 540px;
        color: rgba(255, 255, 255, 0.86);
        font-size: 15px;
        line-height: 1.55;
      }

      .stat-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        list-style: none;
        margin: 20px 0 0;
        padding: 0;
      }
      .stat-chip {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 118px;
        background: rgba(255, 255, 255, 0.12);
        border: 1px solid rgba(255, 255, 255, 0.24);
        border-radius: 12px;
        padding: 10px 14px;
        backdrop-filter: blur(10px);
      }
      .chip-top {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        color: rgba(255, 255, 255, 0.82);
      }
      .chip-red {
        color: #ff8a8b;
      }
      .chip-blue {
        color: #9db9f2;
      }
      .chip-amber {
        color: #ffcf87;
      }
      .chip-green {
        color: #7ee2a0;
      }
      .chip-value {
        color: #fff;
        font-size: 16px;
        font-weight: 600;
      }
      .visual-note {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 16px !important;
        font-size: 12px !important;
        color: rgba(255, 255, 255, 0.72) !important;
      }
      .live-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #3ea945;
        flex: none;
        animation: blink 1.8s ease-in-out infinite;
      }
      @keyframes blink {
        0%,
        100% {
          opacity: 1;
        }
        50% {
          opacity: 0.35;
        }
      }

      /* ---------- Form panel ---------- */
      .form-panel {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 36px 28px;
        background:
          radial-gradient(circle, rgba(38, 37, 113, 0.055) 1.2px, transparent 1.3px) 0 0 / 22px 22px,
          #f7f8fc;
      }
      .form-inner {
        width: min(420px, 100%);
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .form-brand {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .form-brand-name {
        font-weight: 800;
        font-size: 16px;
        color: #262571;
        letter-spacing: 0.02em;
      }
      .form-brand-name span {
        color: #2a4695;
      }
      .auth-card {
        border-radius: 18px;
        border: 1px solid #e6e8f2;
        box-shadow: 0 14px 36px rgba(31, 36, 64, 0.09);
      }
      ::ng-deep .auth-card .ant-card-body {
        padding: 28px;
      }
      .auth-title {
        margin: 0 0 6px;
        font-size: 24px;
        font-weight: 700;
        color: #262571;
      }
      .auth-subtitle {
        margin: 0 0 20px;
        color: #6b728a;
        font-size: 14px;
      }
      .auth-foot {
        margin: 0;
        text-align: center;
        color: #9aa1b8;
        font-size: 12px;
      }

      /* ---------- Tablet & mobile: banner + floating card ---------- */
      @media (max-width: 1023px) {
        .auth-page {
          grid-template-columns: 1fr;
          grid-template-rows: auto 1fr;
        }
        .visual {
          min-height: 460px;
          height: 48dvh;
          max-height: 540px;
        }
        /* Keep sensor nodes clear of the headline block at the bottom */
        .node-temp {
          left: 18%;
          top: 20%;
        }
        .node-co2 {
          left: 50%;
          top: 12%;
        }
        .node-humidity {
          left: 82%;
          top: 22%;
        }
        .node-moisture {
          left: 34%;
          top: 32%;
        }
        .form-brand {
          display: none;
        }
        .sensor-links {
          display: none;
        }
        .form-panel {
          margin-top: -54px;
          padding: 0 16px 34px;
          background: transparent;
          z-index: 4;
        }
        .auth-card {
          box-shadow: 0 18px 44px rgba(27, 26, 82, 0.22);
        }
        ::ng-deep .auth-card .ant-input-affix-wrapper {
          min-height: 44px;
          display: flex;
          align-items: center;
        }
        ::ng-deep .auth-card .ant-btn {
          min-height: 44px;
        }
      }

      @media (max-width: 767px) {
        .visual {
          min-height: 340px;
          height: 46dvh;
        }
        .visual-copy {
          padding: 16px 18px 70px;
        }
        .visual-copy > p {
          display: none;
        }
        .eyebrow {
          margin-bottom: 6px;
        }
        .visual-copy h2 {
          font-size: 26px;
        }
        .visual-copy p {
          font-size: 13px;
        }
        .stat-chips {
          margin-top: 14px;
          gap: 8px;
        }
        .stat-chip {
          min-width: 104px;
          padding: 8px 11px;
        }
        .chip-value {
          font-size: 14px;
        }
        .visual-note {
          display: none;
        }
        .sensor-node,
        .sensor-links {
          display: none;
        }
        ::ng-deep .auth-card .ant-card-body {
          padding: 22px 18px;
        }
        .auth-title {
          font-size: 21px;
        }
      }

      /* Short desktop/tablet-landscape windows: keep the moisture node
         clear of the headline block */
      @media (min-width: 1024px) and (max-height: 900px) {
        .node-moisture {
          top: 42%;
        }
      }

      /* Short portrait phones: shrink the banner so the form starts sooner */
      @media (max-height: 700px) and (orientation: portrait) {
        .visual {
          min-height: 300px;
          height: 38dvh;
        }
      }

      /* Phone landscape: side-by-side panels with a scrolling form column
         instead of a banner taller than the viewport */
      @media (max-width: 1023px) and (orientation: landscape) and (max-height: 600px) {
        .auth-page {
          grid-template-columns: 1fr 1.05fr;
          grid-template-rows: minmax(0, 1fr);
          height: 100dvh;
          min-height: 0;
        }
        .visual {
          min-height: 0;
          height: 100%;
          max-height: none;
        }
        .visual-copy {
          padding: 20px;
        }
        .visual-copy > p,
        .visual-note,
        .sensor-node,
        .sensor-links {
          display: none;
        }
        .form-panel {
          margin-top: 0;
          padding: 18px;
          align-items: flex-start;
          overflow-y: auto;
          min-height: 0;
        }
        .form-inner {
          gap: 10px;
        }
        ::ng-deep .auth-card .ant-card-body {
          padding: 20px;
        }
        ::ng-deep .auth-card .ant-form-item {
          margin-bottom: 14px;
        }
      }

      /* Very narrow phones: keep the copy block inside the banner */
      @media (max-width: 400px) {
        .visual-copy {
          padding-bottom: 64px;
        }
        .eyebrow {
          font-size: 10px;
          letter-spacing: 0.05em;
          flex-wrap: nowrap;
        }
        .visual-copy h2 {
          font-size: 24px;
        }
        .stat-chip {
          flex: 1 1 42%;
          min-width: 0;
          padding: 7px 10px;
        }
        .chip-value {
          font-size: 13px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .sensor-links polyline,
        .node-dot::before,
        .node-dot::after,
        .live-dot {
          animation: none;
        }
      }
    `,
  ],
})
export class AuthLayoutComponent {
  readonly title = input.required<string>();
  readonly subtitle = input.required<string>();
}
