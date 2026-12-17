import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, EMPTY, map, of, startWith, Subject, switchMap, tap } from 'rxjs';

import {
  ICourseNode,
  ICourseRef,
  ILearningPath,
  ILearningPathEnrollment,
  IStage,
  LearningPathService,
} from '../../../services/learning-path.service';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { DurationPipe } from '../../../shared/pipes/duration.pipe';
import { FaDurationSecondsPipe } from '../../../shared/pipes/fa-duration-seconds.pipe';
import { FaNumPipe } from '../../../shared/pipes/fa-num.pipe';

type Difficulty = 'beginner' | 'intermediate' | 'advanced' | 'mixed';

interface DifficultyMeta {
  label: string;
  color: string;
  icon: string;
}

interface StageSummary {
  courseCount: number;
  progress: number;
  duration: number;
  completed: boolean;
  requiredCount: number;
}

@Component({
  selector: 'app-learning-path-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, MatIconModule, DurationPipe, FaDurationSecondsPipe, FaNumPipe],
  templateUrl: './learning-path-detail.component.html',
  styleUrls: ['./learning-path-detail.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningPathDetailComponent implements OnInit, AfterViewInit {
  private readonly lpService = inject(LearningPathService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  private readonly isBrowser = isPlatformBrowser(this.platformId);
  private readonly reloadRequests = new Subject<void>();

  // ───────────── Constants ─────────────
  readonly ringCircumference = 100;
  readonly stageSentinelOffset = 200;

  readonly difficultyMeta: Record<Difficulty, DifficultyMeta> = {
    beginner: { label: 'مبتدی', color: '#0f9d58', icon: '🌱' },
    intermediate: { label: 'متوسط', color: '#d97706', icon: '📈' },
    advanced: { label: 'پیشرفته', color: '#e11d48', icon: '🔥' },
    mixed: { label: 'ترکیبی', color: '#7c3aed', icon: '🧩' },
  };

  readonly isAuthenticated = this.authService.isAuthenticated;

  // ───────────── State ─────────────
  readonly path = signal<ILearningPath | null>(null);
  readonly enrollment = signal<ILearningPathEnrollment | null>(null);
  readonly loading = signal(true);
  readonly enrolling = signal(false);
  readonly isBookmarked = signal(false);
  readonly completedCourseIds = signal<ReadonlySet<string>>(new Set());
  readonly collapsedStages = signal<ReadonlySet<number>>(new Set());
  readonly activeStageIndex = signal(0);
  readonly showStickyNav = signal(false);
  readonly suggestions = signal<ILearningPath[]>([]);
  readonly relatedLoading = signal(false);
  readonly relatedLoadFailed = signal(false);

  // ───────────── Derived state ─────────────
  readonly stages = computed<IStage[]>(() => this.path()?.stages ?? []);
  readonly topStages = computed<IStage[]>(() => this.stages().slice(0, 5));
  readonly isEnrolled = computed(() => this.enrollment() !== null);

  readonly stageSummaries = computed<StageSummary[]>(() => {
    const done = this.completedCourseIds();
    return this.stages().map((stage) => {
      const nodes = stage.courses ?? [];
      const required = nodes.filter((c) => c.isRequired);
      const completed = required.filter((c) => done.has(this.courseId(c))).length;
      const progress = required.length ? Math.round((completed / required.length) * 100) : 0;
      return {
        courseCount: nodes.length,
        progress,
        duration: nodes.reduce((sum, c) => sum + this.courseDuration(c), 0),
        completed: required.length > 0 && completed === required.length,
        requiredCount: required.length,
      };
    });
  });

  readonly totalRequiredCourses = computed(() =>
    this.stageSummaries().reduce((sum, s) => sum + s.requiredCount, 0),
  );

  readonly completedStages = computed(() => this.stageSummaries().filter((s) => s.completed).length);

  readonly completedRequiredCourses = computed(() => {
    const done = this.completedCourseIds();
    return this.stages().reduce(
      (sum, stage) =>
        sum + (stage.courses ?? []).filter((c) => c.isRequired && done.has(this.courseId(c))).length,
      0,
    );
  });

  readonly overallProgress = computed(() => {
    const serverProgress = this.enrollment()?.progress;
    if (serverProgress != null) return Math.min(100, Math.max(0, serverProgress));
    const total = this.totalRequiredCourses();
    return total ? Math.round((this.completedRequiredCourses() / total) * 100) : 0;
  });

  readonly totalCoursesCount = computed(() => {
    const fromStages = this.stages().reduce((sum, s) => sum + (s.courses?.length ?? 0), 0);
    return fromStages || this.path()?.totalCourses || 0;
  });

  readonly allExpanded = computed(() => this.collapsedStages().size === 0);

  readonly currentDifficulty = computed<DifficultyMeta>(() => this.metaOf(this.path()?.difficulty));

  /** مرحلهٔ بعدی که هنوز کامل نشده */
  readonly nextStageIndex = computed(() => {
    const index = this.stageSummaries().findIndex((s) => s.requiredCount > 0 && !s.completed);
    return index === -1 ? 0 : index;
  });

  readonly isAllCompleted = computed(
    () =>
      this.enrollment()?.status === 'completed' ||
      (this.totalRequiredCourses() > 0 &&
        this.completedRequiredCourses() === this.totalRequiredCourses()),
  );

  // ───────────── Lifecycle ─────────────
  ngOnInit(): void {
    combineLatest([this.route.paramMap, this.reloadRequests.pipe(startWith(undefined))])
      .pipe(
        map(([params]) => params.get('slug')),
        tap(() => {
          this.loading.set(true);
          this.suggestions.set([]);
          this.relatedLoading.set(false);
          this.relatedLoadFailed.set(false);
          this.showStickyNav.set(false);
          this.activeStageIndex.set(0);
          if (this.isBrowser) window.scrollTo(0, 0);
        }),
        switchMap((slug) =>
          (slug ? this.lpService.getBySlug(slug) : of(null)).pipe(
            catchError(() => of(null)),
            switchMap((res) => {
              if (!res?.data) {
                this.onNotFound();
                return EMPTY;
              }
              this.hydrate(res.data);
              return this.loadRelatedPaths(res.data);
            }),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((paths) => {
        this.suggestions.set(paths);
        this.relatedLoading.set(false);
      });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;
    setTimeout(() => this.onWindowScroll(), 120);
  }

  // ───────────── Scroll spy ─────────────
  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (!this.isBrowser) return;

    const roadmap = document.getElementById('roadmap-section');
    if (roadmap) {
      const rect = roadmap.getBoundingClientRect();
      this.showStickyNav.set(rect.top < 96 && rect.bottom > 260);
    } else {
      this.showStickyNav.set(false);
    }

    const count = this.stages().length;
    if (!count) return;

    let active = 0;
    for (let i = 0; i < count; i++) {
      const el = document.getElementById(`stage-${i}`);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= this.stageSentinelOffset) active = i;
      else break;
    }
    if (active !== this.activeStageIndex()) this.activeStageIndex.set(active);
  }

  // ───────────── Data ─────────────
  private hydrate(data: ILearningPath & { userEnrollment?: ILearningPathEnrollment | null }): void {
    this.path.set(data);
    this.loadBookmark(data);

    const enr = data.userEnrollment ?? null;
    this.enrollment.set(enr);

    const completed = new Set<string>();
    (enr?.completedCourses ?? []).forEach((cc: any) => {
      const id = typeof cc?.course === 'string' ? cc.course : cc?.course?._id;
      if (id) completed.add(id);
    });
    this.completedCourseIds.set(completed);

    this.collapsedStages.set(new Set());
    this.activeStageIndex.set(0);
    this.loading.set(false);

    if (this.isBrowser) setTimeout(() => this.onWindowScroll(), 60);
  }

  private onNotFound(): void {
    this.path.set(null);
    this.enrollment.set(null);
    this.completedCourseIds.set(new Set());
    this.collapsedStages.set(new Set());
    this.suggestions.set([]);
    this.relatedLoading.set(false);
    this.loading.set(false);
  }

  private loadRelatedPaths(path: ILearningPath) {
    this.relatedLoading.set(true);
    const category = typeof path.category === 'string' ? path.category : path.category?._id;
    const sameCategory = category
      ? this.lpService.getRecommendationCandidates(category).pipe(
          map((res) => this.selectSuggestions(path, res.data ?? [])),
          catchError(() => of([] as ILearningPath[])),
        )
      : of([] as ILearningPath[]);

    return sameCategory.pipe(
      switchMap((preferred) => {
        if (preferred.length === 4) return of(preferred);
        return this.lpService.getRecommendationCandidates().pipe(
          map((res) => this.selectSuggestions(path, [...preferred, ...(res.data ?? [])])),
          catchError(() => {
            this.relatedLoadFailed.set(preferred.length === 0);
            return of(preferred);
          }),
        );
      }),
    );
  }

  private selectSuggestions(current: ILearningPath, candidates: ILearningPath[]): ILearningPath[] {
    const seen = new Set([current.slug]);
    return candidates
      .filter((p) => {
        const { slug } = p;
        if (!slug || p._id === current._id || seen.has(slug)) return false;
        seen.add(slug);
        return true;
      })
      .slice(0, 4);
  }

  // ───────────── Actions ─────────────
  enroll(): void {
    const path = this.path();
    if (!path?._id || this.enrolling() || this.isEnrolled()) return;
    const slug = this.route.snapshot.paramMap.get('slug');

    if (!this.isAuthenticated()) {
      this.router.navigate(['/auth/login'], { queryParams: { returnUrl: this.router.url } });
      return;
    }

    this.enrolling.set(true);
    this.lpService
      .enroll(path._id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.enrolling.set(false);
          this.toast.success('ثبت‌نام موفقیت‌آمیز بود 🎉');
          if (slug === this.route.snapshot.paramMap.get('slug')) this.reload();
        },
        error: (err: any) => {
          this.enrolling.set(false);
          this.toast.error(err?.error?.message || 'خطا در ثبت‌نام');
        },
      });
  }

  reload(): void {
    this.reloadRequests.next();
  }

  private loadBookmark(path: ILearningPath): void {
    if (!this.isBrowser) return;
    try {
      this.isBookmarked.set(localStorage.getItem(this.bookmarkKey(path)) === 'true');
    } catch {
      this.isBookmarked.set(false);
    }
  }

  toggleBookmark(): void {
    const path = this.path();
    if (!this.isBrowser || !path) return;

    try {
      const key = this.bookmarkKey(path);
      const bookmarked = localStorage.getItem(key) === 'true';
      if (bookmarked) localStorage.removeItem(key);
      else localStorage.setItem(key, 'true');
      this.isBookmarked.set(!bookmarked);
    } catch {
      this.toast.error('تغییر وضعیت نشان مسیر ناموفق بود');
    }
  }

  private bookmarkKey(path: ILearningPath): string {
    return `learning-path-bookmark:${path._id ?? path.slug}`;
  }

  async sharePath(): Promise<void> {
    const path = this.path();
    if (!this.isBrowser || !path) return;

    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: path.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      this.toast.success('لینک مسیر کپی شد');
    } catch {
      this.toast.error('کپی لینک مسیر ناموفق بود');
    }
  }

  continueLearning(): void {
    if (!this.stages().length) {
      this.scrollToRoadmap();
      return;
    }

    // اگر همه تمام شده → اسکرول به پایان مسیر
    if (this.isAllCompleted()) {
      this.scrollTo('path-finish', 150);
      return;
    }

    // پیدا کردن اولین دوره اجباری ناقص و رفتن به صفحه آن
    for (let i = 0; i < this.stages().length; i++) {
      const stage = this.stages()[i];
      for (const cn of stage.courses ?? []) {
        if (!cn.isRequired) continue;
        if (this.isCourseCompleted(cn)) continue;
        const link = this.courseLink(cn);
        if (link) {
          this.router.navigate(link);
          return;
        }
        this.scrollToStage(i);
        return;
      }
    }

    this.scrollToStage(this.nextStageIndex());
  }

  scrollToRoadmap(): void {
    this.scrollTo('roadmap-section', 110);
  }

  scrollToStage(index: number): void {
    if (index < 0 || index >= this.stages().length) return;
    if (this.isStageCollapsed(index)) {
      const next = new Set(this.collapsedStages());
      next.delete(index);
      this.collapsedStages.set(next);
    }
    this.activeStageIndex.set(index);
    this.scrollTo(`stage-${index}`, 150);
  }

  private scrollTo(id: string, offset: number): void {
    if (!this.isBrowser) return;
    const el = document.getElementById(id);
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top, behavior: 'smooth' });
  }

  toggleStage(index: number): void {
    const next = new Set(this.collapsedStages());
    if (next.has(index)) next.delete(index);
    else next.add(index);
    this.collapsedStages.set(next);
  }

  isStageCollapsed(index: number): boolean {
    return this.collapsedStages().has(index);
  }

  toggleAllStages(): void {
    this.collapsedStages.set(
      this.allExpanded() ? new Set(this.stages().map((_, i) => i)) : new Set(),
    );
  }

  // ───────────── Course helpers ─────────────
  courseRef(cn: ICourseNode): ICourseRef | null {
    return cn?.course && typeof cn.course !== 'string' ? (cn.course as ICourseRef) : null;
  }

  courseId(cn: ICourseNode): string {
    if (!cn?.course) return '';
    return typeof cn.course === 'string' ? cn.course : (cn.course as ICourseRef)._id ?? '';
  }

  courseTitle(cn: ICourseNode): string {
    return this.plainText(cn.customTitle) || this.courseRef(cn)?.title || 'دوره آموزشی';
  }

  courseDuration(cn: ICourseNode): number {
    return cn.estimatedDuration || this.courseRef(cn)?.totalDuration || 0;
  }

  courseLectures(cn: ICourseNode): number | null {
    const ref = this.courseRef(cn);
    return ref?.totalLectures ?? ref?.lessonsCount ?? null;
  }

  courseRating(cn: ICourseNode): number | null {
    const ref = this.courseRef(cn);
    return ref?.averageRating ?? ref?.rating ?? null;
  }

  courseStudents(cn: ICourseNode): number | null {
    return this.courseRef(cn)?.totalStudents ?? null;
  }

  courseAccess(cn: ICourseNode): 'free' | 'paid' | null {
    const ref = this.courseRef(cn);
    if (ref?.isFree || ref?.price === 0) return 'free';
    if (ref?.isFree === false || (ref?.price ?? 0) > 0) return 'paid';
    return null;
  }

  courseHue(cn: ICourseNode): number {
    const h = this.courseRef(cn)?.hue ?? 262;
    return ((h % 360) + 360) % 360;
  }

  courseThumb(cn: ICourseNode): string {
    return this.courseRef(cn)?.thumbnail || '';
  }

  courseIcon(cn: ICourseNode): string {
    return this.courseRef(cn)?.icon || '📚';
  }

  instructorName(cn: ICourseNode): string {
    return this.courseRef(cn)?.instructor?.fullName || '';
  }

  courseLink(cn: ICourseNode): string[] | null {
    const slug = this.courseRef(cn)?.slug;
    return slug ? ['/course', slug] : null;
  }

  isCourseCompleted(cn: ICourseNode): boolean {
    const id = this.courseId(cn);
    return !!id && this.completedCourseIds().has(id);
  }

  // ───────────── Stage helpers ─────────────
  summaryOf(index: number): StageSummary {
    return (
      this.stageSummaries()[index] ?? {
        courseCount: 0,
        progress: 0,
        duration: 0,
        completed: false,
        requiredCount: 0,
      }
    );
  }

  ringOffset(progress: number): number {
    const p = Math.min(100, Math.max(0, progress || 0));
    return this.ringCircumference - (this.ringCircumference * p) / 100;
  }

  // ───────────── Metadata / text helpers ─────────────
  wrappableDescription(text?: string | null): string {
    return (text ?? '').replace(/\u00a0|&(?:nbsp|#0*160|#x0*a0);/gi, ' ');
  }

  metaOf(diff?: string | null): DifficultyMeta {
    return this.difficultyMeta[(diff as Difficulty) || 'mixed'] ?? this.difficultyMeta.mixed;
  }

  plainText(html?: string | null): string {
    if (!html) return '';
    return String(html)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&zwnj;/gi, '\u200c')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  hasText(html?: string | null): boolean {
    return this.plainText(html).length > 0;
  }

  // ───────────── Suggestion helpers ─────────────
  stagesOf(p: ILearningPath): number {
    return p.stages?.length ?? 0;
  }

  coursesOf(p: ILearningPath): number {
    if (p.totalCourses) return p.totalCourses;
    return (p.stages ?? []).reduce((sum, s) => sum + (s.courses?.length ?? 0), 0);
  }

  stageColors(p: ILearningPath, max = 5): string[] {
    return (p.stages ?? []).slice(0, max).map((s) => s.color || '#7c3aed');
  }

  // ───────────── TrackBy ─────────────
  trackStage = (i: number, s: IStage) => s._id ?? i;
  trackCourse = (i: number, c: ICourseNode) => c._id ?? c.id ?? i;
  trackPath = (i: number, p: ILearningPath) => p._id ?? i;
}