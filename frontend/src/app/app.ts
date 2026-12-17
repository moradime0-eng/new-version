import {
  Component, DestroyRef, ElementRef, OnDestroy, OnInit, PLATFORM_ID,
  afterNextRender, computed, effect, inject, signal, viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, NavigationEnd, RouterOutlet } from '@angular/router';
import { distinctUntilChanged, filter, map, of, switchMap, timer } from 'rxjs';
import { NavbarComponent } from './shared/components/navbar/navbar.component';
import { FooterComponent } from './shared/components/footer/footer.component';
import { ToastComponent } from './shared/components/toast/toast.component';
import { loadingState } from './core/interceptors/loading.interceptor';
import { TenantService } from './core/services/tenant.service';
import { SocketService } from './core/services/socket.service';
import { AuthService } from './core/services/auth.service';
import { ActivitySnackbarComponent } from './shared/components/activity-snackbar/activity-snackbar.component';
import { CampaignBannerComponent } from './shared/components/campaign-banner/campaign-banner.component';
import { CampaignService } from './core/services/campaign.service';
import { GlobalTicketWidgetComponent } from './shared/components/global-ticket-widget/global-ticket-widget.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterOutlet,
    NavbarComponent,
    FooterComponent,
    ToastComponent,
    ActivitySnackbarComponent,
    CampaignBannerComponent,
    GlobalTicketWidgetComponent,
  ],
  template: `
    <!-- نوار هدر و بنرها فقط در صفحات غیر تمام‌صفحه نمایش داده می‌شوند -->
    <div #siteHeader class="sticky-header" [class.header-hidden]="hideHeader()">
      @if (!hideHeader()) {
        @if (shouldShowBanner()) {
          <app-campaign-banner></app-campaign-banner>
        }
        <app-navbar></app-navbar>
      }

      <div class="server-status" role="status" aria-atomic="true" dir="rtl">
        @if (showServerStatus()) {
          <div class="server-status-chip">
            <span class="server-status-spinner" aria-hidden="true"></span>
            <span>در حال ارتباط با سرور</span>
          </div>
        }
      </div>
    </div>

    @if (!hideHeader()) {
      <app-activity-snackbar></app-activity-snackbar>
    }

    <main class="main-content" [class.full-page]="hideFooter()" [class.fullscreen]="hideHeader()">
      <router-outlet></router-outlet>
    </main>

    @if (!hideFooter()) {
      <app-footer></app-footer>
    }

    <app-toast></app-toast>

    <!-- ویجت شناور تیکت فقط در صفحات عادی -->
    @if (!hideHeader()) {
      <app-global-ticket-widget></app-global-ticket-widget>
    }
  `,
  styles: [
    `
      :host {
        display: flex;
        flex-direction: column;
        min-height: 100vh;
        width: 100%;
      }

      .server-status {
        position: absolute;
        top: calc(100% + 0.5rem);
        left: 50%;
        transform: translateX(-50%);
        width: max-content;
        max-width: calc(100% - 1.5rem);
        pointer-events: none;
      }

      .header-hidden .server-status {
        top: calc(env(safe-area-inset-top, 0px) + 0.75rem);
      }

      .server-status-chip {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        padding: 0.45rem 0.8rem;
        border: 1px solid var(--border-color);
        border-radius: 999px;
        background: var(--bg-primary);
        color: var(--text-primary);
        box-shadow: var(--shadow-sm);
        font-size: 0.8125rem;
        font-weight: 600;
        line-height: 1.5;
        animation: server-status-in 160ms ease-out both;
      }

      .server-status-spinner {
        flex: none;
        width: 0.875rem;
        height: 0.875rem;
        border: 2px solid var(--border-color);
        border-top-color: var(--primary-color);
        border-radius: 50%;
        animation: server-status-spin 800ms linear infinite;
      }

      @keyframes server-status-in {
        from { opacity: 0; transform: translateY(-0.25rem); }
        to { opacity: 1; transform: translateY(0); }
      }

      @keyframes server-status-spin {
        to { transform: rotate(360deg); }
      }

      @media (prefers-reduced-motion: reduce) {
        .server-status-chip,
        .server-status-spinner {
          animation: none;
        }
      }

      .sticky-header {
        position: sticky;
        top: 0;
        z-index: 1001;
        width: 100%;
      }

      .main-content {
        flex: 1 1 auto;
        min-height: calc(100vh - 64px - 300px);
      }

      .main-content.full-page {
        min-height: auto;
      }

      .main-content.fullscreen {
        min-height: 100vh;
        height: 100vh;
        padding: 0;
        margin: 0;
        overflow: hidden;
      }
    `,
  ],
})
export class AppComponent implements OnInit, OnDestroy {
  /** مخفی کردن نوار هدر (نوبار + بنر + اعلان‌ها + ویجت تیکت) */
  readonly hideHeader = signal(false);

  /** مخفی کردن فوتر سایت */
  readonly hideFooter = signal(false);

  readonly showServerStatus = toSignal(
    loadingState.pipe(
      distinctUntilChanged(),
      switchMap((active) => (active ? timer(350).pipe(map(() => true)) : of(false))),
    ),
    { initialValue: false },
  );

  private router = inject(Router);
  private campaignService = inject(CampaignService);
  private authService = inject(AuthService);
  private platformId = inject(PLATFORM_ID);
  private readonly siteHeader = viewChild.required<ElementRef<HTMLElement>>('siteHeader');
  private campaignPollInterval?: any;

  shouldShowBanner = computed(() => {
    return this.campaignService.hasActiveCampaign();
  });

  constructor(
    private tenantService: TenantService,
    private socketService: SocketService,
  ) {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const header = this.siteHeader().nativeElement;
      const measure = () => header.style.setProperty('--site-header-height', `${header.offsetHeight}px`);
      const observer = new ResizeObserver(measure);
      observer.observe(header);
      measure();
      destroyRef.onDestroy(() => observer.disconnect());
    });

    // بررسی تغییرات مسیر برای تعیین وضعیت هدر/فوتر
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.updateLayoutVisibility(event.urlAfterRedirects);
        this.refreshCampaign();
      });

    effect(() => {
      const isAuth = this.authService.isAuthenticated();
      if (isAuth) {
        this.socketService.connect();
      } else {
        this.socketService.disconnect();
      }
    });
  }

  ngOnInit(): void {
    // بررسی وضعیت در لود اولیه صفحه
    this.updateLayoutVisibility(this.router.url);
    this.refreshCampaign();

    if (!isPlatformBrowser(this.platformId)) return;
    this.campaignPollInterval = setInterval(() => this.refreshCampaign(), 60_000);
  }

  ngOnDestroy(): void {
    if (this.campaignPollInterval) clearInterval(this.campaignPollInterval);
  }

  /**
   * بررسی و اعمال مخفی‌سازی هدر و فوتر بر اساس مسیر جاری
   */
  private updateLayoutVisibility(rawUrl: string): void {
    const url = rawUrl.split('?')[0].split('#')[0];

    // ۱. صفحات کاملاً تمام‌صفحه (بدون نوبار، بدون فوتر، بدون ویجت‌های مزاحم):
    const fullscreenPrefixes = [
      '/auth',                  // تمام صفحات لاگین، رجیستر، فراموشی رمز و...
      '/register',              // اگر روت بدون پیشوند auth باشد
      '/login',                 // اگر روت بدون پیشوند auth باشد
      '/instructor-application',// فرم ثبت‌نام مدرس
          '/learn/',                // پلیر کلاس ودرس (با 슬래ش برای جلوگیری از اشتباه با /learning-paths)
          '/learn/:',               // پلیر کلاس ودرس (شامل پارامتر با دو نقطه)
    ];

    const isImmersiveFullscreen = fullscreenPrefixes.some((prefix) => url.startsWith(prefix));

    // ۲. صفحاتی که فقط فوترشان مخفی است (نوبار دارند):
    const noFooterPrefixes = ['/learning-paths', '/dashboard'];
    const isNoFooterOnly = noFooterPrefixes.some((prefix) => url.startsWith(prefix));

    this.hideHeader.set(isImmersiveFullscreen);
    this.hideFooter.set(isImmersiveFullscreen || isNoFooterOnly);
  }

  private refreshCampaign(): void {
    if (typeof window === 'undefined') return;
    this.campaignService.refresh().subscribe();
  }
}
