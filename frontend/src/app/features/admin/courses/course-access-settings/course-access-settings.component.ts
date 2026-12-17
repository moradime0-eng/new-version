/**
 * Course Access Settings Component
 * Admin interface for Sequential Access and Drip Content.
 * Mobile UX: 4-step focused flow, sticky stepper/save bar, and live preview sheet.
 */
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
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import type { Subscription } from 'rxjs';

import { CourseAccessService } from '../../../../core/services/course-access.service';
import { ToastService } from '../../../../core/services/toast.service';
import {
  AdminCourseAccessSettingsResponse,
  AdminCourseAccessSettingsRequest,
  SequentialAccessSettings,
  DripPolicy,
} from '../../../../core/models/course-access.model';

type DripForm = DripPolicy & { enabled: boolean };
type CourseAccessStepId = 'sequential' | 'drip' | 'advanced' | 'help';
type MobileSettingsMode = 'steps' | 'all';

interface CourseAccessStep {
  id: CourseAccessStepId;
  shortLabel: string;
  label: string;
  icon: string;
}

interface DripPreviewItem {
  time: string;
  label: string;
  first: boolean;
}

@Component({
  selector: 'app-course-access-settings',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  templateUrl: './course-access-settings.component.html',
  styleUrl: './course-access-settings.component.scss',
})
export class CourseAccessSettingsComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private courseAccessService = inject(CourseAccessService);
  private toastService = inject(ToastService);
  private platformId = inject(PLATFORM_ID);

  private loadSub?: Subscription;
  private saveSub?: Subscription;
  private mediaQuery: MediaQueryList | null = null;
  private mediaListener: ((event: MediaQueryListEvent) => void) | null = null;
  private previousBodyOverflow = '';

  readonly steps: CourseAccessStep[] = [
    { id: 'sequential', shortLabel: 'ترتیبی', label: 'دسترسی ترتیبی', icon: 'swap_vert' },
    { id: 'drip', shortLabel: 'دریپ', label: 'دریپ محتوا', icon: 'schedule' },
    { id: 'advanced', shortLabel: 'پیشرفته', label: 'تنظیمات پیشرفته', icon: 'tune' },
    { id: 'help', shortLabel: 'راهنما', label: 'راهنما و مثال‌ها', icon: 'lightbulb' },
  ];

  readonly intervalOptions = [
    { value: 1, label: 'هر ۱ ساعت' },
    { value: 2, label: 'هر ۲ ساعت' },
    { value: 4, label: 'هر ۴ ساعت' },
    { value: 6, label: 'هر ۶ ساعت' },
    { value: 8, label: 'هر ۸ ساعت' },
    { value: 12, label: 'هر ۱۲ ساعت' },
    { value: 24, label: 'هر ۲۴ ساعت (روزانه)' },
    { value: 48, label: 'هر ۴۸ ساعت' },
    { value: 72, label: 'هر ۷۲ ساعت' },
    { value: 168, label: 'هر ۱۶۸ ساعت (هفتگی)' },
  ];

  readonly lessonsPerIntervalOptions = [
    { value: 1, label: '۱ درس در هر بازه' },
    { value: 2, label: '۲ درس در هر بازه' },
    { value: 3, label: '۳ درس در هر بازه' },
    { value: 5, label: '۵ درس در هر بازه' },
    { value: 10, label: '۱۰ درس در هر بازه' },
  ];

  courseId = signal<string>('');
  isBrowser = signal(false);
  isMobile = signal(false);
  isLoading = signal(true);
  isSaving = signal(false);
  error = signal<string | null>(null);

  sequentialAccess = signal<SequentialAccessSettings>({
    enabled: false,
    requirePreviousCompletion: true,
  });

  dripContent = signal<DripForm>({
    enabled: false,
    lessonsPerInterval: 1,
    intervalHours: 24,
    requirePreviousCompletion: true,
    releaseAtSpecificTime: undefined,
  });

  allowEnrollmentOverride = signal(false);
  originalSettings = signal<AdminCourseAccessSettingsResponse | null>(null);

  // Mobile experience state
  mobileMode = signal<MobileSettingsMode>('steps');
  activeStep = signal(0);
  expandedSections = signal<Record<CourseAccessStepId, boolean>>({
    sequential: true,
    drip: false,
    advanced: false,
    help: false,
  });
  isPreviewSheetOpen = signal(false);

  currentStep = computed(() => this.steps[this.activeStep()] ?? this.steps[0]);
  isLastStep = computed(() => this.activeStep() === this.steps.length - 1);

  hasChanges = computed(() => {
    const original = this.originalSettings();
    if (!original) return false;

    const seq = this.sequentialAccess();
    const drip = this.dripContent();
    const originalDrip = original.dripContent as DripPolicy & { enabled?: boolean };

    return (
      seq.enabled !== original.sequentialAccess.enabled ||
      seq.requirePreviousCompletion !== original.sequentialAccess.requirePreviousCompletion ||
      drip.enabled !== Boolean(originalDrip.enabled) ||
      drip.lessonsPerInterval !== originalDrip.lessonsPerInterval ||
      drip.intervalHours !== originalDrip.intervalHours ||
      drip.requirePreviousCompletion !== originalDrip.requirePreviousCompletion ||
      (drip.releaseAtSpecificTime || '') !== (originalDrip.releaseAtSpecificTime || '') ||
      this.allowEnrollmentOverride() !== Boolean(original.allowEnrollmentOverride)
    );
  });

  canReset = computed(() => this.hasChanges());
  canSave = computed(() => this.hasChanges() && this.isDripValid());

  isDripValid = computed(() => {
    const drip = this.dripContent();
    if (!drip.enabled) return true;
    if (!Number.isInteger(drip.lessonsPerInterval) || drip.lessonsPerInterval <= 0) return false;
    if (!Number.isInteger(drip.intervalHours) || drip.intervalHours <= 0) return false;
    if (!this.lessonsPerIntervalOptions.some((o) => o.value === drip.lessonsPerInterval)) return false;
    if (!this.intervalOptions.some((o) => o.value === drip.intervalHours)) return false;
    const time = drip.releaseAtSpecificTime;
    return !time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  });

  dripDescription = computed(() => {
    const drip = this.dripContent();
    if (!drip.enabled) return '';
    const interval =
      drip.intervalHours % 24 === 0
        ? `${this.toFa(drip.intervalHours / 24)} روز`
        : `${this.toFa(drip.intervalHours)} ساعت`;
    return `هر ${interval}، ${this.toFa(drip.lessonsPerInterval)} درس آزاد می‌شود`;
  });

  dripPreview = computed<DripPreviewItem[]>(() => {
    const drip = this.dripContent();
    if (!drip.enabled || !this.isDripValid()) return [];

    const items: DripPreviewItem[] = [];
    const previewIntervals = 4;
    const releaseTime = drip.releaseAtSpecificTime;
    for (let index = 0; index < previewIntervals; index++) {
      const start = index * drip.lessonsPerInterval + 1;
      const end = (index + 1) * drip.lessonsPerInterval;
      const label =
        start === end
          ? `درس ${this.toFa(start)}`
          : `درس ${this.toFa(start)} تا ${this.toFa(end)}`;

      let time = this.formatOffset(index * drip.intervalHours);
      if (releaseTime) {
        const releaseLabel = `${this.toFa(releaseTime)} به وقت UTC`;
        time = index === 0 ? `روز ثبت‌نام · ${releaseLabel}` : `${time} · ساعت ${releaseLabel}`;
      }

      items.push({ time, label, first: index === 0 });
    }
    return items;
  });

  completedSteps = computed(() => this.steps.filter((step) => this.stepComplete(step.id)).length);
  progressPercent = computed(() => Math.round((this.completedSteps() / this.steps.length) * 100));

  ngOnInit(): void {
    this.isBrowser.set(isPlatformBrowser(this.platformId));

    if (this.isBrowser()) {
      this.mediaQuery = window.matchMedia('(max-width: 900px)');
      this.applyMobileMatch(this.mediaQuery.matches);
      this.mediaListener = (event: MediaQueryListEvent) => this.applyMobileMatch(event.matches);
      this.mediaQuery.addEventListener('change', this.mediaListener);
    }

    const id = this.route.snapshot.paramMap.get('courseId') || '';
    this.courseId.set(id);
    if (id) {
      this.loadSettings();
    } else {
      this.error.set('شناسه دوره یافت نشد');
      this.isLoading.set(false);
    }
  }

  ngOnDestroy(): void {
    this.loadSub?.unsubscribe();
    this.saveSub?.unsubscribe();
    if (this.mediaQuery && this.mediaListener) {
      this.mediaQuery.removeEventListener('change', this.mediaListener);
    }
    this.unlockBodyScroll();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isPreviewSheetOpen()) this.closePreviewSheet();
  }

  private applyMobileMatch(matches: boolean): void {
    this.isMobile.set(matches);
    if (!matches && this.isPreviewSheetOpen()) this.closePreviewSheet();
  }

  loadSettings(): void {
    if (!this.isBrowser()) return;

    if (!this.courseId()) {
      this.error.set('شناسه دوره یافت نشد');
      this.isLoading.set(false);
      return;
    }

    this.loadSub?.unsubscribe();
    this.isLoading.set(true);
    this.error.set(null);

    this.loadSub = this.courseAccessService.getAdminAccessSettings(this.courseId()).subscribe({
      next: (settings) => {
        this.applySettings(settings);
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set(err?.error?.message || 'خطا در بارگذاری تنظیمات دسترسی');
        this.isLoading.set(false);
      },
    });
  }

  saveSettings(): void {
    if (this.isSaving() || !this.hasChanges()) return;
    if (!this.isDripValid()) {
      this.toastService.error('لطفاً تعداد درس، بازه زمانی و ساعت آزادسازی را بررسی کنید');
      this.goToStep(1);
      return;
    }

    const seq = this.sequentialAccess();
    const drip = this.dripContent();
    // Extra fields are intentionally retained for the current backend contract.
    const request = {
      sequentialAccess: { ...seq },
      dripContent: {
        enabled: drip.enabled,
        lessonsPerInterval: drip.lessonsPerInterval,
        intervalHours: drip.intervalHours,
        requirePreviousCompletion: drip.requirePreviousCompletion,
        releaseAtSpecificTime: drip.releaseAtSpecificTime || undefined,
      },
      allowEnrollmentOverride: this.allowEnrollmentOverride(),
    } as AdminCourseAccessSettingsRequest;

    this.isSaving.set(true);
    this.error.set(null);
    this.saveSub?.unsubscribe();
    this.saveSub = this.courseAccessService
      .updateAdminAccessSettings(this.courseId(), request)
      .subscribe({
        next: (settings) => {
          this.applySettings(settings);
          this.isSaving.set(false);
          this.toastService.success('تنظیمات دسترسی با موفقیت ذخیره شد');
        },
        error: (err) => {
          this.error.set(err?.error?.message || 'خطا در ذخیره تنظیمات');
          this.isSaving.set(false);
        },
      });
  }

  resetForm(): void {
    const original = this.originalSettings();
    if (!original) return;
    this.applySettings(original);
    this.toastService.info('تغییرات بازنشانی شد');
  }

  goBack(): void {
    this.router.navigate(['/admin/courses']);
  }

  // ─── Mobile stepper / accordion ───

  isSectionVisible(index: number): boolean {
    if (!this.isMobile() || this.mobileMode() === 'all') return true;
    return this.activeStep() === index;
  }

  isSectionCollapsed(id: CourseAccessStepId): boolean {
    return this.isMobile() && this.mobileMode() === 'all' && !this.expandedSections()[id];
  }

  onSectionHeaderClick(id: CourseAccessStepId): void {
    if (!this.isMobile() || this.mobileMode() !== 'all') return;
    this.expandedSections.update((current) => ({ ...current, [id]: !current[id] }));
  }

  toggleMobileMode(): void {
    this.mobileMode.update((mode) => (mode === 'steps' ? 'all' : 'steps'));
    if (this.mobileMode() === 'all') {
      const id = this.currentStep().id;
      this.expandedSections.update((current) => ({ ...current, [id]: true }));
    }
  }

  goToStep(index: number): void {
    if (index < 0 || index >= this.steps.length) return;
    this.activeStep.set(index);
    const stepId = this.steps[index].id;

    if (this.mobileMode() === 'all') {
      this.expandedSections.update((current) => ({ ...current, [stepId]: true }));
      if (this.isBrowser()) {
        setTimeout(() => {
          document.getElementById(`cas-section-${stepId}`)?.scrollIntoView({
            behavior: 'smooth',
            block: 'start',
          });
        }, 40);
      }
      return;
    }

    if (this.isBrowser()) {
      document
        .getElementById(`cas-step-pill-${stepId}`)
        ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  nextStep(): void {
    const step = this.currentStep();
    if (step.id === 'drip' && !this.isDripValid()) {
      this.toastService.error('لطفاً تنظیمات دریپ را بررسی کنید');
      return;
    }
    if (this.activeStep() < this.steps.length - 1) this.goToStep(this.activeStep() + 1);
  }

  prevStep(): void {
    if (this.activeStep() > 0) this.goToStep(this.activeStep() - 1);
  }

  stepComplete(id: CourseAccessStepId): boolean {
    switch (id) {
      case 'sequential':
      case 'advanced':
      case 'help':
        return true;
      case 'drip':
        return this.isDripValid();
    }
  }

  private unlockBodyScroll(): void {
    if (this.isBrowser()) document.body.style.overflow = this.previousBodyOverflow;
  }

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

  // ─── Form setter helpers ───

  setSequentialEnabled(enabled: boolean): void {
    this.sequentialAccess.update((settings) => ({ ...settings, enabled }));
  }

  setSequentialRequirePreviousCompletion(requirePreviousCompletion: boolean): void {
    this.sequentialAccess.update((settings) => ({ ...settings, requirePreviousCompletion }));
  }

  setDripEnabled(enabled: boolean): void {
    this.dripContent.update((settings) => ({ ...settings, enabled }));
  }

  setDripLessonsPerInterval(lessonsPerInterval: number): void {
    this.dripContent.update((settings) => ({ ...settings, lessonsPerInterval: Number(lessonsPerInterval) }));
  }

  setDripIntervalHours(intervalHours: number): void {
    this.dripContent.update((settings) => ({ ...settings, intervalHours: Number(intervalHours) }));
  }

  setDripRequirePreviousCompletion(requirePreviousCompletion: boolean): void {
    this.dripContent.update((settings) => ({ ...settings, requirePreviousCompletion }));
  }

  onReleaseTimeChange(value: string): void {
    this.dripContent.update((settings) => ({
      ...settings,
      releaseAtSpecificTime: value === '' ? undefined : value,
    }));
  }

  setAllowEnrollmentOverride(allow: boolean): void {
    this.allowEnrollmentOverride.set(allow);
  }

  toFa(value: number | string): string {
    return Number(value).toLocaleString('fa-IR');
  }

  // ─── Private helpers ───

  private applySettings(settings: AdminCourseAccessSettingsResponse): void {
    this.originalSettings.set(settings);
    this.sequentialAccess.set({ ...settings.sequentialAccess });

    const savedDrip = settings.dripContent as DripPolicy & { enabled?: boolean };
    this.dripContent.set({
      enabled: Boolean(savedDrip.enabled),
      lessonsPerInterval: savedDrip.lessonsPerInterval || 1,
      intervalHours: savedDrip.intervalHours || 24,
      requirePreviousCompletion: savedDrip.requirePreviousCompletion ?? true,
      releaseAtSpecificTime: savedDrip.releaseAtSpecificTime || undefined,
    });
    this.allowEnrollmentOverride.set(Boolean(settings.allowEnrollmentOverride));
  }

  private formatOffset(hours: number): string {
    if (hours === 0) return 'از همان لحظه ثبت‌نام';
    if (hours % 24 === 0) {
      const days = hours / 24;
      return days === 1 ? '۱ روز بعد' : `${this.toFa(days)} روز بعد`;
    }
    return `${this.toFa(hours)} ساعت بعد`;
  }
}
