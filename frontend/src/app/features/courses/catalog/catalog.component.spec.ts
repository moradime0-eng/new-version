import { Component, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject } from 'rxjs';
import { Course } from '../../../core/models/course.model';
import { ApiService } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';
import { CourseService } from '../../../core/services/course.service';
import { ServerClockService } from '../../../core/services/server-clock.service';
import { SocketService } from '../../../core/services/socket.service';
import { ThemeService } from '../../../core/services/theme.service';
import { MegaMenuComponent } from '../../../shared/components/mega-menu/mega-menu.component';
import { NavbarComponent } from '../../../shared/components/navbar/navbar.component';
import { CatalogComponent } from './catalog.component';

it('formats list discounts and removes the price promotion and countdown at the server deadline', () => {
  const now = Date.UTC(2026, 11, 15, 9);
  const serverTime = signal<number | null>(now);
  TestBed.configureTestingModule({
    imports: [CatalogComponent],
    providers: [
      provideRouter([]),
      { provide: ApiService, useValue: { get: () => of({ success: false }) } },
      { provide: CourseService, useValue: {
        getCourses: () => of({ success: true, data: [] }),
        getParentCategories: () => of({ success: true, data: [] }),
      } },
      { provide: ServerClockService, useValue: { time: serverTime.asReadonly() } },
    ],
  });
  const fixture = TestBed.createComponent(CatalogComponent);
  fixture.detectChanges();
  fixture.componentInstance.viewMode = 'list';
  fixture.componentInstance.courses = [{
    _id: 'course-1',
    slug: 'test-course',
    title: 'Test course',
    price: 5_000_000,
    pricing: {
      originalPrice: 5_000_000,
      currentPrice: 186_083,
      currentDiscountPercent: 96.2783333333334,
      discountType: 'countdown',
      discountActive: true,
      serverTime: new Date(now).toISOString(),
      discountEndAt: new Date(now + 3_000).toISOString(),
    },
  } as Course];
  fixture.detectChanges();

  const footer = fixture.nativeElement.querySelector('.course-list-card .content-footer');
  expect(footer.querySelector('.off').textContent).toBe('۹۶٫۳٪');
  expect(footer.querySelector('del.price-old').textContent).toContain('۵,۰۰۰,۰۰۰');
  expect(footer.querySelector('.countdown-chip__label').textContent).toBe('00:00:03');

  serverTime.set(now + 1_000);
  fixture.detectChanges();
  expect(footer.querySelector('.countdown-chip__label').textContent).toBe('00:00:02');

  const [course] = fixture.componentInstance.courses;
  fixture.componentInstance.courses = [{
    ...course,
    pricing: { ...course.pricing!, currentPrice: 0, currentDiscountPercent: 100 },
  }];
  fixture.detectChanges();
  expect(footer.querySelector('.price-free').textContent).toBe('رایگان');
  expect(footer.querySelector('.off').textContent).toBe('۱۰۰٪');
  expect(footer.querySelector('.countdown-chip__label').textContent).toBe('00:00:02');

  serverTime.set(now + 3_000);
  fixture.detectChanges();
  expect(footer.querySelector('del.price-old, .price-free, app-course-discount-badge')).toBeNull();
  expect(footer.querySelector('.price-value').textContent).toContain('۵,۰۰۰,۰۰۰');
});

@Component({ template: '' })
class HomeStubComponent {}

@Component({
  imports: [NavbarComponent, RouterOutlet],
  template: '<app-navbar></app-navbar><router-outlet></router-outlet>',
})
class SearchHostComponent {}

describe('course search', () => {
  const serverTime = signal<number | null>(null);
  let getCourses: jasmine.Spy;

  beforeEach(() => {
    getCourses = jasmine.createSpy('getCourses').and.returnValue(of({ success: true, data: [] }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{
          path: '',
          component: SearchHostComponent,
          children: [
            { path: '', component: HomeStubComponent },
            { path: 'courses', component: CatalogComponent },
          ],
        }]),
        { provide: ApiService, useValue: { get: () => of({ success: false }) } },
        { provide: AuthService, useValue: {
          isAuthenticated: () => false,
          isAdmin: () => false,
          isInstructor: () => false,
          currentUser: () => null,
        } },
        { provide: ThemeService, useValue: { isDark: () => false } },
        { provide: SocketService, useValue: {} },
        { provide: CourseService, useValue: {
          getCourses,
          getParentCategories: () => of({ success: true, data: [] }),
        } },
        { provide: ServerClockService, useValue: { time: serverTime.asReadonly() } },
      ],
    });
    TestBed.overrideComponent(NavbarComponent, {
      remove: { imports: [MegaMenuComponent] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
  });

  function writeSearch(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  async function renderSearchResults(harness: RouterTestingHarness): Promise<void> {
    await harness.fixture.whenStable();
    harness.detectChanges();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  it('submits the navbar and catalog forms and brings the results into view', async () => {
    const scroll = spyOn(Element.prototype, 'scrollIntoView');
    const harness = await RouterTestingHarness.create('/');
    const router = TestBed.inject(Router);
    const page = harness.routeNativeElement!;

    writeSearch(page.querySelector('.navbar-search input')!, '  دیجیتال مارکتینگ  ');
    page.querySelector<HTMLButtonElement>('.navbar-search .btn-search')!.click();
    await renderSearchResults(harness);

    expect(router.parseUrl(router.url).queryParams['search']).toBe('دیجیتال مارکتینگ');
    expect(getCourses).toHaveBeenCalledWith(jasmine.objectContaining({ search: 'دیجیتال مارکتینگ', page: 1 }));
    expect(scroll).toHaveBeenCalled();
    scroll.calls.reset();

    writeSearch(page.querySelector('#catalog-search')!, 'کسب‌وکار');
    page.querySelector<HTMLButtonElement>('.search-btn')!.click();
    await renderSearchResults(harness);

    expect(router.parseUrl(router.url).queryParams['search']).toBe('کسب‌وکار');
    expect(getCourses).toHaveBeenCalledWith(jasmine.objectContaining({ search: 'کسب‌وکار', page: 1 }));
    expect(scroll.calls.mostRecent().object).toBe(page.querySelector('#course-results')!);
  });

  it('ignores a previous search and offers a retry when the current request fails', async () => {
    const older = new Subject();
    const current = new Subject();
    getCourses.and.returnValues(older, current, of({ success: true, data: [] }));
    const harness = await RouterTestingHarness.create('/courses?search=old');
    await harness.navigateByUrl('/courses?search=new');

    expect(older.observed).toBeFalse();
    current.error(new Error('Network failed'));
    harness.detectChanges();
    const page = harness.routeNativeElement!;
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('دوره‌ها بارگذاری نشدند');

    page.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    harness.detectChanges();
    expect(getCourses.calls.mostRecent().args[0].search).toBe('new');
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(page.querySelector('.empty-state')?.textContent).toContain('نتیجه‌ای یافت نشد');
  });
});
