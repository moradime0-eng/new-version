import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { ApiResponse } from '../../../../core/models/api-response.model';
import { AuthService } from '../../../../core/services/auth.service';
import {
  InstructorApplication,
  InstructorApplicationService,
  SupportingDocument,
} from '../../../../core/services/instructor-application.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ApplicationDetailComponent } from './application-detail.component';

describe('ApplicationDetailComponent', () => {
  const document = (_id: string, originalName: string): SupportingDocument => ({
    _id,
    originalName,
    filename: originalName,
    url: 'https://storage.example.test/file',
    mimeType: 'application/pdf',
    publicId: _id,
    size: 1024,
    uploadedAt: '2026-01-01',
  });
  const application: InstructorApplication = {
    _id: 'application-id',
    user: {
      _id: 'user-id',
      fullName: 'متقاضی نمونه',
      email: 'test@example.test',
      phone: '09123456789',
      role: 'student',
    },
    status: 'PENDING_REVIEW',
    fullName: 'متقاضی نمونه',
    nationalId: '0123456789',
    email: 'test@example.test',
    age: 30,
    gender: 'male',
    profilePhoto: document('photo', 'portrait.jpg'),
    expertise: ['آموزش'],
    education: [],
    professionalExperience: [],
    activities: [
      {
        _id: 'activity-id',
        title: 'نمونه تدریس',
        description: 'توضیحات فعالیت',
        type: 'teaching',
        isCurrent: true,
        links: ['https://example.test/lesson'],
        documents: [document('activity-file', 'جزوه نمونه.pdf')],
      },
    ],
    supportingDocuments: [document('general-file', 'مدرک عمومی.pdf')],
    documents: [document('legacy-file', 'مدرک قدیمی.pdf')],
    reviewHistory: [],
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };

  async function renderApplication() {
    const service = jasmine.createSpyObj<InstructorApplicationService>(
      'InstructorApplicationService',
      ['getApplicationById', 'approveApplication', 'documentViewUrl'],
    );
    service.getApplicationById.and.returnValue(
      of({ success: true, message: 'OK', data: application }),
    );
    service.documentViewUrl.and.callFake((doc, id) => `/admin/${id}/documents/${doc._id}`);
    const toast = jasmine.createSpyObj('ToastService', ['success', 'error']);
    await TestBed.configureTestingModule({
      imports: [ApplicationDetailComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: application._id }) } },
        },
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: toast },
        { provide: InstructorApplicationService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ApplicationDetailComponent);
    fixture.detectChanges();

    return { fixture, page: fixture.nativeElement as HTMLElement, service };
  }

  it('displays the submitted links, activity files, general files and contact details', async () => {
    const { page } = await renderApplication();
    const activity = page.querySelector('.activity-card-item');
    expect(activity?.querySelector('a[href="https://example.test/lesson"]')).not.toBeNull();
    expect(activity?.querySelector('a[href$="/documents/activity-file"]')?.textContent).toContain(
      'جزوه نمونه.pdf',
    );
    expect(page.querySelector('a[href$="/documents/general-file"]')).not.toBeNull();
    expect(page.querySelector('a[href$="/documents/legacy-file"]')).not.toBeNull();
    expect(page.querySelector('a[href$="/documents/photo"]')).not.toBeNull();
    expect(page.textContent).toContain('09123456789');
    expect(page.textContent).toContain('0123456789');
  });

  it('closes the confirmation after one successful approval and reloads the status', async () => {
    const { fixture, page, service } = await renderApplication();
    const approval = new Subject<ApiResponse<InstructorApplication>>();
    service.approveApplication.and.returnValue(approval);
    page.querySelector<HTMLButtonElement>('.btn-action.approve')!.click();
    fixture.detectChanges();

    const confirmButton = page.querySelector<HTMLButtonElement>('.modal-overlay .btn-confirm')!;
    confirmButton.click();
    fixture.detectChanges();
    expect(confirmButton.disabled).toBeTrue();
    expect(page.querySelector('.modal-overlay')).not.toBeNull();

    const approved: ApiResponse<InstructorApplication> = {
      success: true,
      message: 'OK',
      data: { ...application, status: 'APPROVED' },
    };
    service.getApplicationById.and.returnValue(of(approved));
    approval.next(approved);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(page.querySelector('.modal-overlay')).toBeNull();
    expect(page.querySelector('.btn-action.approve')).toBeNull();
    expect(page.querySelector('.status-badge')?.textContent).toContain('تایید شده');
    expect(service.approveApplication).toHaveBeenCalledOnceWith(application._id);
  });

  it('shows an approval error in the confirmation and allows the admin to dismiss it', async () => {
    const { fixture, page, service } = await renderApplication();
    service.approveApplication.and.returnValue(
      throwError(() => ({ message: 'تأیید موقتاً در دسترس نیست' })),
    );
    spyOn(console, 'error');
    page.querySelector<HTMLButtonElement>('.btn-action.approve')!.click();
    fixture.detectChanges();

    const confirmButton = page.querySelector<HTMLButtonElement>('.modal-overlay .btn-confirm')!;
    confirmButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(page.querySelector('.modal-overlay [role="alert"]')?.textContent).toContain(
      'تأیید موقتاً در دسترس نیست',
    );
    expect(confirmButton.disabled).toBeFalse();
    page.querySelector<HTMLButtonElement>('.modal-overlay .btn-cancel')!.click();
    fixture.detectChanges();
    expect(page.querySelector('.modal-overlay')).toBeNull();
  });
});
