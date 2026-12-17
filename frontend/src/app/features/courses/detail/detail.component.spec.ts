import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { CartService } from '../../../core/services/cart.service';
import { CourseService } from '../../../core/services/course.service';
import { ReviewService } from '../../../core/services/review.service';
import { SeoService } from '../../../core/services/seo.service';
import { ServerClockService } from '../../../core/services/server-clock.service';
import { ToastService } from '../../../core/services/toast.service';
import { VideoUploadService } from '../../../core/services/video-upload.service';
import { DetailComponent } from './detail.component';

describe('Course detail pricing', () => {
  const start = Date.UTC(2026, 11, 16, 8);
  const iso = (offset: number) => new Date(start + offset).toISOString();
  const now = signal<number | null>(null);
  const pricing = {
    originalPrice: 100_000,
    currentPrice: 100_000,
    currentDiscountPercent: 0,
    discountType: 'countdown',
    discountActive: false,
    discountStartAt: iso(-60_000),
    discountEndAt: iso(120_000),
    initialPercent: 10,
    finalPercent: 10,
    serverTime: iso(-1000),
  };
  const campaignOffer = {
    title: 'کمپین زمستانی',
    startAt: iso(0),
    endAt: iso(60_000),
    theme: 'cold',
    discountType: 'percentage',
    discountValue: 20,
    minimumPrice: 20_000,
  };

  function render(snapshot: object): ComponentFixture<DetailComponent> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ slug: 'course' })) } },
        { provide: AuthService, useValue: { isAuthenticated: () => false } },
        { provide: CartService, useValue: {} },
        { provide: ReviewService, useValue: {} },
        { provide: SeoService, useValue: { setFullSeo: () => undefined } },
        { provide: ServerClockService, useValue: { time: now.asReadonly() } },
        { provide: ToastService, useValue: {} },
        { provide: VideoUploadService, useValue: {} },
        {
          provide: CourseService,
          useValue: {
            getCourseBySlug: () => of({
              success: true,
              data: { _id: 'course', title: 'دوره آزمایشی', price: 100_000, pricing: snapshot },
            }),
            getRelatedCourses: () => of({ success: true, data: [] }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(DetailComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('updates desktop and mobile prices when a campaign overlaps the course countdown', () => {
    now.set(start - 1000);
    const fixture = render({ ...pricing, campaignOffer });
    const host: HTMLElement = fixture.nativeElement;
    fixture.componentInstance.showMobileBuy.set(true);

    now.set(start);
    fixture.detectChanges();
    expect(host.querySelector('.offer-bar')?.textContent).toContain(campaignOffer.title);
    expect(host.querySelector('.final-price')?.textContent).toContain('۷۲٬۰۰۰');
    expect(host.querySelector('.mobile-purchase strong')?.textContent).toContain('۷۲,۰۰۰');
    expect(host.querySelector('.campaign-history')?.textContent).toContain('۹۰٬۰۰۰');

    now.set(start + 60_000);
    fixture.detectChanges();
    expect(host.querySelector('.offer-bar')?.textContent).not.toContain(campaignOffer.title);
    expect(host.querySelector('.final-price')?.textContent).toContain('۹۰٬۰۰۰');
  });

  it('keeps the active campaign price from the server until the clock is available', () => {
    now.set(null);
    const fixture = render({
      ...pricing,
      currentPrice: 72_000,
      currentDiscountPercent: 28,
      campaignApplied: true,
      priceBeforeCampaign: 90_000,
      campaignOffer,
    });
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.offer-bar')?.textContent).toContain(campaignOffer.title);
    expect(host.querySelector('.final-price')?.textContent).toContain('۷۲٬۰۰۰');
  });

  it('shows a manual discount without an end date', () => {
    now.set(start);
    const fixture = render({
      originalPrice: 100_000,
      currentPrice: 80_000,
      currentDiscountPercent: 20,
      discountType: 'manual',
      discountActive: true,
      serverTime: iso(0),
    });
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.final-price')?.textContent).toContain('۸۰٬۰۰۰');
    expect(host.querySelector('.price-history')?.textContent).toContain('۲۰٪');
  });

  it('returns to the manual price after the campaign, then to the original price when the manual discount expires', () => {
    now.set(start);
    const fixture = render({
      originalPrice: 100_000,
      currentPrice: 64_000,
      currentDiscountPercent: 36,
      discountType: 'manual',
      discountEndAt: iso(120_000),
      discountActive: true,
      serverTime: iso(0),
      campaignApplied: true,
      priceBeforeCampaign: 80_000,
      campaignOffer,
    });
    const host: HTMLElement = fixture.nativeElement;
    const finalPrice = () => host.querySelector('.final-price')?.textContent;
    expect(finalPrice()).toContain('۶۴٬۰۰۰');

    now.set(start + 60_000);
    fixture.detectChanges();
    expect(finalPrice()).toContain('۸۰٬۰۰۰');
    expect(host.querySelector('.offer-bar')?.textContent).toContain('پیشنهاد ویژه');

    now.set(start + 120_000);
    fixture.detectChanges();
    expect(finalPrice()).toContain('۱۰۰٬۰۰۰');
    expect(host.querySelector('.price-history')).toBeNull();
  });
});
