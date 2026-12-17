import { Component, OnDestroy, OnInit, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ApiService } from '../../../core/services/api.service';
import { Course } from '../../../core/models/course.model';
import { TomanPipe } from '../../../shared/pipes/toman.pipe';
import { JalaliDatePipe } from '../../../shared/pipes/jalali-date.pipe';
import { SanitizeHtmlPipe } from '../../../shared/pipes/sanitize-html.pipe';
import { ImageFallbackDirective } from '../../../shared/directives/image-fallback.directive';
import { environment } from '../../../../environments/environment.development';
import { RichTextEditorComponent } from '../../../shared/components/rich-text-editor/rich-text-editor.component';

type CourseStatus = 'pending' | 'published' | 'rejected' | 'draft' | 'all';

interface StatusFilter {
  value: CourseStatus;
  label: string;
  icon: string;
  color: string;
}

@Component({
  selector: 'app-admin-courses',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatIconModule,
    TomanPipe,
    JalaliDatePipe,
    SanitizeHtmlPipe,
    ImageFallbackDirective,
    RichTextEditorComponent,
  ],
  templateUrl: './admin-courses.component.html',
  styleUrl: './admin-courses.component.scss',
})
export class AdminCoursesComponent implements OnInit, OnDestroy {
  private platformId = inject(PLATFORM_ID);
  private subscriptions = new Subscription();
  private loadSub?: Subscription;
  private statsSub?: Subscription;
  private mediaQuery?: MediaQueryList;
  private mediaListener?: (event: MediaQueryListEvent) => void;
  private previousBodyOverflow = '';

  courses = signal<Course[]>([]);
  isLoading = signal(true);
  isBrowser = signal(false);
  isMobile = signal(false);
  mobileDensity = signal<'compact' | 'detailed'>('compact');
  filterStatus = signal<CourseStatus>('pending');
  searchQuery = signal('');
  sortBy = signal('newest');
  viewMode = signal<'list' | 'grid'>('list');

  selectedCourse = signal<any>(null);
  selectedCourseForSheet = signal<any>(null);
  showRejectModal = signal(false);
  rejectReason = signal('');
  processingId = signal<string | null>(null);

  showDeleteModal = signal(false);
  deleteReason = signal('');
  readonly deleteError = signal('');
  loadError = signal('');
  actionError = signal('');

  totalPending = signal(0);
  totalPublished = signal(0);
  totalRejected = signal(0);
  totalDraft = signal(0);
  totalAll = computed(
    () => this.totalPending() + this.totalPublished() + this.totalRejected() + this.totalDraft()
  );

  statusFilters: StatusFilter[] = [
    { value: 'all', label: 'همه', icon: 'apps', color: 'primary' },
    { value: 'pending', label: 'در انتظار', icon: 'schedule', color: 'amber' },
    { value: 'published', label: 'منتشر شده', icon: 'check_circle', color: 'green' },
    { value: 'rejected', label: 'رد شده', icon: 'cancel', color: 'red' },
    { value: 'draft', label: 'پیش‌نویس', icon: 'edit_note', color: 'slate' },
  ];

  sortOptions = [
    { value: 'newest', label: 'جدیدترین' },
    { value: 'oldest', label: 'قدیمی‌ترین' },
    { value: 'price_high', label: 'گران‌ترین' },
    { value: 'price_low', label: 'ارزان‌ترین' },
    { value: 'title', label: 'الفبایی' },
  ];

  quickReasons = [
    { label: 'کیفیت ویدیو', value: '<p>کیفیت ویدیوها مناسب نیست و نیاز به ضبط مجدد دارد.</p>' },
    { label: 'محتوای ناقص', value: '<p>محتوای دوره ناقص است و بخش‌های مهم پوشش داده نشده.</p>' },
    { label: 'کیفیت صدا', value: '<p>صدای ضبط شده کیفیت مناسبی ندارد.</p>' },
    { label: 'توضیحات کم', value: '<p>توضیحات دوره کافی نیست و باید تکمیل شود.</p>' },
  ];

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.isBrowser.set(isPlatformBrowser(this.platformId));
    if (this.isBrowser()) {
      this.mediaQuery = window.matchMedia('(max-width: 900px)');
      this.applyMobileMatch(this.mediaQuery.matches);
      this.mediaListener = (event) => this.applyMobileMatch(event.matches);
      this.mediaQuery.addEventListener('change', this.mediaListener);
    }
    this.loadCourses();
    this.loadStats();
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.loadSub?.unsubscribe();
    this.statsSub?.unsubscribe();
    if (this.mediaQuery && this.mediaListener) {
      this.mediaQuery.removeEventListener('change', this.mediaListener);
    }
    this.unlockBodyScroll();
  }

  private applyMobileMatch(matches: boolean): void {
    this.isMobile.set(matches);
    if (!matches) this.closeCourseSheet();
  }

  refreshAll(): void {
    this.loadCourses();
    this.loadStats();
  }

  loadCourses(): void {
    this.loadSub?.unsubscribe();
    this.isLoading.set(true);
    this.loadError.set('');
    const params: Record<string, any> = { limit: 50 };
    if (this.filterStatus() !== 'all') params['status'] = this.filterStatus();

    this.loadSub = this.api.getPaginated<Course>('/courses', params).subscribe({
      next: (res) => {
        const rows = res.data ?? [];
        this.courses.set(rows.map((course: any) => this.normalizeCourse(course)));
        this.isLoading.set(false);
      },
      error: (error) => {
        this.loadError.set(error?.error?.message || error?.message || 'خطا در بارگذاری دوره‌ها');
        this.isLoading.set(false);
      },
    });
  }

  loadStats(): void {
    this.statsSub?.unsubscribe();
    const statuses: CourseStatus[] = ['pending', 'published', 'rejected', 'draft'];
    this.statsSub = new Subscription();
    statuses.forEach((status) => {
      this.statsSub?.add(
        this.api.getPaginated<Course>('/courses', { status, limit: 1 }).subscribe({
          next: (res: any) => {
            const total =
              res.meta?.total ?? res.total ?? res.pagination?.total ?? res.data?.length ?? 0;
            switch (status) {
              case 'pending':
                this.totalPending.set(total);
                break;
              case 'published':
                this.totalPublished.set(total);
                break;
              case 'rejected':
                this.totalRejected.set(total);
                break;
              case 'draft':
                this.totalDraft.set(total);
                break;
            }
          },
        })
      );
    });
  }

  private normalizeCourse(course: any): any {
    if (!course) return course;
    const instructor = course.instructor
      ? { ...course.instructor, avatar: this.resolveMediaUrl(course.instructor.avatar) }
      : course.instructor;
    return { ...course, thumbnail: this.resolveMediaUrl(course.thumbnail), instructor };
  }

  resolveMediaUrl(raw: unknown): string | null {
    if (raw == null) return null;
    let url = '';
    if (typeof raw === 'string') url = raw.trim();
    else if (typeof raw === 'object') {
      const object = raw as Record<string, unknown>;
      url = String(object['url'] ?? object['path'] ?? object['secure_url'] ?? object['src'] ?? '').trim();
    }
    if (!url || url === 'null' || url === 'undefined') return null;
    if (url.startsWith('data:image/')) return url;
    if (url.startsWith('data:')) return null;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    if (url.startsWith('//')) return `https:${url}`;
    const base = this.getMediaBaseUrl();
    return url.startsWith('/') ? `${base}${url}` : `${base}/${url}`;
  }

  private getMediaBaseUrl(): string {
    if (environment.socketUrl) return environment.socketUrl.replace(/\/$/, '');
    if (environment.apiUrl) {
      return environment.apiUrl
        .replace(/\/api\/v1\/?$/, '')
        .replace(/\/api\/?$/, '')
        .replace(/\/$/, '');
    }
    return environment.socketUrl || 'https://homayoon.academy';
  }

  setFilter(status: CourseStatus): void {
    if (this.filterStatus() === status) return;
    this.filterStatus.set(status);
    this.loadCourses();
  }

  resetFilters(): void {
    this.searchQuery.set('');
    this.filterStatus.set('all');
    this.loadCourses();
  }

  countFor(status: CourseStatus): number {
    switch (status) {
      case 'all':
        return this.totalAll();
      case 'pending':
        return this.totalPending();
      case 'published':
        return this.totalPublished();
      case 'rejected':
        return this.totalRejected();
      case 'draft':
        return this.totalDraft();
      default:
        return 0;
    }
  }

  toggleMobileDensity(): void {
    this.mobileDensity.update((value) => (value === 'compact' ? 'detailed' : 'compact'));
  }

  approveCourse(course: any): void {
    if (!course?._id || this.processingId()) return;
    this.processingId.set(course._id);
    this.actionError.set('');
    this.subscriptions.add(
      this.api
        .put<any>(`/courses/${course._id}`, { status: 'published', rejectionReason: null })
        .subscribe({
          next: (response) => {
            const updated = this.normalizeCourse(
              response?.data || { ...course, status: 'published', rejectionReason: null }
            );
            this.patchLocalCourse(updated);
            this.processingId.set(null);
            this.closeCourseSheet();
            this.loadCourses();
            this.loadStats();
          },
          error: (error) => {
            this.processingId.set(null);
            this.actionError.set(
              error?.error?.message || error?.message || 'تأیید دوره انجام نشد. دوباره تلاش کنید.'
            );
          },
        })
    );
  }

  openRejectModal(course: any): void {
    this.selectedCourse.set(course);
    this.rejectReason.set('');
    this.showRejectModal.set(true);
    this.lockBodyScroll();
  }

  openRejectFromSheet(course: any): void {
    this.closeCourseSheet();
    this.openRejectModal(course);
  }

  closeRejectModal(): void {
    this.showRejectModal.set(false);
    this.selectedCourse.set(null);
    this.rejectReason.set('');
    this.unlockBodyScroll();
  }

  canSubmitReject(): boolean {
    return !!this.selectedCourse() && this.rejectReasonText().length >= 5 && !this.processingId();
  }

  private rejectReasonText(): string {
    return this.rejectReason()
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .trim();
  }

  applyQuickReason(html: string): void {
    this.rejectReason.set(html);
    this.onRejectReasonChange(html);
  }

  confirmReject(): void {
    const course = this.selectedCourse();
    const reason = this.rejectReason().trim();
    if (!course || this.rejectReasonText().length < 5 || this.processingId()) return;
    this.processingId.set(course._id);
    this.actionError.set('');
    this.subscriptions.add(
      this.api
        .put<any>(`/courses/${course._id}`, { status: 'rejected', rejectionReason: reason })
        .subscribe({
          next: (response) => {
            const updated = this.normalizeCourse(
              response?.data || { ...course, status: 'rejected', rejectionReason: reason }
            );
            this.patchLocalCourse(updated);
            this.processingId.set(null);
            this.closeRejectModal();
            this.loadCourses();
            this.loadStats();
          },
          error: (error) => {
            this.processingId.set(null);
            this.actionError.set(
              error?.error?.message || error?.message || 'رد دوره انجام نشد. دوباره تلاش کنید.'
            );
          },
        })
    );
  }

  onRejectReasonChange(html: string): void {
    this.rejectReason.set(html);
  }

  openDeleteModal(course: any): void {
    this.deleteError.set('');
    this.selectedCourse.set(course);
    this.deleteReason.set('');
    this.showDeleteModal.set(true);
    this.lockBodyScroll();
  }

  openDeleteFromSheet(course: any): void {
    this.closeCourseSheet();
    this.openDeleteModal(course);
  }

  closeDeleteModal(): void {
    this.showDeleteModal.set(false);
    this.selectedCourse.set(null);
    this.deleteReason.set('');
    this.unlockBodyScroll();
  }

  confirmDelete(): void {
    const course = this.selectedCourse();
    if (!course || this.processingId()) return;
    this.deleteError.set('');
    this.processingId.set(course._id);
    const reason = this.deleteReason().trim();
    this.subscriptions.add(
      this.api
        .delete<any>(`/courses/${course._id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`)
        .subscribe({
          next: () => {
            this.processingId.set(null);
            this.closeDeleteModal();
            this.loadCourses();
            this.loadStats();
          },
          error: (error) => {
            this.processingId.set(null);
            this.deleteError.set(
              error?.error?.message || error?.message || 'حذف دوره کامل نشد. دوباره تلاش کنید.'
            );
          },
        })
    );
  }

  private patchLocalCourse(updated: any): void {
    this.courses.update((list) =>
      list.map((item: any) => (item._id === updated._id ? updated : item))
    );
    if (this.selectedCourseForSheet()?._id === updated._id) {
      this.selectedCourseForSheet.set(updated);
    }
  }

  openCourseSheet(course: any): void {
    if (!this.isMobile()) return;
    this.selectedCourseForSheet.set(course);
    this.lockBodyScroll();
  }

  closeCourseSheet(): void {
    this.selectedCourseForSheet.set(null);
    this.unlockBodyScroll();
  }

  private lockBodyScroll(): void {
    if (!this.isBrowser()) return;
    this.previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }

  private unlockBodyScroll(): void {
    if (this.isBrowser()) document.body.style.overflow = this.previousBodyOverflow;
  }

  displayedCourses = computed(() => {
    let list = this.courses();
    const query = this.searchQuery().trim().toLowerCase();
    if (query) {
      list = list.filter(
        (course: any) =>
          course.title?.toLowerCase().includes(query) ||
          course.instructor?.fullName?.toLowerCase().includes(query) ||
          course.slug?.toLowerCase().includes(query) ||
          course.category?.name?.toLowerCase().includes(query)
      );
    }
    const sort = this.sortBy();
    return [...list].sort((a: any, b: any) => {
      switch (sort) {
        case 'newest':
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'price_high':
          return (b.price || 0) - (a.price || 0);
        case 'price_low':
          return (a.price || 0) - (b.price || 0);
        case 'title':
          return (a.title || '').localeCompare(b.title || '', 'fa');
        default:
          return 0;
      }
    });
  });

  currentFilterInfo = computed(() =>
    this.statusFilters.find((filter) => filter.value === this.filterStatus())
  );

  emptyStateText(): string {
    if (this.searchQuery()) return 'عبارت جستجو یا فیلتر وضعیت را تغییر دهید.';
    switch (this.filterStatus()) {
      case 'pending':
        return 'در حال حاضر دوره‌ای برای بررسی وجود ندارد. دوره‌های ارسال‌شده مدرسان اینجا نمایش داده می‌شود.';
      case 'published':
        return 'هنوز دوره‌ای منتشر نشده است.';
      case 'rejected':
        return 'دوره رد شده‌ای وجود ندارد.';
      case 'draft':
        return 'پیش‌نویسی از دوره‌ها وجود ندارد.';
      default:
        return 'اولین دوره را ایجاد کنید تا در این فهرست نمایش داده شود.';
    }
  }

  statusLabel(status: string): string {
    switch (status) {
      case 'pending':
        return 'در انتظار';
      case 'published':
        return 'منتشر شده';
      case 'rejected':
        return 'رد شده';
      case 'draft':
        return 'پیش‌نویس';
      default:
        return status || 'نامشخص';
    }
  }

  statusIcon(status: string): string {
    switch (status) {
      case 'pending':
        return 'schedule';
      case 'published':
        return 'check_circle';
      case 'rejected':
        return 'cancel';
      case 'draft':
        return 'edit_note';
      default:
        return 'inbox';
    }
  }

  toFa(value: number | string): string {
    return Number(value || 0).toLocaleString('fa-IR');
  }

  get skeletonArray(): number[] {
    return [0, 1, 2, 3];
  }

  trackByCourse(index: number, course: any): string {
    return course._id || index.toString();
  }

  levelLabel(level?: string): string {
    switch (level) {
      case 'beginner':
        return 'مبتدی';
      case 'intermediate':
        return 'متوسط';
      case 'advanced':
        return 'پیشرفته';
      default:
        return level || '';
    }
  }
}