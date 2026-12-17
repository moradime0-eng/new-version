import {
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatDateFormats } from '@angular/material/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { Subscription } from 'rxjs';
import { provideDateFnsAdapter } from 'ngx-material-date-fns-adapter';
import { faIR } from 'date-fns/locale';

import { ApiService } from '../../../core/services/api.service';
import { CourseService } from '../../../core/services/course.service';
import { Category } from '../../../core/models/category.model';
import { Campaign, CampaignColors, CampaignTheme } from '../../../core/models/campaign.model';
import { CampaignColorPickerComponent } from '../../../shared/components/campaign-color-picker/campaign-color-picker.component';
import { averageColor, buildGradient, readableTextColor } from '../../../core/utils/color.utils';
import { ToastService } from '../../../core/services/toast.service';
import { ConfirmModalComponent } from '../../../shared/components/confirm-modal/confirm-modal.component';
import { JalaliDatePipe } from '../../../shared/pipes/jalali-date.pipe';

export type CampaignStepId = 'content' | 'appearance' | 'timing' | 'discount' | 'scope';
export type MobileBuilderMode = 'steps' | 'all';

export interface BuilderStep {
  id: CampaignStepId;
  shortLabel: string;
  icon: string;
  controls: string[];
}

export interface StepStatus {
  complete: boolean;
  hasError: boolean;
}

export const JALALI_DATE_FORMATS: MatDateFormats = {
  parse: { dateInput: 'yyyy/MM/dd' },
  display: {
    dateInput: 'yyyy/MM/dd',
    monthYearLabel: 'yyyy MMMM',
    dateA11yLabel: 'yyyy/MM/dd',
    monthYearA11yLabel: 'yyyy MMMM',
  },
};

function dateRangeValidator(control: AbstractControl): ValidationErrors | null {
  const startAt = control.get('startAt')?.value;
  const endAt = control.get('endAt')?.value;
  if (startAt && endAt && new Date(endAt).getTime() <= new Date(startAt).getTime()) {
    return { dateRange: true };
  }
  return null;
}

function categoriesRequiredValidator(control: AbstractControl): ValidationErrors | null {
  const scope = control.get('scope')?.value;
  const categories = control.get('categories')?.value;
  if (scope === 'categories' && (!categories || categories.length === 0)) {
    return { categoriesRequired: true };
  }
  return null;
}

@Component({
  selector: 'app-campaign-form',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    ReactiveFormsModule,
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatRadioModule,
    MatDatepickerModule,
    MatChipsModule,
    MatAutocompleteModule,
    MatTooltipModule,
    MatProgressSpinnerModule,
    MatSlideToggleModule,
    ConfirmModalComponent,
    JalaliDatePipe,
    CampaignColorPickerComponent,
  ],
  providers: [
    provideDateFnsAdapter(),
    { provide: MAT_DATE_LOCALE, useValue: faIR },
    { provide: MAT_DATE_FORMATS, useValue: JALALI_DATE_FORMATS },
  ],
  templateUrl: './campaign-form.component.html',
  styleUrl: './campaign-form.component.scss',
})
export class CampaignFormComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private api = inject(ApiService);
  private courseService = inject(CourseService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  private platformId = inject(PLATFORM_ID);

  private subs = new Subscription();
  private mediaQuery: MediaQueryList | null = null;
  private mediaListener: ((e: MediaQueryListEvent) => void) | null = null;
  private previousBodyOverflow = '';

  readonly steps: BuilderStep[] = [
    { id: 'content', shortLabel: 'محتوا', icon: 'edit_note', controls: ['title', 'bannerText'] },
    { id: 'appearance', shortLabel: 'ظاهر', icon: 'palette', controls: ['theme'] },
    { id: 'timing', shortLabel: 'زمان', icon: 'calendar_month', controls: ['startAt', 'endAt'] },
    { id: 'discount', shortLabel: 'تخفیف', icon: 'local_offer', controls: ['discountValue', 'maxDiscount'] },
    { id: 'scope', shortLabel: 'محدوده', icon: 'tune', controls: ['categories'] },
  ];

  readonly quickDurations = [3, 7, 14, 30];
  readonly quickPercentages = [10, 20, 30, 50];

  readonly themeOptions: { value: CampaignTheme; label: string; shortLabel: string; icon: string }[] = [
    { value: 'fire', label: 'آتشین (قرمز/نارنجی)', shortLabel: 'آتشین', icon: 'local_fire_department' },
    { value: 'cold', label: 'سرد (آبی/بنفش)', shortLabel: 'سرد', icon: 'ac_unit' },
    { value: 'gold', label: 'طلایی (زرد/طلایی)', shortLabel: 'طلایی', icon: 'workspace_premium' },
    { value: 'green', label: 'سبز (طبیعت/موفقیت)', shortLabel: 'سبز', icon: 'eco' },
  ];

  form: FormGroup;

  // Core state
  isBrowser = signal(false);
  isMobile = signal(false);
  isEditMode = signal(false);
  campaignId = signal<string | null>(null);
  isLoading = signal(false);
  isSubmitting = signal(false);
  isFormValid = signal(false);
  isFormDirty = signal(false);
  livePreview = signal<any>({});
  private formRevision = signal(0);

  // Mobile UX state
  mobileMode = signal<MobileBuilderMode>('steps');
  activeStep = signal(0);
  expandedSections = signal<Record<CampaignStepId, boolean>>({
    content: true,
    appearance: false,
    timing: false,
    discount: false,
    scope: false,
  });
  isPreviewSheetOpen = signal(false);
  previewViewport = signal<'desktop' | 'mobile'>('desktop');

  // Categories autocomplete (fixed: reacts to live search input + async load + selected list)
  categories = signal<Category[]>([]);
  categorySearch = signal('');
  filteredCategories = computed(() => {
    const query = this.categorySearch().trim().toLowerCase();
    const selected: Category[] = this.livePreview()?.categories || [];
    const selectedIds = new Set(selected.map((c) => c._id));
    return this.categories().filter((cat) => {
      if (selectedIds.has(cat._id)) return false;
      return !query || cat.name.toLowerCase().includes(query);
    });
  });

  // Focus flags
  titleFocused = false;
  bannerFocused = false;
  discountFocused = false;
  maxDiscountFocused = false;
  catSearchFocused = false;

  // Leave guard modal
  showConfirmLeave = signal(false);
  pendingNavigation = signal<() => void>(() => {});

  // Computed mobile stepper helpers
  currentStep = computed(() => this.steps[this.activeStep()] ?? this.steps[0]);
  isLastStep = computed(() => this.activeStep() === this.steps.length - 1);

  stepStatuses = computed<Record<CampaignStepId, StepStatus>>(() => {
    // Track both value/status changes and manual blur/touch bumps
    this.formRevision();
    const v = this.livePreview();

    const titleCtrl = this.form.get('title');
    const bannerCtrl = this.form.get('bannerText');
    const startCtrl = this.form.get('startAt');
    const endCtrl = this.form.get('endAt');
    const dvCtrl = this.form.get('discountValue');
    const mdCtrl = this.form.get('maxDiscount');
    const catCtrl = this.form.get('categories');

    const touchedOrDirty = (c: AbstractControl | null) => !!(c && (c.touched || c.dirty));

    const contentErr =
      (!!titleCtrl?.invalid && touchedOrDirty(titleCtrl)) ||
      (!!bannerCtrl?.invalid && touchedOrDirty(bannerCtrl));
    const contentDone = !!titleCtrl?.valid && !!bannerCtrl?.valid && !!v?.title?.trim() && !!v?.bannerText?.trim();

    const timingInvalid = !!startCtrl?.invalid || !!endCtrl?.invalid || this.form.hasError('dateRange');
    const timingErr =
      (!!startCtrl?.invalid && touchedOrDirty(startCtrl)) ||
      ((!!endCtrl?.invalid || this.form.hasError('dateRange')) && touchedOrDirty(endCtrl));
    const timingDone = !timingInvalid && !!v?.startAt && !!v?.endAt;

    const discountErr =
      (!!dvCtrl?.invalid && touchedOrDirty(dvCtrl)) ||
      (!!mdCtrl?.invalid && touchedOrDirty(mdCtrl));
    const discountDone = !!dvCtrl?.valid && !!mdCtrl?.valid && v?.discountValue !== null && v?.discountValue !== '';

    const scopeErr = this.form.hasError('categoriesRequired') && touchedOrDirty(catCtrl);
    const scopeDone = v?.scope === 'all' || (Array.isArray(v?.categories) && v.categories.length > 0);

    return {
      content: { complete: contentDone, hasError: contentErr },
      appearance: { complete: !!(v?.theme || v?.colors), hasError: false },
      timing: { complete: timingDone, hasError: timingErr },
      discount: { complete: discountDone, hasError: discountErr },
      scope: { complete: scopeDone, hasError: scopeErr },
    };
  });

  completedStepsCount = computed(() => {
    const map = this.stepStatuses();
    return this.steps.filter((s) => map[s.id].complete).length;
  });

  progressPercent = computed(() =>
    Math.round((this.completedStepsCount() / this.steps.length) * 100)
  );

  durationDays = computed<number | null>(() => {
    const v = this.livePreview();
    if (!v?.startAt || !v?.endAt) return null;
    const s = new Date(v.startAt);
    const e = new Date(v.endAt);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e.getTime() <= s.getTime()) return null;
    const startDay = new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime();
    const endDay = new Date(e.getFullYear(), e.getMonth(), e.getDate()).getTime();
    return Math.max(1, Math.round((endDay - startDay) / 86_400_000));
  });

  formattedDiscount = computed(() => {
    const v = this.livePreview();
    const raw = v?.discountValue;
    if (raw === null || raw === undefined || raw === '' || Number(raw) <= 0) return '—';
    return v?.discountType === 'percentage'
      ? `${this.formatNumber(raw)}٪`
      : `${this.formatNumber(raw)} تومان`;
  });

  get isActiveControl(): FormControl {
    return this.form.get('isActive') as FormControl;
  }

  constructor() {
    this.form = this.fb.group(
      {
        title: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(100)]],
        bannerText: ['', [Validators.required, Validators.maxLength(300)]],
        startAt: [null, Validators.required],
        endAt: [null, Validators.required],
        discountType: ['percentage', Validators.required],
        // Fixed: include max(100) initially because default discountType is 'percentage'
        discountValue: [null, [Validators.required, Validators.min(1), Validators.max(100)]],
        maxDiscount: [null, [Validators.min(0)]],
        scope: ['all', Validators.required],
        categories: [[]],
        excludedCourses: [[]],
        theme: ['fire', Validators.required],
        colors: [null],
        isActive: [true],
      },
      { validators: [dateRangeValidator, categoriesRequiredValidator] }
    );

    this.syncFormSignals();
  }

  ngOnInit(): void {
    const browser = isPlatformBrowser(this.platformId);
    this.isBrowser.set(browser);

    if (browser) {
      this.mediaQuery = window.matchMedia('(max-width: 900px)');
      this.applyMobileMatch(this.mediaQuery.matches);
      this.mediaListener = (e: MediaQueryListEvent) => this.applyMobileMatch(e.matches);
      this.mediaQuery.addEventListener('change', this.mediaListener);
    }

    this.subs.add(
      this.courseService.getCategoryTree().subscribe({
        next: (res) => this.categories.set(res.success ? res.data || [] : []),
      })
    );

    const id = this.route.snapshot.paramMap.get('id');
    const duplicateId = this.route.snapshot.queryParamMap.get('duplicate');

    if (id) {
      this.isEditMode.set(true);
      this.campaignId.set(id);
      this.loadCampaign(id);
    } else if (duplicateId) {
      this.loadCampaign(duplicateId, true);
    }

    this.subs.add(
      this.form.get('scope')!.valueChanges.subscribe((scope) => {
        if (scope === 'all') {
          this.form.get('categories')?.setValue([]);
          this.categorySearch.set('');
        }
        this.form.updateValueAndValidity({ emitEvent: false });
        this.syncFormSignals();
      })
    );

    this.subs.add(
      this.form.get('discountType')!.valueChanges.subscribe((type) => {
        const dv = this.form.get('discountValue');
        const md = this.form.get('maxDiscount');
        if (type === 'percentage') {
          dv?.setValidators([Validators.required, Validators.min(1), Validators.max(100)]);
          md?.setValidators([Validators.min(0)]);
        } else {
          dv?.setValidators([Validators.required, Validators.min(1)]);
          md?.clearValidators();
          md?.setValue(null, { emitEvent: false });
        }
        dv?.updateValueAndValidity({ emitEvent: false });
        md?.updateValueAndValidity({ emitEvent: false });
        this.form.updateValueAndValidity({ emitEvent: false });
        this.syncFormSignals();
      })
    );

    this.subs.add(
      this.form.valueChanges.subscribe(() => this.syncFormSignals())
    );

    this.subs.add(
      this.form.statusChanges.subscribe(() => this.syncFormSignals())
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    if (this.mediaQuery && this.mediaListener) {
      this.mediaQuery.removeEventListener('change', this.mediaListener);
    }
    this.unlockBodyScroll();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isPreviewSheetOpen()) {
      this.closePreviewSheet();
    }
  }

  private applyMobileMatch(matches: boolean): void {
    this.isMobile.set(matches);
    this.previewViewport.set(matches ? 'mobile' : 'desktop');
    if (!matches && this.isPreviewSheetOpen()) {
      this.closePreviewSheet();
    }
  }

  private syncFormSignals(): void {
    this.livePreview.set(this.form.getRawValue());
    this.isFormValid.set(this.form.valid);
    this.isFormDirty.set(this.form.dirty);
    this.bumpRevision();
  }

  bumpRevision(): void {
    this.formRevision.update((n) => n + 1);
  }

  // ─── Mobile Stepper & Accordion Controls ───

  isSectionVisible(index: number): boolean {
    if (!this.isMobile() || this.mobileMode() === 'all') return true;
    return this.activeStep() === index;
  }

  isSectionCollapsed(id: CampaignStepId): boolean {
    if (!this.isMobile() || this.mobileMode() === 'steps') return false;
    return !this.expandedSections()[id];
  }

  onSectionHeaderClick(id: CampaignStepId): void {
    if (!this.isMobile() || this.mobileMode() !== 'all') return;
    this.expandedSections.update((curr) => ({ ...curr, [id]: !curr[id] }));
  }

  toggleMobileMode(): void {
    const next: MobileBuilderMode = this.mobileMode() === 'steps' ? 'all' : 'steps';
    this.mobileMode.set(next);
    if (next === 'all') {
      const currentId = this.currentStep().id;
      this.expandedSections.update((curr) => ({ ...curr, [currentId]: true }));
    }
  }

  goToStep(index: number): void {
    if (index < 0 || index >= this.steps.length) return;
    this.activeStep.set(index);
    const id = this.steps[index].id;

    if (this.mobileMode() === 'all') {
      this.expandedSections.update((curr) => ({ ...curr, [id]: true }));
      if (this.isBrowser()) {
        setTimeout(() => {
          document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 40);
      }
      return;
    }

    if (this.isBrowser()) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  nextStep(): void {
    const step = this.currentStep();
    // Touch current step fields so user sees errors right away if incomplete
    for (const name of step.controls) {
      this.form.get(name)?.markAsTouched();
    }
    this.bumpRevision();

    if (this.stepStatuses()[step.id].hasError) {
      this.toast.error(`لطفاً فیلدهای بخش «${step.shortLabel}» را تکمیل کنید`);
      return;
    }

    if (!this.isLastStep()) {
      this.goToStep(this.activeStep() + 1);
    }
  }

  prevStep(): void {
    if (this.activeStep() > 0) {
      this.goToStep(this.activeStep() - 1);
    }
  }

  private jumpToFirstInvalidStep(): void {
    const idx = this.steps.findIndex((step) => {
      if (step.id === 'timing' && this.form.hasError('dateRange')) return true;
      if (step.id === 'scope' && this.form.hasError('categoriesRequired')) return true;
      return step.controls.some((name) => this.form.get(name)?.invalid);
    });
    if (idx !== -1) {
      if (this.isMobile()) {
        this.goToStep(idx);
      } else if (this.isBrowser()) {
        document.getElementById(`section-${this.steps[idx].id}`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }
    }
  }

  // ─── Mobile Preview Bottom Sheet ───

  openPreviewSheet(): void {
    this.isPreviewSheetOpen.set(true);
    if (this.isBrowser()) {
      this.previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
  }

  closePreviewSheet(): void {
    this.isPreviewSheetOpen.set(false);
    this.unlockBodyScroll();
  }

  private unlockBodyScroll(): void {
    if (this.isBrowser()) {
      document.body.style.overflow = this.previousBodyOverflow;
    }
  }

  // ─── Quick Presets & Form Helpers ───

  applyQuickDuration(days: number): void {
    const existingStart = this.form.get('startAt')?.value;
    const start = existingStart ? new Date(existingStart) : new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + days * 86_400_000);
    end.setHours(23, 59, 59, 0);

    this.form.patchValue({ startAt: start, endAt: end });
    this.form.get('startAt')?.markAsDirty();
    this.form.get('endAt')?.markAsDirty();
    this.syncFormSignals();
  }

  setDiscountType(type: 'percentage' | 'fixed'): void {
    this.form.get('discountType')?.setValue(type);
    this.form.get('discountType')?.markAsDirty();
    this.syncFormSignals();
  }

  applyQuickDiscount(percent: number): void {
    this.form.get('discountValue')?.setValue(percent);
    this.form.get('discountValue')?.markAsDirty();
    this.form.get('discountValue')?.markAsTouched();
    this.syncFormSignals();
  }

  setScope(scope: 'all' | 'categories'): void {
    this.form.get('scope')?.setValue(scope);
    this.form.get('scope')?.markAsDirty();
    this.syncFormSignals();
  }

  formatNumber(value: number | string | null | undefined): string {
    if (value === null || value === undefined || value === '') return '';
    const num = Number(value);
    return isNaN(num) ? '' : num.toLocaleString('fa-IR');
  }

  // ─── Load Campaign ───

  loadCampaign(id: string, isDuplicate = false): void {
    this.isLoading.set(true);
    this.subs.add(
      this.api.get<Campaign>(`/campaigns/${id}`).subscribe({
        next: (res) => {
          if (res.success && res.data) {
            const c = res.data;
            this.form.patchValue({
              title: isDuplicate ? `${c.title} (کپی)`.slice(0, 100) : c.title,
              bannerText: c.bannerText,
              startAt: isDuplicate ? null : new Date(c.startAt),
              endAt: isDuplicate ? null : new Date(c.endAt),
              discountType: c.discountType,
              discountValue: c.discountValue,
              maxDiscount: c.discountType === 'percentage' ? c.maxDiscount : null,
              scope: c.scope,
              categories: c.categories || [],
              excludedCourses: c.excludedCourses || [],
              theme: c.theme,
              colors: c.colors ?? null,
              isActive: isDuplicate ? false : c.isActive,
            });
            this.form.markAsPristine();
            this.syncFormSignals();
          }
          this.isLoading.set(false);
        },
        error: () => {
          this.toast.error('خطا در بارگذاری کمپین');
          this.isLoading.set(false);
          if (!isDuplicate) this.router.navigate(['/admin/campaigns']);
        },
      })
    );
  }

  // ─── Categories Autocomplete ───

  displayCategory(cat: Category | string | null): string {
    if (!cat) return '';
    return typeof cat === 'string' ? cat : cat.name;
  }

  onCategorySearch(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.categorySearch.set(value);
  }

  clearCategorySearch(input: HTMLInputElement): void {
    this.categorySearch.set('');
    input.value = '';
    input.focus();
  }

  markCategoriesTouched(): void {
    this.form.get('categories')?.markAsTouched();
    this.bumpRevision();
  }

  addCategory(event: MatAutocompleteSelectedEvent, searchInput: HTMLInputElement): void {
    const category: Category = event.option.value;
    if (!category?._id) return;
    const ctrl = this.form.get('categories');
    const current: Category[] = ctrl?.value || [];
    if (!current.some((c) => c._id === category._id)) {
      ctrl?.setValue([...current, category]);
      ctrl?.markAsDirty();
      ctrl?.markAsTouched();
    }
    this.categorySearch.set('');
    searchInput.value = '';
    this.form.updateValueAndValidity();
    this.syncFormSignals();
  }

  removeCategory(category: Category): void {
    const ctrl = this.form.get('categories');
    const current: Category[] = ctrl?.value || [];
    ctrl?.setValue(current.filter((c) => c._id !== category._id));
    ctrl?.markAsDirty();
    ctrl?.markAsTouched();
    this.form.updateValueAndValidity();
    this.syncFormSignals();
  }

  hasError(controlName: string, errorName: string): boolean {
    const control = this.form.get(controlName);
    if (errorName === 'dateRange' || errorName === 'categoriesRequired') {
      return !!(this.form.hasError(errorName) && (control?.touched || control?.dirty));
    }
    return !!(control?.hasError(errorName) && (control?.touched || control?.dirty));
  }

  // ─── Theme & Custom Colors ───

  onThemePicked(theme: CampaignTheme): void {
    this.form.get('theme')?.setValue(theme);
    this.form.get('theme')?.markAsDirty();
    this.syncFormSignals();
  }

  onColorsPicked(colors: CampaignColors | null): void {
    this.form.get('colors')?.setValue(colors);
    this.form.get('colors')?.markAsDirty();
    this.syncFormSignals();
  }

  getThemeIconPreview(): string {
    const theme = this.livePreview().theme || 'fire';
    return this.themeOptions.find((t) => t.value === theme)?.icon || 'local_fire_department';
  }

  getThemeLabelPreview(): string {
    const theme = this.livePreview().theme || 'fire';
    return this.themeOptions.find((t) => t.value === theme)?.shortLabel || 'آتشین';
  }

  livePreviewStyle(): Record<string, string> {
    const colors = this.livePreview().colors as CampaignColors | null;
    if (!colors) return {};

    const gradient = (colors.gradient ?? []).filter(Boolean);
    const background = colors.background;
    const angle = colors.gradientAngle ?? 120;

    if (gradient.length >= 2) {
      const avg = averageColor(gradient);
      return {
        '--p-bg': buildGradient(gradient, angle),
        '--p-bg-color': gradient[0],
        '--p-text': readableTextColor(avg),
      };
    }

    if (background) {
      return {
        '--p-bg': `linear-gradient(${angle}deg, ${background} 0%, ${background} 100%)`,
        '--p-bg-color': background,
        '--p-text': readableTextColor(background),
      };
    }

    return {};
  }

  // ─── Submit & Navigation ───

  onSubmit(): void {
    if (this.isSubmitting()) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.bumpRevision();
      this.jumpToFirstInvalidStep();
      this.toast.error('لطفاً خطاهای فرم را برطرف کنید');
      return;
    }

    const value = this.form.getRawValue();
    const startAt = value.startAt instanceof Date ? value.startAt : new Date(value.startAt);
    const endAt = value.endAt instanceof Date ? value.endAt : new Date(value.endAt);

    if (isNaN(startAt.getTime()) || isNaN(endAt.getTime())) {
      this.toast.error('تاریخ‌های وارد شده معتبر نیستند');
      return;
    }

    this.isSubmitting.set(true);

    const categoryIds =
      value.scope === 'categories'
        ? (value.categories || []).map((c: Category) => c._id).filter(Boolean)
        : [];

    const excludedCourseIds = (value.excludedCourses || [])
      .map((c: any) => c._id || c)
      .filter(Boolean);

    const payload: any = {
      title: value.title?.trim(),
      bannerText: value.bannerText?.trim(),
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      discountType: value.discountType,
      discountValue: Number(value.discountValue),
      scope: value.scope,
      theme: value.theme,
      isActive: !!value.isActive,
    };

    if (value.scope === 'categories' && categoryIds.length > 0) {
      payload.categories = categoryIds;
    }

    if (excludedCourseIds.length > 0) {
      payload.excludedCourses = excludedCourseIds;
    }

    // Fixed: only send maxDiscount for percentage discounts
    if (
      value.discountType === 'percentage' &&
      value.maxDiscount !== null &&
      value.maxDiscount !== undefined &&
      value.maxDiscount !== ''
    ) {
      payload.maxDiscount = Number(value.maxDiscount);
    }

    const colors = value.colors as CampaignColors | null;
    if (colors) {
      const payloadColors: CampaignColors = {};
      if (colors.background) payloadColors.background = colors.background;
      if (colors.gradient && colors.gradient.length >= 2) {
        payloadColors.gradient = colors.gradient;
      }
      if (colors.gradientAngle !== undefined && colors.gradientAngle !== null) {
        payloadColors.gradientAngle = Number(colors.gradientAngle);
      }
      if (Object.keys(payloadColors).length > 0) {
        payload.colors = payloadColors;
      } else if (this.isEditMode()) {
        payload.colors = null;
      }
    } else if (this.isEditMode()) {
      payload.colors = null;
    }

    const request = this.isEditMode()
      ? this.api.put<Campaign>(`/campaigns/${this.campaignId()}`, payload)
      : this.api.post<Campaign>('/campaigns', payload);

    this.subs.add(
      request.subscribe({
        next: (res) => {
          if (res.success) {
            this.toast.success(this.isEditMode() ? 'به‌روزرسانی شد' : 'ایجاد شد');
            this.form.markAsPristine();
            this.syncFormSignals();
            this.router.navigate(['/admin/campaigns']);
          } else {
            this.toast.error(res.message || 'خطا در ذخیره');
          }
          this.isSubmitting.set(false);
        },
        error: (err) => {
          const validationErrors = err?.error?.errors;
          if (Array.isArray(validationErrors) && validationErrors.length > 0) {
            const errorMessages = validationErrors
              .map((e: any) => {
                const msg = e.message || e.msg || e;
                const field = e.path || e.param || e.field || '';
                return field ? `${field}: ${msg}` : msg;
              })
              .join('، ');
            this.toast.error(`خطای اعتبارسنجی: ${errorMessages}`);
          } else {
            this.toast.error(err?.error?.message || 'خطا در ذخیره');
          }
          this.isSubmitting.set(false);
        },
      })
    );
  }

  onCancel(): void {
    if (this.form.dirty) {
      this.showConfirmLeave.set(true);
      this.pendingNavigation.set(() => this.router.navigate(['/admin/campaigns']));
    } else {
      this.router.navigate(['/admin/campaigns']);
    }
  }

  confirmLeave(): void {
    this.showConfirmLeave.set(false);
    this.pendingNavigation()();
  }

  cancelLeave(): void {
    this.showConfirmLeave.set(false);
  }
}
