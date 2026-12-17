import { OverlayContainer } from '@angular/cdk/overlay';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { TestBed } from '@angular/core/testing';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { InstructorApplication, InstructorApplicationService } from '../../../core/services/instructor-application.service';
import { ToastService } from '../../../core/services/toast.service';
import { AdminInstructorApplicationsComponent } from './admin-instructor-applications.component';

describe('AdminInstructorApplicationsComponent', () => {
  it('uses the site font for table text, pagination and related menus', async () => {
    const application: InstructorApplication = {
      _id: 'request-id',
      user: 'user-id',
      status: 'PENDING_REVIEW',
      fullName: 'مدرس نمونه',
      email: 'teacher@example.test',
      nationalId: '0123456789',
      age: 30,
      gender: 'male',
      expertise: ['آموزش'],
      education: [],
      professionalExperience: [],
      activities: [],
      supportingDocuments: [],
      reviewHistory: [],
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };

    await TestBed.configureTestingModule({
      imports: [AdminInstructorApplicationsComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: {} },
        {
          provide: InstructorApplicationService,
          useValue: {
            getApplicationStats: () => of({ success: true }),
            getApplicationsForAdmin: () => of({
              success: true,
              data: { applications: [application], total: 1, totalPages: 1, page: 1 },
            }),
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AdminInstructorApplicationsComponent);
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    for (const selector of [
      '.modern-table th', '.modern-table td', '.applicant-name', '.applicant-id',
      '.meta-badge', '.skill-chip', '.mat-mdc-paginator-range-label', 'mat-paginator .mat-mdc-select-value',
    ]) {
      expect(getComputedStyle(page.querySelector(selector)!).fontFamily)
        .withContext(selector).toContain('Vazirmatn');
    }

    const harness = TestbedHarnessEnvironment.loader(fixture);
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const rowMenu = await harness.getHarness(MatMenuHarness.with({ selector: '.menu-trigger' }));
    await rowMenu.open();
    expect(getComputedStyle(overlay.querySelector('.instructor-applications-row-menu .mat-mdc-menu-item-text')!).fontFamily)
      .toContain('Vazirmatn');
    await rowMenu.close();

    const pageSize = await harness.getHarness(MatSelectHarness.with({ selector: 'mat-paginator mat-select' }));
    await pageSize.open();
    expect(getComputedStyle(overlay.querySelector('.instructor-applications-page-size-menu [role="option"]')!).fontFamily)
      .toContain('Vazirmatn');
  });
});
