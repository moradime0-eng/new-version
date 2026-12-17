import { TestBed } from '@angular/core/testing';
import { OverlayContainer } from '@angular/cdk/overlay';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import {
  ActivityEntry,
  InstructorApplication,
  InstructorApplicationService,
  SupportingDocument,
} from '../../core/services/instructor-application.service';
import { ToastService } from '../../core/services/toast.service';
import { InstructorApplicationComponent } from './instructor-application.component';

describe('InstructorApplicationComponent', () => {
  it('lets an applicant pick a degree or keep a custom degree in the same field', async () => {
    await TestBed.configureTestingModule({
      imports: [InstructorApplicationComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: {} },
        {
          provide: InstructorApplicationService,
          useValue: { getMyApplication: () => of({ success: true }) },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(InstructorApplicationComponent);
    const component = fixture.componentInstance;
    component.currentStep.set(2);
    component.addEducation();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    const input = page.querySelector<HTMLInputElement>('input[formControlName="degree"]')!;
    const openButton = page.querySelector<HTMLButtonElement>(
      '[aria-label="باز کردن فهرست مقاطع تحصیلی"]',
    )!;
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const options = () => Array.from(overlay.querySelectorAll<HTMLElement>('[role="option"]'));
    const degree = component.educationArray.at(0).get('degree')!;

    openButton.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(options().some((option) => option.textContent?.includes('ابتدایی'))).toBeTrue();
    expect(options().some((option) => option.textContent?.includes('دکتری تخصصی'))).toBeTrue();

    input.value = 'فوق دیپلم';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(options().length).toBe(1);
    options()[0].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(degree.value).toBe('کاردانی (فوق‌دیپلم)');

    input.focus();
    input.value = 'مدرک معادل دانشگاه خارجی';
    input.dispatchEvent(new Event('input'));
    input.blur();
    fixture.detectChanges();
    expect(degree.value).toBe('مدرک معادل دانشگاه خارجی');
    expect(degree.valid).toBeTrue();
  });

  it('lets applicants continue with no professional experience', async () => {
    await TestBed.configureTestingModule({
      imports: [InstructorApplicationComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: {} },
        {
          provide: InstructorApplicationService,
          useValue: { getMyApplication: () => of({ success: true }) },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(InstructorApplicationComponent);
    const component = fixture.componentInstance;
    component.currentStep.set(3);
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    const skipButton = page.querySelector<HTMLButtonElement>(
      '[aria-labelledby="professional-heading"] .empty-records-card button',
    )!;
    expect(skipButton.textContent).toContain('ادامه بدون سابقهٔ شغلی');
    expect(skipButton.disabled).toBeFalse();
    skipButton.click();
    fixture.detectChanges();

    expect(component.currentStep()).toBe(4);
    expect(component.professionalArray.length).toBe(0);
  });

  it('associates attachments with their activity and retries only unfinished uploads before submitting', async () => {
    const navigation = jasmine.createSpy().and.resolveTo(true);
    const toast = jasmine.createSpyObj('ToastService', ['error', 'success']);
    const service = jasmine.createSpyObj<InstructorApplicationService>(
      'InstructorApplicationService',
      ['addActivity', 'uploadSupportingDocument', 'submitApplication', 'documentViewUrl'],
    );
    const savedPhoto: SupportingDocument = {
      filename: 'photo.jpg',
      originalName: 'photo.jpg',
      mimeType: 'image/jpeg',
      size: 10,
      url: 'https://storage.example.test/photo.jpg',
      publicId: 'photo',
      uploadedAt: '2026-01-01',
    };
    const application: InstructorApplication = {
      _id: 'application',
      user: 'user',
      status: 'DRAFT',
      fullName: 'متقاضی نمونه',
      nationalId: '0123456789',
      email: 'test@example.test',
      dateOfBirth: '1990-01-01',
      age: 36,
      gender: 'male',
      profilePhoto: savedPhoto,
      expertise: ['آموزش'],
      education: [],
      professionalExperience: [],
      activities: [],
      supportingDocuments: [],
      reviewHistory: [],
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };
    const activity: ActivityEntry = {
      _id: 'activity',
      title: 'نمونه تدریس',
      description: 'توضیحات',
      type: 'teaching',
      isCurrent: false,
      links: ['https://example.test/lesson'],
    };
    const saved = (data: InstructorApplication | SupportingDocument) => ({
      success: true,
      message: 'OK',
      data,
    });
    const first = new File(['first'], 'first.pdf', { type: 'application/pdf' });
    const second = new File(['second'], 'second.pdf', { type: 'application/pdf' });
    let failed = false;
    service.addActivity.and.returnValue(
      of({ ...saved(application), data: { ...application, activities: [activity] } }),
    );
    service.uploadSupportingDocument.and.callFake((file) => {
      if (file === second && !failed) {
        failed = true;
        return throwError(() => new Error('upload interrupted'));
      }
      return of({
        ...saved(savedPhoto),
        data: { ...savedPhoto, _id: file.name, originalName: file.name, mimeType: file.type },
      });
    });
    service.submitApplication.and.returnValue(
      of({
        success: true,
        message: 'OK',
        data: { ...application, status: 'PENDING_REVIEW' },
      }),
    );

    await TestBed.configureTestingModule({
      imports: [InstructorApplicationComponent],
      providers: [
        provideNoopAnimations(),
        { provide: Router, useValue: { navigate: navigation } },
        { provide: ActivatedRoute, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: toast },
        { provide: InstructorApplicationService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(InstructorApplicationComponent);
    const component = fixture.componentInstance;
    component.application.set(application);
    component.populateForms(application);
    const activityForm = component.createActivityGroup({ ...activity, _id: undefined });
    component.activitiesArray.push(activityForm);
    component.validateAndAddActivityDocuments([first, second], activityForm);

    await component.submitApplication();
    expect(service.submitApplication).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('upload interrupted');

    await component.submitApplication();
    expect(service.addActivity).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ links: activity.links }),
    );
    expect(service.uploadSupportingDocument.calls.allArgs()).toEqual([
      [first, 'activity'],
      [second, 'activity'],
      [second, 'activity'],
    ]);
    expect(service.submitApplication).toHaveBeenCalledTimes(1);
    expect(navigation).toHaveBeenCalledWith(['/instructor-application/status']);
  });
});
