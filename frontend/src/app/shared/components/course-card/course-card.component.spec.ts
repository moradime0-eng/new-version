import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ApiService } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { ServerClockService } from '../../../core/services/server-clock.service';
import { CourseCardComponent } from './course-card.component';

describe('CourseCardComponent countdown', () => {
  let fixture: ComponentFixture<CourseCardComponent>;
  const serverStart = Date.UTC(2026, 11, 15, 9);
  const serverTime = signal<number | null>(null);
  const course = { slug: 'test-course', title: 'Test course', price: 100_000 };

  beforeEach(() => {
    serverTime.set(null);
    TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: {} },
        { provide: ServerClockService, useValue: { time: serverTime.asReadonly() } },
      ],
    });
    fixture = TestBed.createComponent(CourseCardComponent);
  });

  function discountedCourse(duration: number) {
    const now = serverStart;
    return {
      ...course,
      pricing: {
        discountType: 'countdown',
        discountActive: true,
        currentDiscountPercent: 20,
        currentPrice: 80_000,
        serverTime: new Date(now - 45_000).toISOString(),
        discountStartAt: new Date(now - 60_000).toISOString(),
        discountEndAt: new Date(now + duration).toISOString(),
      },
    };
  }

  function countdownText(): string | undefined {
    return fixture.nativeElement.querySelector('.countdown-chip__label')?.textContent;
  }

  it('updates the countdown and removes the discount at the deadline', fakeAsync(() => {
    const discounted = discountedCourse(3_000);
    fixture.componentRef.setInput('course', {
      ...discounted,
      pricing: {
        ...discounted.pricing,
        discountStartAt: new Date(serverStart).toISOString(),
        initialPercent: 30,
        finalPercent: 0,
      },
    });
    fixture.autoDetectChanges();
    expect(countdownText()).toBeUndefined();

    serverTime.set(serverStart);
    tick(100);
    expect(countdownText()).toBe('00:00:03');
    expect(fixture.nativeElement.querySelector('.is-off-badge').textContent).toBe('۳۰٪');

    serverTime.set(serverStart + 1_000);
    tick(100);
    expect(countdownText()).toBe('00:00:02');
    expect(fixture.nativeElement.querySelector('.is-off-badge').textContent).toBe('۲۰٪');
    expect(fixture.nativeElement.querySelector('.cc-price-row .now').textContent).toContain('۸۰٬۰۰۰');

    serverTime.set(serverStart + 3_000);
    tick(100);
    expect(countdownText()).toBeUndefined();
    expect(fixture.nativeElement.querySelector('.has-countdown, .is-off-badge, .price-discount, app-course-discount-badge')).toBeNull();
    expect(fixture.nativeElement.querySelector('.cc-price-row .now').textContent).toContain('۱۰۰٬۰۰۰');
  }));

  it('removes the timer at the deadline when a final discount is configured', () => {
    const discounted = discountedCourse(3_000);
    fixture.componentRef.setInput('course', {
      ...discounted,
      pricing: { ...discounted.pricing, finalPercent: 10 },
    });
    serverTime.set(serverStart + 3_000);
    fixture.detectChanges();

    expect(countdownText()).toBeUndefined();
    expect(fixture.nativeElement.querySelector('.is-off-badge').textContent).toBe('۱۰٪');
    expect(fixture.nativeElement.querySelector('.cc-price-row .now').textContent).toContain('۹۰٬۰۰۰');
  });

  it('shows the deadline for the discount applied to the price when offers overlap', () => {
    const discounted = discountedCourse(5_000);
    fixture.componentRef.setInput('course', {
      ...discounted,
      pricing: {
        ...discounted.pricing,
        currentPrice: 60_000,
        currentDiscountPercent: 40,
        campaignApplied: true,
        priceBeforeCampaign: 80_000,
        campaignOffer: {
          title: 'Test campaign',
          theme: 'fire',
          startAt: new Date(serverStart - 1_000).toISOString(),
          endAt: new Date(serverStart + 3_000).toISOString(),
          discountType: 'fixed',
          discountValue: 20_000,
          minimumPrice: 0,
        },
      },
    });

    serverTime.set(serverStart + 2_500);
    fixture.detectChanges();
    expect(countdownText()).toBe('00:00:01');
    expect(fixture.nativeElement.querySelector('.campaign-badge').textContent).toContain('۴۰٪');
    expect(fixture.nativeElement.querySelector('.cc-price-row .now').textContent).toContain('۶۰٬۰۰۰');

    serverTime.set(serverStart + 3_000);
    fixture.detectChanges();
    expect(countdownText()).toBe('00:00:02');
    expect(fixture.nativeElement.querySelector('.campaign-badge')).toBeNull();
    expect(fixture.nativeElement.querySelector('.is-off-badge').textContent).toBe('۲۰٪');
    expect(fixture.nativeElement.querySelector('.cc-price-row .now').textContent).toContain('۸۰٬۰۰۰');

    serverTime.set(serverStart + 5_000);
    fixture.detectChanges();
    expect(countdownText()).toBeUndefined();
    expect(fixture.nativeElement.querySelector('.is-off-badge, .price-discount')).toBeNull();
  });

  it('shows one badge for a manual discount and removes it when the price returns to normal', () => {
    fixture.componentRef.setInput('course', {
      ...course,
      discountPrice: 80_000,
      discountEndsAt: new Date(serverStart + 1_000).toISOString(),
    });
    serverTime.set(serverStart);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.is-off-badge').textContent).toBe('۲۰٪');
    expect(fixture.nativeElement.querySelector('app-course-discount-badge')).toBeNull();

    serverTime.set(serverStart + 1_000);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.is-off-badge, .price-discount')).toBeNull();
  });

  it('shows the remaining time for a new discounted input and clears it when the card changes', fakeAsync(() => {
    serverTime.set(serverStart);
    fixture.componentRef.setInput('course', course);
    fixture.detectChanges();
    expect(countdownText()).toBeUndefined();

    fixture.componentRef.setInput('course', discountedCourse(10_000));
    fixture.detectChanges();
    serverTime.set(serverStart + 1_000);
    fixture.detectChanges();
    expect(countdownText()).toBe('00:00:09');

    fixture.componentRef.setInput('course', course);
    fixture.detectChanges();
    serverTime.set(serverStart + 2_000);
    expect(countdownText()).toBeUndefined();
  }));
});
