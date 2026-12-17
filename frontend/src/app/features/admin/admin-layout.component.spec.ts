import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject } from 'rxjs';
import { routes } from '../../app.routes';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { DiscussionService } from '../../core/services/discussion.service';
import { LearningPathService } from '../../services/learning-path.service';

@Component({ template: '' })
class PageStubComponent {}

describe('admin breadcrumbs', () => {
  let dashboardResponse: Subject<{ success: boolean }>;
  const admin = routes.find(({ path }) => path === 'admin')!;
  const testRoutes: Routes = [
    { path: '', component: PageStubComponent },
    {
      ...admin,
      canActivate: [],
      children: admin.children!.map((route) => route.path === 'dashboard' || route.path === 'learning-paths'
        ? route
        : { path: route.path, data: route.data, component: PageStubComponent },
      ),
    },
  ];

  beforeEach(() => {
    dashboardResponse = new Subject();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(testRoutes),
        { provide: ApiService, useValue: { get: () => dashboardResponse } },
        { provide: AuthService, useValue: { userName: () => 'مدیر' } },
        { provide: DiscussionService, useValue: { getInstructorQuestionStats: () => of({ success: false }) } },
        { provide: LearningPathService, useValue: { getAllAdmin: () => of({ data: [] }) } },
      ],
    });
  });

  it('shows the route label and dashboard link in the shared breadcrumb bar', async () => {
    const harness = await RouterTestingHarness.create();
    const subpages = admin.children!.filter(({ data }) => data?.['adminBreadcrumb']);
    for (const { path, data } of subpages) {
      const url = '/admin/' + path!.replace(/:\w+/g, 'test-id');
      await harness.navigateByUrl(url);
      const breadcrumb = harness.routeNativeElement?.querySelector('.breadcrumb-bar nav[aria-label="مسیر صفحه"]');
      const link = breadcrumb?.querySelector('a');
      const current = breadcrumb?.querySelector('[aria-current="page"]');

      expect(link?.getAttribute('href')).withContext(url).toBe('/admin/dashboard');
      expect(link?.textContent).withContext(url).toContain('پنل مدیریت');
      expect(current?.textContent?.trim()).withContext(url).toBe(data?.['adminBreadcrumb']);
    }
  });

  it('places breadcrumbs inside the learning paths header and the dashboard hero', async () => {
    const harness = await RouterTestingHarness.create('/admin/learning-paths');
    const router = TestBed.inject(Router);

    const learningPaths = harness.routeNativeElement!;
    const learningBreadcrumb = learningPaths.querySelector('.page-header .breadcrumb')!;
    const dashboardLink = learningBreadcrumb.querySelector('a')!;
    expect(dashboardLink.getAttribute('href')).toBe('/admin/dashboard');
    expect(learningBreadcrumb.querySelector('[aria-current="page"]')?.textContent).toBe('مسیرهای یادگیری');
    expect(learningPaths.querySelector('.breadcrumb-bar')).toBeNull();

    dashboardLink.click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(router.url).toBe('/admin/dashboard');
    const dashboard = harness.routeNativeElement!;
    const hero = dashboard.querySelector('.dashboard-hero')!;
    const link = hero.querySelector<HTMLAnchorElement>('.breadcrumb a')!;
    expect(link.getAttribute('href')).toBe('/');
    expect(link.textContent).toContain('صفحهٔ اصلی');
    expect(dashboard.querySelector('.breadcrumb-bar')).toBeNull();
    expect(hero.querySelector('.hero-content')).toBeNull();

    dashboardResponse.next({ success: true });
    harness.detectChanges();
    expect(hero.querySelector('.hero-content')).not.toBeNull();
    expect(hero.querySelector('.breadcrumb a')).toBe(link);

    link.click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(router.url).toBe('/');
    expect(harness.routeNativeElement?.querySelector('.breadcrumb')).toBeNull();
  });
});
