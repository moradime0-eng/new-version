import { provideZonelessChangeDetection, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { of } from 'rxjs';
import { AppComponent } from './app';
import { loadingState } from './core/interceptors/loading.interceptor';
import { AuthService } from './core/services/auth.service';
import { CampaignService } from './core/services/campaign.service';
import { SocketService } from './core/services/socket.service';
describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      // ⚠️ FIX: AppComponent به HttpClient (سرویس TenantService) و ActivatedRoute
      // (به‌خاطر routerLink در قالب) نیاز دارد. بدون این‌ها خطای NG0201 رخ می‌داد.
      // همچنین برای انیمیشن‌ها provideNoopAnimations لازم است.
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the brand name in the toolbar', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    // قالب برند پروژه را نشان می‌دهد (نه متن پیش‌فرض Angular)
    expect(compiled.textContent).toContain('آموزشگاه همایون');
  });

  it('shows slow requests below the header and skips quick requests', fakeAsync(() => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const status = host.querySelector<HTMLElement>('.sticky-header [role="status"]')!;

    loadingState.next(true);
    tick(200);
    loadingState.next(false);
    tick(350);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('');

    loadingState.next(true);
    tick(350);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('در حال ارتباط با سرور');
    expect(getComputedStyle(status).pointerEvents).toBe('none');

    const header = host.querySelector('.sticky-header')!;
    expect(status.getBoundingClientRect().top).toBeGreaterThan(header.getBoundingClientRect().bottom);
    for (const width of ['320px', '720px']) {
      host.style.width = width;
      const bounds = header.getBoundingClientRect();
      const badge = status.getBoundingClientRect();
      expect(badge.left + badge.width / 2).toBeCloseTo(bounds.left + bounds.width / 2, 0);
    }

    loadingState.next(false);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('');
    fixture.destroy();
  }));

  it('keeps the profile menu inside the viewport and scrollable below the campaign banner', async () => {
    const showBanner = signal(true);
    TestBed.overrideProvider(CampaignService, {
      useValue: {
        activeCampaign: () => ({ title: 'کمپین زمستانی', bannerText: 'تخفیف ویژه دوره‌های آموزشی', theme: 'cold' }),
        hasActiveCampaign: showBanner,
        formattedRemainingTime: () => '00:01:00:00',
        refresh: () => of(null),
      },
    });
    spyOn(TestBed.inject(AuthService), 'isAuthenticated').and.returnValue(true);
    spyOn(TestBed.inject(SocketService), 'connect').and.stub();

    const fixture = TestBed.createComponent(AppComponent);
    const host: HTMLElement = fixture.nativeElement;
    // Place the app at the viewport origin, outside the test runner's document flow.
    Object.assign(host.style, { position: 'fixed', inset: '0', overflowY: 'auto' });
    fixture.detectChanges();
    const header = host.querySelector<HTMLElement>('.sticky-header')!;
    const waitForLayout = () => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    await waitForLayout();
    expect(header.style.getPropertyValue('--site-header-height')).toBe(`${header.offsetHeight}px`);

    host.querySelector<HTMLButtonElement>('.profile-trigger')!.click();
    fixture.detectChanges();

    const panel = host.querySelector<HTMLElement>('.profile-panel')!;
    const logout = panel.querySelector<HTMLElement>('.btn-logout')!;
    panel.style.animation = 'none';
    expect(header.querySelector('.campaign-banner')).toBeTruthy();
    expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom);
    expect(panel.getBoundingClientRect().bottom).toBeLessThan(window.innerHeight);

    panel.scrollTop = panel.scrollHeight;
    expect(logout.getBoundingClientRect().bottom).toBeLessThan(panel.getBoundingClientRect().bottom);

    if (matchMedia('(min-width: 901px)').matches) {
      host.querySelector<HTMLButtonElement>('[aria-label="اعلان‌ها"]')!.click();
      fixture.detectChanges();
      const notifications = host.querySelector<HTMLElement>('.notif-panel')!;
      expect(notifications.getBoundingClientRect().bottom).toBeLessThan(window.innerHeight);

      host.querySelector<HTMLButtonElement>('.mm-trigger')!.click();
      fixture.detectChanges();
      const categories = host.querySelector<HTMLElement>('.mm-panel__inner')!;
      expect(categories.getBoundingClientRect().bottom).toBeLessThan(window.innerHeight);
    }

    const heightWithBanner = header.offsetHeight;
    showBanner.set(false);
    fixture.detectChanges();
    await waitForLayout();
    expect(header.offsetHeight).toBeLessThan(heightWithBanner);
    expect(header.style.getPropertyValue('--site-header-height')).toBe(`${header.offsetHeight}px`);
  });
});
