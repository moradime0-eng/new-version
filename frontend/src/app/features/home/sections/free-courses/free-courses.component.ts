import { CardRailComponent } from '../../card-rail.component';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subject, of } from 'rxjs';
import { catchError, finalize, startWith, switchMap } from 'rxjs/operators';
import { Category } from '../../../../core/models/category.model';
import { CourseService } from '../../../../core/services/course.service';
import { CourseCardComponent } from '../../../../shared/components/course-card/course-card.component';
import { CategoryFilterBarComponent } from '../../../../shared/components/category-filter-bar/category-filter-bar.component';

@Component({
  selector: 'app-free-courses',
  standalone: true,
  imports: [CardRailComponent,
    CommonModule,
    RouterModule,
    MatIconModule,
    CourseCardComponent,
    CategoryFilterBarComponent,
  ],
  templateUrl: './free-courses.component.html',
  styleUrl: './free-courses.component.scss',
})
export class FreeCoursesComponent implements OnInit {
  private courseService = inject(CourseService);
  private destroyRef = inject(DestroyRef);

  isLoading = signal(true);
  courses = signal<any[]>([]);
  isLoadingCategories = signal(true);
  error = signal(false);

  readonly categories = signal<Category[]>([]);

  /** دسته‌ی فعال سکشن رایگان‌ها؛ null = همه دوره‌ها */
  readonly activeCategory = signal<string | null>(null);
  readonly activeCategoryName = computed(() => {
    const id = this.activeCategory();
    return this.categories().find((category) => category._id === id)?.name ?? '';
  });

  skeletonItems = Array(4).fill(0);

  private readonly categoryRequest$ = new Subject<string | null>();

  ngOnInit(): void {
    this.loadCategories();
    this.setupStream();
    this.categoryRequest$.next(null);
  }

  private loadCategories(): void {
    this.courseService.getCategoriesWithFreeCourses()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isLoadingCategories.set(false)),
      )
      .subscribe({
        next: (res) => this.categories.set(res.data ?? []),
        error: () => this.categories.set([]),
      });
  }

  /**
   * استریم دوره‌های رایگان بر اساس دسته‌ی فعال.
   * switchMap از race condition جلوگیری می‌کند و startWith(undefined)
   * بلافاصله loading state نمایش می‌دهد.
   */
  private setupStream(): void {
    this.categoryRequest$
      .pipe(
        switchMap((categoryId) => {
          this.error.set(false);
          return this.courseService
            .getCourses({
              isFree: true,
              limit: 4,
              sort: 'popular',
              category: categoryId ?? undefined,
            })
            .pipe(
              startWith(undefined),
              catchError(() => {
                this.error.set(true);
                return of(null);
              }),
            );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        if (res === undefined) {
          this.courses.set([]);
          this.isLoading.set(true);
          return;
        }
        if (res === null) {
          this.isLoading.set(false);
          return;
        }
        this.courses.set(res.data || []);
        this.isLoading.set(false);
      });
  }

  onCategoryChange(categoryId: string | null): void {
    if (this.activeCategory() === categoryId) return;
    this.activeCategory.set(categoryId);
    this.categoryRequest$.next(categoryId);
  }

  retry(): void {
    this.error.set(false);
    this.categoryRequest$.next(this.activeCategory());
  }

  sectionTitle(): string {
    const name = this.activeCategoryName();
    return name ? `دوره‌های رایگان ${name}` : 'بدون هزینه شروع کن';
  }
}
