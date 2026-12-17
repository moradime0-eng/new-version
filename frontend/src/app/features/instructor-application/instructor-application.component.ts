import { Component, OnInit, signal, computed, inject, DestroyRef, ElementRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import {
  FormsModule,
  ReactiveFormsModule,
  FormBuilder,
  FormGroup,
  Validators,
  FormArray,
  FormControl,
  AbstractControl,
} from '@angular/forms';
import { Router, RouterModule, ActivatedRoute } from '@angular/router';
import { MatStepperModule } from '@angular/material/stepper';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDividerModule } from '@angular/material/divider';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatRadioModule } from '@angular/material/radio';
import { MatChipsModule } from '@angular/material/chips';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';

// تقویم شمسی و لوکال فارسی با Date-Fns
import { MAT_DATE_LOCALE } from '@angular/material/core';
import { provideDateFnsAdapter } from 'ngx-material-date-fns-adapter';
import { faIR } from 'date-fns/locale';

import {
  InstructorApplicationService,
  InstructorApplication,
  InstructorApplicationStatus,
  SupportingDocument,
  getGeneralApplicationDocuments,
} from '../../core/services/instructor-application.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ImageFallbackDirective } from '../../shared/directives/image-fallback.directive';
import { ApiResponse } from '../../core/models/api-response.model';

type StepIndex = 0 | 1 | 2 | 3 | 4 | 5;

const EDUCATION_DEGREE_GROUPS = [
  {
    label: 'آموزش عمومی',
    options: [
      'پیش‌دبستانی',
      'ابتدایی',
      'متوسطه اول (سیکل)',
      'متوسطه دوم (دبیرستان)',
      'دیپلم',
      'دیپلم نظری',
      'دیپلم فنی‌وحرفه‌ای',
      'دیپلم کاردانش',
      'پیش‌دانشگاهی',
    ],
  },
  {
    label: 'آموزش دانشگاهی',
    options: [
      'کاردانی (فوق‌دیپلم)',
      'کاردانی پیوسته',
      'کاردانی ناپیوسته',
      'کارشناسی (لیسانس)',
      'کارشناسی پیوسته',
      'کارشناسی ناپیوسته',
      'کارشناسی ارشد (فوق‌لیسانس)',
      'کارشناسی ارشد پیوسته',
      'کارشناسی ارشد ناپیوسته',
      'دکتری حرفه‌ای',
      'دکتری تخصصی (PhD)',
      'پسادکتری',
    ],
  },
  {
    label: 'آموزش تخصصی پزشکی',
    options: ['تخصص (رزیدنتی)', 'فوق‌تخصص', 'فلوشیپ'],
  },
  {
    label: 'آموزش حوزوی',
    options: ['سطح یک حوزه', 'سطح دو حوزه', 'سطح سه حوزه', 'سطح چهار حوزه', 'درس خارج حوزه'],
  },
];

function normalizeDegreeSearch(value: string): string {
  return value
    .replace(/[\s\u200c]/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .toLowerCase();
}

function toStepIndex(index: number): StepIndex {
  return Math.min(Math.max(index, 0), 5) as StepIndex;
}

@Component({
  selector: 'app-instructor-application',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    RouterModule,
    MatStepperModule,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatCardModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatTooltipModule,
    MatDividerModule,
    MatExpansionModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatRadioModule,
    MatChipsModule,
    MatProgressBarModule,
    MatDialogModule,
    ImageFallbackDirective,
  ],
  providers: [provideDateFnsAdapter(), { provide: MAT_DATE_LOCALE, useValue: faIR }],
  templateUrl: './instructor-application.component.html',
  styleUrl: './instructor-application.component.scss',
})
export class InstructorApplicationComponent implements OnInit {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private applicationService = inject(InstructorApplicationService);
  private authService = inject(AuthService);
  private toast = inject(ToastService);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);
  private elementRef = inject(ElementRef<HTMLElement>);

  // Prefilled data from registration (router state / sessionStorage / AuthService)
  private prefilledFullName = signal<string | null>(null);
  private prefilledEmail = signal<string | null>(null);

  // Application state
  application = signal<InstructorApplication | null>(null);
  isLoading = signal(false);
  isSubmitting = signal(false);
  currentStep = signal<StepIndex>(0);
  completedSteps = signal<Set<StepIndex>>(new Set());

  // Form groups for each step
  personalInfoForm: FormGroup;
  expertiseForm: FormGroup;
  educationForm: FormGroup;
  professionalForm: FormGroup;
  activitiesForm: FormGroup;
  documentsForm: FormGroup;

  // File uploads
  profilePhotoFile = signal<File | null>(null);
  profilePhotoPreview = signal<string | null>(null);
  supportingDocuments = signal<File[]>([]);
  uploadingDocuments = signal(false);

  // Validation & Reactive Signals
  nationalIdValid = signal<boolean | null>(null);
  checkingNationalId = signal(false);
  dobValue = signal<Date | string | null>(null);

  // Computed age from dobValue signal
  calculatedAge = computed(() => {
    const dob = this.dobValue();
    if (!dob) return null;
    const birthDate = new Date(dob);
    if (isNaN(birthDate.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age >= 0 ? age : null;
  });

  // Computed progress percentage
  progressPercentage = computed(() => {
    return Math.round(((this.currentStep() + 1) / this.steps.length) * 100);
  });

  // Step labels with subtitles
  steps = [
    { label: 'اطلاعات فردی', subtitle: 'مشخصات و تصویر پروفایل', icon: 'person' },
    { label: 'تخصص‌ها', subtitle: 'مهارت‌ها و حوزه‌های تدریس', icon: 'psychology' },
    { label: 'سوابق تحصیلی', subtitle: 'مدارک دانشگاهی و آموزشی', icon: 'school' },
    { label: 'سوابق شغلی', subtitle: 'تجربیات کاری و حرفه‌ای', icon: 'work' },
    { label: 'فعالیت‌ها', subtitle: 'پژوهش‌ها، تالیفات و پروژه‌ها', icon: 'workspace_premium' },
    { label: 'مدارک و تایید', subtitle: 'ضمایم و بررسی نهایی', icon: 'fact_check' },
  ];

  // Quick suggestions for expertise
  suggestedExpertise = [
    'برنامه‌نویسی و توسعه نرم‌افزار',
    'هوش مصنوعی و علم داده',
    'طراحی رابط و تجربه کاربری (UI/UX)',
    'مدیریت محصول و پروژه',
    'بازاریابی دیجیتال و سئو',
    'امنیت شبکه و زیرساخت',
    'زبان‌های خارجی',
    'حسابداری و مالی',
  ];

  // Gender options
  genderOptions = [
    { value: 'male', label: 'مرد' },
    { value: 'female', label: 'زن' },
    { value: 'other', label: 'سایر' },
  ];

  // Activity types
  activityTypes = [
    { value: 'teaching', label: 'تدریس و آموزش', icon: 'co_present' },
    { value: 'research', label: 'پژوهش و تحقیق', icon: 'science' },
    { value: 'project', label: 'پروژه اجرایی', icon: 'rocket_launch' },
    { value: 'publication', label: 'تالیف و انتشارات', icon: 'menu_book' },
    { value: 'professional', label: 'فعالیت حرفه‌ای', icon: 'business_center' },
    { value: 'educational', label: 'تولید محتوای آموزشی', icon: 'video_library' },
    { value: 'other', label: 'سایر فعالیت‌ها', icon: 'more_horiz' },
  ];

  // Document constraints
  allowedDocumentTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
  maxDocumentSize = 10 * 1024 * 1024; // 10MB
  maxProfilePhotoSize = 5 * 1024 * 1024; // 5MB
  maxTotalSize = 50 * 1024 * 1024; // 50MB
  maxDocuments = 20;

  today = new Date();

  dateFilter = (date: Date | null): boolean => {
    if (!date) return false;
    return date <= this.today;
  };

  constructor() {
    this.personalInfoForm = this.fb.group({
      fullName: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(100)]],
      email: ['', [Validators.required, Validators.email]],
      nationalId: [
        '',
        [
          Validators.required,
          Validators.minLength(10),
          Validators.maxLength(10),
          Validators.pattern(/^\d{10}$/),
        ],
      ],
      dateOfBirth: ['', [Validators.required]],
      gender: ['', Validators.required],
    });

    this.expertiseForm = this.fb.group({
      expertise: this.fb.array([], [Validators.required, Validators.minLength(1)]),
    });

    this.educationForm = this.fb.group({
      education: this.fb.array([]),
    });

    this.professionalForm = this.fb.group({
      professionalExperience: this.fb.array([]),
    });

    this.activitiesForm = this.fb.group({
      activities: this.fb.array([]),
    });

    this.documentsForm = this.fb.group({});

    this.personalInfoForm
      .get('dateOfBirth')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((val) => this.dobValue.set(val));
  }

  ngOnInit(): void {
    // ۱. خواندن نام از Router State → sessionStorage → AuthService
    const navStateName = (history.state?.prefilledFullName as string | undefined)?.trim();
    const sessionName = sessionStorage.getItem('prefilledFullName')?.trim();
    const authUserName = this.getAuthUserFullName();
    const resolvedName = navStateName || sessionName || authUserName || null;

    // ۲. خواندن ایمیل از Router State → sessionStorage → AuthService
    const navStateEmail = (history.state?.prefilledEmail as string | undefined)?.trim();
    const sessionEmail = sessionStorage.getItem('prefilledEmail')?.trim();
    const authUserEmail = this.getAuthUserEmail();
    const resolvedEmail = navStateEmail || sessionEmail || authUserEmail || null;

    if (resolvedName) {
      this.prefilledFullName.set(resolvedName);
    }
    if (resolvedEmail) {
      this.prefilledEmail.set(resolvedEmail);
    }

    // اعمال فوری روی فرم
    this.applyPrefilledUserInfo();

    // پاکسازی sessionStorage بعد از خواندن
    if (sessionName) {
      sessionStorage.removeItem('prefilledFullName');
    }
    if (sessionEmail) {
      sessionStorage.removeItem('prefilledEmail');
    }

    this.loadApplication();
  }

  private getAuthUser(): any {
    const auth: any = this.authService;
    return (
      (typeof auth.currentUser === 'function' ? auth.currentUser() : auth.currentUser) ||
      (typeof auth.user === 'function' ? auth.user() : auth.user) ||
      auth.currentUserValue ||
      null
    );
  }

  private getAuthUserFullName(): string {
    const user = this.getAuthUser();
    return (user?.fullName || user?.name || '').trim();
  }

  private getAuthUserEmail(): string {
    const user = this.getAuthUser();
    return (user?.email || '').trim();
  }

  /**
   * اعمال نام و ایمیل پیش‌فرض روی فرم در صورتی که فیلدهای مربوطه خالی باشند
   */
  private applyPrefilledUserInfo(): void {
    const currentName = (this.personalInfoForm.get('fullName')?.value || '').trim();
    const currentEmail = (this.personalInfoForm.get('email')?.value || '').trim();

    const fallbackName = this.prefilledFullName() || this.getAuthUserFullName();
    const fallbackEmail = this.prefilledEmail() || this.getAuthUserEmail();

    const patch: Record<string, string> = {};
    if (!currentName && fallbackName) {
      patch['fullName'] = fallbackName;
    }
    if (!currentEmail && fallbackEmail) {
      patch['email'] = fallbackEmail;
    }

    if (Object.keys(patch).length > 0) {
      this.personalInfoForm.patchValue(patch);
    }
  }

  private scrollToTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    this.elementRef.nativeElement.scrollTo?.({ top: 0, behavior: 'smooth' });
  }

  private formatDateToISO(date: any): string | undefined {
    if (!date) return undefined;
    const d = new Date(date);
    return isNaN(d.getTime()) ? undefined : d.toISOString();
  }

  // ==================== Template Type Casting Helpers ====================

  asFormGroup(control: AbstractControl): FormGroup {
    return control as FormGroup;
  }

  asFormControl(control: AbstractControl): FormControl {
    return control as FormControl;
  }

  // ==================== Form Array Getters ====================

  get expertiseArray(): FormArray {
    return this.expertiseForm.get('expertise') as FormArray;
  }

  get educationArray(): FormArray {
    return this.educationForm.get('education') as FormArray;
  }

  get professionalArray(): FormArray {
    return this.professionalForm.get('professionalExperience') as FormArray;
  }

  get activitiesArray(): FormArray {
    return this.activitiesForm.get('activities') as FormArray;
  }

  // ==================== Load Application ====================

  loadApplication(): void {
    this.isLoading.set(true);
    this.applicationService.getMyApplication().subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.application.set(res.data);
          this.populateForms(res.data);
          this.updateCompletedSteps();
        } else {
          // کاربر جدید است → نام و ایمیل پیش‌فرض را اعمال کن
          this.applyPrefilledUserInfo();
          if (this.expertiseArray.length === 0) {
            this.addExpertise(false);
          }
        }
        this.isLoading.set(false);
      },
      error: (err) => {
        console.error('Failed to load application:', err);
        // حتی در صورت خطای 404 → نام و ایمیل پیش‌فرض را اعمال کن
        this.applyPrefilledUserInfo();
        if (this.expertiseArray.length === 0) {
          this.addExpertise(false);
        }
        this.isLoading.set(false);
      },
    });
  }

  populateForms(app: InstructorApplication): void {
    const dob = app.dateOfBirth ? new Date(app.dateOfBirth) : '';
    const appAny = app as any;

    const fullName =
      app.fullName?.trim() || this.prefilledFullName() || this.getAuthUserFullName() || '';

    const email =
      appAny?.email?.trim() ||
      appAny?.user?.email?.trim() ||
      this.prefilledEmail() ||
      this.getAuthUserEmail() ||
      '';

    this.personalInfoForm.patchValue({
      fullName: fullName,
      email: email,
      nationalId: app.nationalId || '',
      dateOfBirth: dob,
      gender: app.gender || '',
    });
    this.dobValue.set(dob);

    if (app.profilePhoto?.url) {
      this.profilePhotoPreview.set(app.profilePhoto.url);
    }

    // Expertise
    this.expertiseArray.clear();
    if (app.expertise && app.expertise.length > 0) {
      app.expertise.forEach((exp) => {
        this.expertiseArray.push(
          this.fb.control(exp, [Validators.required, Validators.minLength(2)]),
        );
      });
    } else {
      this.addExpertise(false);
    }

    // Education
    this.educationArray.clear();
    (app.education || []).forEach((edu) => {
      this.educationArray.push(this.createEducationGroup(edu));
    });

    // Professional Experience
    this.professionalArray.clear();
    (app.professionalExperience || []).forEach((prof) => {
      this.professionalArray.push(this.createProfessionalGroup(prof));
    });

    // Activities
    this.activitiesArray.clear();
    (app.activities || []).forEach((act) => {
      this.activitiesArray.push(this.createActivityGroup(act));
    });

    this.supportingDocuments.set([]);
  }

  createEducationGroup(edu?: any): FormGroup {
    const isCurrent = edu?.isCurrent || false;
    const group = this.fb.group({
      _id: [edu?._id || ''],
      institution: [edu?.institution || '', [Validators.required, Validators.maxLength(200)]],
      degree: [edu?.degree || '', [Validators.required, Validators.maxLength(100)]],
      fieldOfStudy: [edu?.fieldOfStudy || '', [Validators.required, Validators.maxLength(150)]],
      startDate: [edu?.startDate ? new Date(edu.startDate) : '', Validators.required],
      endDate: [
        { value: edu?.endDate ? new Date(edu.endDate) : '', disabled: isCurrent },
        isCurrent ? [] : [Validators.required],
      ],
      isCurrent: [isCurrent],
      description: [edu?.description || '', Validators.maxLength(1000)],
    });

    this.setupIsCurrentListener(group);
    return group;
  }

  getDegreeGroups(value: string | null) {
    const query = normalizeDegreeSearch(value ?? '');
    if (!query || EDUCATION_DEGREE_GROUPS.some((group) =>
      group.options.some((option) => normalizeDegreeSearch(option) === query),
    )) {
      return EDUCATION_DEGREE_GROUPS;
    }

    const matches = EDUCATION_DEGREE_GROUPS.map((group) => ({
      ...group,
      options: group.options.filter((option) => normalizeDegreeSearch(option).includes(query)),
    })).filter((group) => group.options.length > 0);

    return matches.length ? matches : EDUCATION_DEGREE_GROUPS;
  }

  createProfessionalGroup(prof?: any): FormGroup {
    const isCurrent = prof?.isCurrent || false;
    const group = this.fb.group({
      _id: [prof?._id || ''],
      organization: [prof?.organization || '', [Validators.required, Validators.maxLength(200)]],
      position: [prof?.position || '', [Validators.required, Validators.maxLength(150)]],
      startDate: [prof?.startDate ? new Date(prof.startDate) : '', Validators.required],
      endDate: [
        { value: prof?.endDate ? new Date(prof.endDate) : '', disabled: isCurrent },
        isCurrent ? [] : [Validators.required],
      ],
      isCurrent: [isCurrent],
      description: [prof?.description || '', Validators.maxLength(1000)],
    });

    this.setupIsCurrentListener(group);
    return group;
  }

  createActivityGroup(act?: any): FormGroup {
    const isCurrent = act?.isCurrent || false;
    const group = this.fb.group({
      _id: [act?._id || ''],
      title: [act?.title || '', [Validators.required, Validators.maxLength(200)]],
      description: [act?.description || '', [Validators.required, Validators.maxLength(2000)]],
      type: [act?.type || 'teaching', Validators.required],
      startDate: [act?.startDate ? new Date(act.startDate) : ''],
      endDate: [{ value: act?.endDate ? new Date(act.endDate) : '', disabled: isCurrent }],
      isCurrent: [isCurrent],
      links: this.fb.array(
        (act?.links || []).map((link: string) =>
          this.fb.control(link, [Validators.pattern(/^https?:\/\/.+/)]),
        ),
      ),
      documents: this.fb.array((act?.documents ?? []).map((doc: SupportingDocument) =>
        this.fb.control<File | SupportingDocument>(doc, { nonNullable: true }),
      )),
    });

    this.setupIsCurrentListener(group, false);
    return group;
  }

  private setupIsCurrentListener(group: FormGroup, endDateRequired = true): void {
    group
      .get('isCurrent')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((isCurrent: boolean) => {
        const endDateControl = group.get('endDate');
        if (isCurrent) {
          endDateControl?.setValue('');
          endDateControl?.clearValidators();
          endDateControl?.disable();
        } else {
          endDateControl?.setValidators(endDateRequired ? [Validators.required] : []);
          endDateControl?.enable();
        }
        endDateControl?.updateValueAndValidity();
      });
  }

  // ==================== Step Navigation ====================

  hasProfilePhoto(): boolean {
    return this.profilePhotoFile() !== null || !!this.profilePhotoPreview();
  }

  canProceed(): boolean {
    const step = this.currentStep();
    switch (step) {
      case 0:
        return (
          this.personalInfoForm.valid && this.hasProfilePhoto() && this.nationalIdValid() !== false
        );
      case 1:
        return this.expertiseForm.valid && this.expertiseArray.length > 0;
      case 2:
        return this.educationForm.valid;
      case 3:
        return this.professionalForm.valid;
      case 4:
        return this.activitiesForm.valid;
      case 5:
        return true;
      default:
        return false;
    }
  }

  nextStep(): void {
    if (this.canProceed()) {
      this.completedSteps.update((set) => new Set([...set, this.currentStep()]));
      this.currentStep.update((s) => toStepIndex(s + 1));
      this.scrollToTop();
    } else {
      this.markFormGroupTouched(this.getCurrentFormGroup());
      this.toast.error('لطفاً فیلدهای الزامی این مرحله را به درستی تکمیل کنید');
    }
  }

  prevStep(): void {
    this.currentStep.update((s) => toStepIndex(s - 1));
    this.scrollToTop();
  }

  goToStep(step: number): void {
    const stepIndex = toStepIndex(step);
    if (stepIndex <= this.currentStep() || this.completedSteps().has(stepIndex)) {
      this.currentStep.set(stepIndex);
      this.scrollToTop();
    }
  }

  getCurrentFormGroup(): FormGroup {
    switch (this.currentStep()) {
      case 0:
        return this.personalInfoForm;
      case 1:
        return this.expertiseForm;
      case 2:
        return this.educationForm;
      case 3:
        return this.professionalForm;
      case 4:
        return this.activitiesForm;
      case 5:
        return this.documentsForm;
      default:
        return this.personalInfoForm;
    }
  }

  markFormGroupTouched(formGroup: FormGroup): void {
    Object.values(formGroup.controls).forEach((control) => {
      control.markAsTouched();
      if (control instanceof FormArray) {
        control.controls.forEach((c) => {
          if (c instanceof FormGroup) {
            this.markFormGroupTouched(c);
          } else {
            c.markAsTouched();
          }
        });
      } else if (control instanceof FormGroup) {
        this.markFormGroupTouched(control);
      }
    });
  }

  // ==================== Expertise Management ====================

  addExpertise(shouldFocus = true): void {
    if (this.expertiseArray.length >= 20) {
      this.toast.error('حداکثر ۲۰ تخصص قابل ثبت است');
      return;
    }
    const control = this.fb.control('', [Validators.required, Validators.minLength(2)]);
    this.expertiseArray.push(control);
    this.expertiseForm.markAsDirty();

    if (shouldFocus) {
      setTimeout(() => {
        const inputs = document.querySelectorAll('.expertise-input');
        const lastInput = inputs[inputs.length - 1] as HTMLInputElement;
        lastInput?.focus();
      }, 50);
    }
  }

  addSuggestedExpertise(skill: string): void {
    const currentValues: string[] = this.expertiseArray.value.map((v: string) => v?.trim());
    if (currentValues.includes(skill)) {
      this.toast.error('این تخصص قبلاً اضافه شده است');
      return;
    }

    if (this.expertiseArray.length === 1 && !this.expertiseArray.at(0).value?.trim()) {
      this.expertiseArray.at(0).setValue(skill);
    } else {
      if (this.expertiseArray.length >= 20) {
        this.toast.error('حداکثر ۲۰ تخصص قابل ثبت است');
        return;
      }
      this.expertiseArray.push(
        this.fb.control(skill, [Validators.required, Validators.minLength(2)]),
      );
    }
    this.expertiseForm.markAsDirty();
  }

  isSkillSelected(skill: string): boolean {
    return (this.expertiseArray.value || []).some((v: string) => v?.trim() === skill);
  }

  removeExpertise(index: number, event?: Event): void {
    event?.stopPropagation();
    this.expertiseArray.removeAt(index);
    this.expertiseForm.markAsDirty();
  }

  // ==================== Education Management ====================

  addEducation(): void {
    this.educationArray.push(this.createEducationGroup());
  }

  removeEducation(index: number, event?: Event): void {
    event?.stopPropagation();
    const edu = this.educationArray.at(index);
    const id = edu.get('_id')?.value;
    if (id) {
      this.applicationService.deleteEducation(id).subscribe({
        next: () => {
          this.educationArray.removeAt(index);
          this.toast.success('مورد تحصیلی حذف شد');
        },
        error: () => this.toast.error('خطا در حذف مورد تحصیلی'),
      });
    } else {
      this.educationArray.removeAt(index);
    }
  }

  // ==================== Professional Experience Management ====================

  addProfessionalExperience(): void {
    this.professionalArray.push(this.createProfessionalGroup());
  }

  removeProfessionalExperience(index: number, event?: Event): void {
    event?.stopPropagation();
    const prof = this.professionalArray.at(index);
    const id = prof.get('_id')?.value;
    if (id) {
      this.applicationService.deleteProfessionalExperience(id).subscribe({
        next: () => {
          this.professionalArray.removeAt(index);
          this.toast.success('سابقه شغلی حذف شد');
        },
        error: () => this.toast.error('خطا در حذف سابقه شغلی'),
      });
    } else {
      this.professionalArray.removeAt(index);
    }
  }

  // ==================== Activities Management ====================

  addActivity(): void {
    this.activitiesArray.push(this.createActivityGroup());
  }

  removeActivity(index: number, event?: Event): void {
    event?.stopPropagation();
    const act = this.activitiesArray.at(index);
    const id = act.get('_id')?.value;
    if (id) {
      this.applicationService.deleteActivity(id).subscribe({
        next: () => {
          this.activitiesArray.removeAt(index);
          this.toast.success('فعالیت حذف شد');
        },
        error: () => this.toast.error('خطا در حذف فعالیت'),
      });
    } else {
      this.activitiesArray.removeAt(index);
    }
  }

  getActivityTypeLabel(value: string): string {
    return this.activityTypes.find((t) => t.value === value)?.label || value;
  }

  // ==================== Activity Links Management ====================

  getLinksArray(group: AbstractControl): FormArray {
    return (group as FormGroup).get('links') as FormArray;
  }

  addLink(group: AbstractControl): void {
    const linksArray = this.getLinksArray(group);
    linksArray.push(this.fb.control('', [Validators.pattern(/^https?:\/\/.+/)]));
    linksArray.markAsDirty();
  }

  removeLink(group: AbstractControl, index: number): void {
    const linksArray = this.getLinksArray(group);
    linksArray.removeAt(index);
    linksArray.markAsDirty();
  }

  // ==================== Activity Documents Management ====================

  private activityDragOverMap = new Map<string, boolean>();

  getActivityDragOver(group: AbstractControl): boolean {
    const id = (group as FormGroup).get('_id')?.value || 'new';
    return this.activityDragOverMap.get(id) || false;
  }

  onActivityDragOver(event: DragEvent, group: AbstractControl): void {
    event.preventDefault();
    event.stopPropagation();
    const id = (group as FormGroup).get('_id')?.value || 'new';
    this.activityDragOverMap.set(id, true);
  }

  onActivityDragLeave(event: DragEvent, group: AbstractControl): void {
    event.preventDefault();
    event.stopPropagation();
    const id = (group as FormGroup).get('_id')?.value || 'new';
    this.activityDragOverMap.set(id, false);
  }

  onActivityDrop(event: DragEvent, group: AbstractControl): void {
    event.preventDefault();
    event.stopPropagation();
    const id = (group as FormGroup).get('_id')?.value || 'new';
    this.activityDragOverMap.set(id, false);

    if (event.dataTransfer?.files) {
      const files = Array.from(event.dataTransfer.files);
      this.validateAndAddActivityDocuments(files, group);
    }
  }

  getActivityDocInput(group: AbstractControl, index: number = 0): HTMLInputElement {
    const id = (group as FormGroup).get('_id')?.value || `new_${index}`;
    return document.getElementById(`activityDocInput_${id}`) as HTMLInputElement;
  }

  onActivityDocumentsSelected(event: Event, group: AbstractControl): void {
    const input = event.target as HTMLInputElement;
    if (input.files) {
      const files = Array.from(input.files);
      this.validateAndAddActivityDocuments(files, group);
      input.value = '';
    }
  }

  validateAndAddActivityDocuments(files: File[], group: AbstractControl): void {
    const documents = this.getActivityDocumentControls(group);
    this.addDocuments(files, (file) => documents.push(this.fb.control(file, { nonNullable: true })));
  }

  private getActivityDocumentControls(group: AbstractControl): FormArray<FormControl<File | SupportingDocument>> {
    return group.get('documents') as FormArray<FormControl<File | SupportingDocument>>;
  }

  getActivityDocuments(group: AbstractControl): { name: string; size: number; type: string; url?: string }[] {
    return this.getActivityDocumentControls(group).controls.map(({ value }) => value instanceof File
      ? { name: value.name, size: value.size, type: value.type }
      : { name: value.originalName, size: value.size, type: value.mimeType, url: this.documentViewUrl(value) },
    );
  }

  removeActivityDocument(group: AbstractControl, index: number): void {
    if (this.isSubmitting()) return;
    const documents = this.getActivityDocumentControls(group);
    const control = documents.at(index);
    const value = control.value;
    if (value instanceof File || !value._id) {
      documents.removeAt(index);
      return;
    }
    this.applicationService.deleteSupportingDocument(value._id).subscribe({
      next: (res) => {
        const currentIndex = documents.controls.indexOf(control);
        if (currentIndex >= 0) documents.removeAt(currentIndex);
        if (res.data) this.application.set(res.data);
      },
      error: () => this.toast.error('خطا در حذف مدرک فعالیت'),
    });
  }

  documentViewUrl(document: SupportingDocument): string {
    return this.applicationService.documentViewUrl(document);
  }

  // ==================== File Upload ====================

  onProfilePhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files[0]) {
      const file = input.files[0];
      this.validateAndSetProfilePhoto(file);
    }
  }

  validateAndSetProfilePhoto(file: File): void {
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
      this.toast.error('فرمت عکس باید JPEG، PNG یا WebP باشد');
      return;
    }

    if (file.size > this.maxProfilePhotoSize) {
      this.toast.error('حجم عکس نباید از ۵ مگابایت بیشتر باشد');
      return;
    }

    this.profilePhotoFile.set(file);

    const reader = new FileReader();
    reader.onload = (e) => {
      this.profilePhotoPreview.set(e.target?.result as string);
    };
    reader.readAsDataURL(file);
  }

  removeProfilePhoto(event?: Event): void {
    event?.stopPropagation();
    this.profilePhotoFile.set(null);
    this.profilePhotoPreview.set(null);
    const input = document.getElementById('profilePhotoInput') as HTMLInputElement;
    if (input) input.value = '';
  }

  onSupportingDocumentsSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files) {
      const files = Array.from(input.files);
      this.validateAndAddSupportingDocuments(files);
      input.value = '';
    }
  }

  validateAndAddSupportingDocuments(files: File[]): void {
    this.addDocuments(files, (file) => this.supportingDocuments.update((docs) => [...docs, file]));
  }

  private addDocuments(files: File[], add: (file: File) => void): void {
    for (const file of files) {
      if (!this.allowedDocumentTypes.includes(file.type)) {
        this.toast.error(
          `فرمت فایل "${file.name}" مجاز نیست. فقط JPEG، PNG، WebP و PDF قابل قبول هستند`,
        );
        continue;
      }

      if (file.size > this.maxDocumentSize) {
        this.toast.error(`حجم فایل "${file.name}" نباید از ۱۰ مگابایت بیشتر باشد`);
        continue;
      }

      if (this.getTotalDocumentCount() >= this.maxDocuments) {
        this.toast.error(`حداکثر ${this.maxDocuments} مدرک قابل آپلود است`);
        break;
      }

      const currentTotal = this.getTotalUploadSize();
      if (currentTotal + file.size > this.maxTotalSize) {
        this.toast.error('حجم کل فایل‌ها نباید از ۵۰ مگابایت بیشتر باشد');
        break;
      }

      add(file);
    }
  }

  removeSupportingDocument(index: number): void {
    this.supportingDocuments.update((d) => d.filter((_, i) => i !== index));
  }

  removeUploadedServerDocument(docId?: string): void {
    if (this.isSubmitting() || !docId) return;
    this.applicationService.deleteSupportingDocument(docId).subscribe({
      next: () => {
        this.application.update((app) => {
          if (!app) return app;
          return {
            ...app,
            supportingDocuments: (app.supportingDocuments || []).filter((d) => d._id !== docId),
            documents: app.documents?.filter((d) => d._id !== docId),
          };
        });
        this.toast.success('مدرک از سرور حذف شد');
      },
      error: () => this.toast.error('خطا در حذف مدرک'),
    });
  }

  getDocumentIcon(mimeType: string): string {
    if (mimeType?.includes('pdf')) return 'picture_as_pdf';
    return 'image';
  }

  formatFileSize(bytes: number): string {
    if (!bytes) return '۰ بایت';
    if (bytes < 1024) return `${bytes} بایت`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
  }

  getUploadedDocuments(): SupportingDocument[] {
    return getGeneralApplicationDocuments(this.application());
  }

  private getSelectedAndUploadedDocuments(): (SupportingDocument | File)[] {
    return [
      ...this.getUploadedDocuments(),
      ...this.supportingDocuments(),
      ...this.activitiesArray.controls.flatMap((activity) => this.getActivityDocumentControls(activity).getRawValue()),
    ];
  }

  getTotalDocumentCount(): number {
    return this.getSelectedAndUploadedDocuments().length;
  }

  getTotalUploadSize(): number {
    return this.getSelectedAndUploadedDocuments().reduce((sum, doc) => sum + (doc.size || 0), 0);
  }

  getUploadSizePercentage(): number {
    return Math.min(Math.round((this.getTotalUploadSize() / this.maxTotalSize) * 100), 100);
  }

  // ==================== Drag & Drop ====================

  dragOver = signal(false);

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);
    if (event.dataTransfer?.files) {
      this.validateAndAddSupportingDocuments(Array.from(event.dataTransfer.files));
    }
  }

  // ==================== National ID Validation ====================

  async checkNationalId(): Promise<void> {
    const nationalId = this.personalInfoForm.get('nationalId')?.value;
    if (!nationalId || nationalId.length !== 10 || !/^\d{10}$/.test(nationalId)) {
      this.nationalIdValid.set(false);
      return;
    }

    this.checkingNationalId.set(true);
    try {
      const res = await firstValueFrom(this.applicationService.validateNationalId(nationalId));
      this.nationalIdValid.set(res?.data?.valid ?? true);
    } catch {
      this.nationalIdValid.set(false);
    } finally {
      this.checkingNationalId.set(false);
    }
  }

  // ==================== Payload Sanitizers ====================

  private sanitizeEducationPayload(rawVal: any): any {
    const isCurrent = Boolean(rawVal.isCurrent);
    const payload: any = {
      institution: rawVal.institution?.trim(),
      degree: rawVal.degree?.trim(),
      fieldOfStudy: rawVal.fieldOfStudy?.trim(),
      startDate: this.formatDateToISO(rawVal.startDate),
      isCurrent: isCurrent,
    };

    if (!isCurrent && rawVal.endDate) {
      const endIso = this.formatDateToISO(rawVal.endDate);
      if (endIso) {
        payload.endDate = endIso;
      }
    }

    payload.description = rawVal.description?.trim() || '';

    return payload;
  }

  private sanitizeProfessionalPayload(rawVal: any): any {
    const isCurrent = Boolean(rawVal.isCurrent);
    const payload: any = {
      organization: rawVal.organization?.trim(),
      position: rawVal.position?.trim(),
      startDate: this.formatDateToISO(rawVal.startDate),
      isCurrent: isCurrent,
    };

    if (!isCurrent && rawVal.endDate) {
      const endIso = this.formatDateToISO(rawVal.endDate);
      if (endIso) {
        payload.endDate = endIso;
      }
    }

    payload.description = rawVal.description?.trim() || '';

    return payload;
  }

  private sanitizeActivityPayload(rawVal: any): any {
    const isCurrent = Boolean(rawVal.isCurrent);
    const payload: any = {
      title: rawVal.title?.trim(),
      description: rawVal.description?.trim(),
      type: rawVal.type,
      isCurrent: isCurrent,
      links: (rawVal.links ?? []).map((link: string) => link.trim()).filter(Boolean),
      startDate: this.formatDateToISO(rawVal.startDate) ?? null,
      endDate: !isCurrent ? this.formatDateToISO(rawVal.endDate) ?? null : null,
    };

    return payload;
  }

  // ==================== Submit / Save ====================

  async saveDraft(): Promise<void> {
    if (this.isSubmitting()) return;
    this.isSubmitting.set(true);
    try {
      await this.persistDraft();
      const incomplete = [this.educationForm, this.professionalForm, this.activitiesForm]
        .some((form) => form.invalid);
      if (incomplete) {
        this.toast.warning('موارد کامل ذخیره شدند. ردیف‌های ناقص را پیش از ارسال تکمیل کنید.');
      } else {
        this.toast.success('پیش‌نویس با موفقیت ذخیره شد');
      }
    } catch (error: any) {
      this.toast.error(error?.error?.message || error?.message || 'خطا در ذخیره پیش‌نویس');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private savedData<T>(response: ApiResponse<T>): T {
    if (!response.success || response.data == null) {
      throw new Error(response.message || 'سرور ذخیره اطلاعات را تأیید نکرد');
    }
    return response.data;
  }

  private async persistDraft(): Promise<void> {
    if (this.personalInfoForm.dirty || !this.application()?.dateOfBirth) {
      const personal = this.personalInfoForm.getRawValue();
      const data = {
        fullName: personal.fullName?.trim() || undefined,
        email: personal.email?.trim() || undefined,
        nationalId: personal.nationalId?.trim() || undefined,
        dateOfBirth: this.formatDateToISO(personal.dateOfBirth),
        gender: personal.gender || undefined,
      };
      if (Object.values(data).some(Boolean)) {
        const response = await firstValueFrom(this.applicationService.updatePersonalInfo(data));
        this.application.set(this.savedData(response));
        this.personalInfoForm.markAsPristine();
      }
    }

    const expertise = (this.expertiseArray.value as string[]).map((value) => value?.trim()).filter(Boolean);
    if (JSON.stringify(expertise) !== JSON.stringify(this.application()?.expertise ?? [])) {
      const response = await firstValueFrom(this.applicationService.updateExpertise({ expertise }));
      this.application.set(this.savedData(response));
      this.expertiseForm.markAsPristine();
    }

    for (const education of this.educationArray.controls) {
      if (!education.valid) continue;
      const id = education.get('_id')?.value;
      if (id && !education.dirty) continue;
      const payload = this.sanitizeEducationPayload(education.getRawValue());
      const response = await firstValueFrom(id
        ? this.applicationService.updateEducation(id, payload)
        : this.applicationService.addEducation(payload));
      const saved = this.savedData(response);
      if (!id) education.get('_id')?.setValue(saved.education.at(-1)?._id);
      this.application.set(saved);
      education.markAsPristine();
    }

    for (const experience of this.professionalArray.controls) {
      if (!experience.valid) continue;
      const id = experience.get('_id')?.value;
      if (id && !experience.dirty) continue;
      const payload = this.sanitizeProfessionalPayload(experience.getRawValue());
      const response = await firstValueFrom(id
        ? this.applicationService.updateProfessionalExperience(id, payload)
        : this.applicationService.addProfessionalExperience(payload));
      const saved = this.savedData(response);
      if (!id) experience.get('_id')?.setValue(saved.professionalExperience.at(-1)?._id);
      this.application.set(saved);
      experience.markAsPristine();
    }

    for (const activity of this.activitiesArray.controls) {
      if (!activity.valid) continue;
      let id = activity.get('_id')?.value;
      if (!id || activity.dirty) {
        const payload = this.sanitizeActivityPayload(activity.getRawValue());
        const response = await firstValueFrom(id
          ? this.applicationService.updateActivity(id, payload)
          : this.applicationService.addActivity(payload));
        const saved = this.savedData(response);
        if (!id) id = saved.activities.at(-1)?._id;
        if (!id) throw new Error('شناسهٔ فعالیت ذخیره‌شده دریافت نشد');
        activity.get('_id')?.setValue(id);
        this.application.set(saved);
        activity.markAsPristine();
      }

      for (const control of this.getActivityDocumentControls(activity).controls) {
        const file = control.value;
        if (!(file instanceof File)) continue;
        const document = this.savedData(await firstValueFrom(
          this.applicationService.uploadSupportingDocument(file, id),
        ));
        control.setValue(document);
        this.application.update((app) => app && {
          ...app,
          activities: app.activities.map((entry) => entry._id === id
            ? { ...entry, documents: [...(entry.documents ?? []), document] }
            : entry),
        });
      }
    }

    const photo = this.profilePhotoFile();
    if (photo) {
      const profilePhoto = this.savedData(await firstValueFrom(this.applicationService.uploadProfilePhoto(photo)));
      this.profilePhotoFile.set(null);
      this.profilePhotoPreview.set(profilePhoto.url);
      this.application.update((app) => app && { ...app, profilePhoto });
    }

    if (this.supportingDocuments().length > 0) {
      this.uploadingDocuments.set(true);
      try {
        for (const file of this.supportingDocuments()) {
          const document = this.savedData(await firstValueFrom(this.applicationService.uploadSupportingDocument(file)));
          this.supportingDocuments.update((files) => files.filter((entry) => entry !== file));
          this.application.update((app) => app && {
            ...app, supportingDocuments: [...(app.supportingDocuments ?? []), document],
          });
        }
      } finally {
        this.uploadingDocuments.set(false);
      }
    }
  }

  async submitApplication(): Promise<void> {
    await this.sendApplication(false);
  }

  async resubmitApplication(): Promise<void> {
    await this.sendApplication(true);
  }

  private async sendApplication(resubmitting: boolean): Promise<void> {
    if (this.isSubmitting()) return;
    if (!this.canSubmit()) {
      this.toast.error('لطفاً اطلاعات الزامی و ردیف‌هایی را که اضافه کرده‌اید تکمیل کنید');
      return;
    }

    this.isSubmitting.set(true);
    try {
      await this.persistDraft();
      this.savedData(await firstValueFrom(resubmitting
        ? this.applicationService.resubmitApplication()
        : this.applicationService.submitApplication()));
      this.toast.success(resubmitting ? 'درخواست شما مجدداً ارسال شد' : 'درخواست شما در صف بررسی قرار گرفت');
      this.router.navigate(['/instructor-application/status']);
    } catch (error: any) {
      this.toast.error(error?.error?.message || error?.message || 'خطا در ارسال درخواست');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  canSubmit(): boolean {
    const personalValid = this.personalInfoForm.valid && this.hasProfilePhoto();
    const expertiseValid =
      this.expertiseForm.valid &&
      this.expertiseArray.length > 0 &&
      this.expertiseArray.value.some((v: string) => v?.trim().length > 0);

    return (
      personalValid &&
      expertiseValid &&
      this.educationForm.valid &&
      this.professionalForm.valid &&
      this.activitiesForm.valid
    );
  }

  // ==================== Status Helpers ====================

  updateCompletedSteps(): void {
    const app = this.application();
    if (!app) return;

    const completed = new Set<StepIndex>();
    if (
      app.fullName &&
      app.nationalId &&
      (app.age || app.dateOfBirth) &&
      app.gender &&
      app.profilePhoto
    ) {
      completed.add(0);
    }
    if (app.expertise && app.expertise.length > 0) {
      completed.add(1);
    }
    if (app.education && app.education.length > 0) {
      completed.add(2);
    }
    if (app.professionalExperience && app.professionalExperience.length > 0) {
      completed.add(3);
    }
    if (app.activities && app.activities.length > 0) {
      completed.add(4);
    }
    this.completedSteps.set(completed);
  }

  getStatusLabel(status: InstructorApplicationStatus): string {
    const labels: Record<InstructorApplicationStatus, string> = {
      NOT_APPLIED: 'درخواست داده نشده',
      DRAFT: 'پیش‌نویس',
      PENDING_REVIEW: 'در انتظار بررسی',
      APPROVED: 'تایید شده',
      REJECTED: 'رد شده',
      REQUIRES_CORRECTION: 'نیاز به اصلاح',
    };
    return labels[status] || status;
  }

  getStatusColor(status: InstructorApplicationStatus): string {
    const colors: Record<InstructorApplicationStatus, string> = {
      NOT_APPLIED: 'default',
      DRAFT: 'accent',
      PENDING_REVIEW: 'warn',
      APPROVED: 'primary',
      REJECTED: 'warn',
      REQUIRES_CORRECTION: 'accent',
    };
    return colors[status] || 'default';
  }

  getStatusIcon(status: InstructorApplicationStatus): string {
    const icons: Record<InstructorApplicationStatus, string> = {
      NOT_APPLIED: 'assignment_late',
      DRAFT: 'edit_note',
      PENDING_REVIEW: 'hourglass_top',
      APPROVED: 'verified',
      REJECTED: 'cancel',
      REQUIRES_CORRECTION: 'build_circle',
    };
    return icons[status] || 'help_outline';
  }

  getGenderLabel(value: string): string {
    return this.genderOptions.find((g) => g.value === value)?.label || '—';
  }

  isEditable(): boolean {
    const app = this.application();
    return app ? app.isEditable !== false : true;
  }

  canResubmit(): boolean {
    const app = this.application();
    return app?.isResubmittable || false;
  }

  getStepIcon(step: StepIndex): string {
    return this.steps[step].icon;
  }

  isStepCompleted(step: number): boolean {
    return this.completedSteps().has(toStepIndex(step));
  }

  isStepActive(step: number): boolean {
    return this.currentStep() === toStepIndex(step);
  }

  trackByIndex(index: number): number {
    return index;
  }
}
