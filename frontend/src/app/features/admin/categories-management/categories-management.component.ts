import {
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog, MatDialogConfig, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';

import { ApiService } from '../../../core/services/api.service';
import { MegaMenuService } from '../../../core/services/mega-menu.service';
import { CourseService } from '../../../core/services/course.service';
import { Category } from '../../../core/models/category.model';
import { CategoryDialogComponent } from './category-dialog/category-dialog.component';
import { CategoryIconComponent } from '../../../shared/components/category-icon/category-icon.component';

interface CategoryWithChildren extends Category {
  children?: Category[];
  expanded?: boolean;
}

type ViewMode = 'grid' | 'list';
type SortBy = 'name' | 'courses' | 'newest';

interface DeleteTarget {
  category: Category;
  isSubCategory: boolean;
  childrenCount: number;
}

const VIEW_MODE_STORAGE_KEY = 'categories-management:view-mode';

@Component({
  selector: 'app-categories-management',
  standalone: true,
  imports: [
    CommonModule,
    MatIconModule,
    MatDialogModule,
    MatSnackBarModule,
    FormsModule,
    CategoryIconComponent,
  ],
  templateUrl: './categories-management.component.html',
  styleUrl: './categories-management.component.scss',
})
export class CategoriesManagementComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);
  private snackBar = inject(MatSnackBar);
  private megaMenuService = inject(MegaMenuService);
  private courseService = inject(CourseService);

  private readonly numberFormatter = new Intl.NumberFormat('fa-IR');
  private previousBodyOverflow: string | null = null;

  // ================= State =================
  categories = signal<CategoryWithChildren[]>([]);

  /** فقط لود اول صفحه اسکلت نشان می‌دهد. */
  isLoading = signal(true);

  /** رفرش‌های بعدی داده‌ی فعلی را نگه می‌دارند تا صفحه نپرد. */
  isRefreshing = signal(false);
  loadError = signal<string | null>(null);

  searchQuery = signal('');
  showInactive = signal(true);
  viewMode = signal<ViewMode>('grid');
  sortBy = signal<SortBy>('name');
  expandedIds = signal<Set<string>>(new Set());

  /** مودال حذف داخل خود کامپوننت است و فایل چهارمی لازم ندارد. */
  pendingDelete = signal<DeleteTarget | null>(null);
  isDeleting = signal(false);
  pendingToggleIds = signal<Set<string>>(new Set());

  // ================= Computed =================
  totalCategories = computed(() => this.categories().length);
  activeCategories = computed(() => this.categories().filter((c) => c.isActive).length);
  inactiveCategories = computed(() => this.categories().filter((c) => !c.isActive).length);

  totalCourses = computed(() =>
    this.categories().reduce((sum, c) => sum + (c.totalCourses || 0), 0),
  );

  totalSubCategories = computed(() =>
    this.categories().reduce((sum, c) => sum + (c.children?.length || 0), 0),
  );

  hasActiveFilters = computed(
    () => this.searchQuery().trim().length > 0 || !this.showInactive(),
  );

  filteredCategories = computed<CategoryWithChildren[]>(() => {
    const query = this.normalizeText(this.searchQuery());
    const showAll = this.showInactive();
    const sort = this.sortBy();

    const result = this.categories()
      .map((cat): CategoryWithChildren | null => {
        if (!showAll && !cat.isActive) return null;

        let children = cat.children;
        if (!showAll && children) {
          children = children.filter((child) => child.isActive);
        }

        if (query) {
          const inName = this.normalizeText(cat.name).includes(query);
          const inChildren = children?.some((sub) =>
            this.normalizeText(sub.name).includes(query),
          );

          if (!inName && !inChildren) return null;
        }

        return { ...cat, children };
      })
      .filter((cat): cat is CategoryWithChildren => cat !== null);

    return [...result].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'fa');
      if (sort === 'courses') return (b.totalCourses || 0) - (a.totalCourses || 0);

      return (
        new Date((b as any).createdAt || 0).getTime() -
        new Date((a as any).createdAt || 0).getTime()
      );
    });
  });

  visibleSubCategories = computed(() =>
    this.filteredCategories().reduce((sum, c) => sum + (c.children?.length || 0), 0),
  );

  private expandableCategories = computed(() =>
    this.filteredCategories().filter((cat) => (cat.children?.length || 0) > 0),
  );

  hasExpandableCategories = computed(() => this.expandableCategories().length > 0);

  allExpanded = computed(() => {
    const expandable = this.expandableCategories();
    return expandable.length > 0 && expandable.every((cat) => this.isExpanded(cat._id));
  });

  // ================= Lifecycle =================
  ngOnInit(): void {
    this.restoreViewMode();
    this.loadCategories();
  }

  ngOnDestroy(): void {
    this.unlockBodyScroll();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.pendingDelete()) this.closeDeleteDialog();
  }

  // ================= Loading =================
  loadCategories(): void {
    const hasData = this.categories().length > 0;

    if (hasData) this.isRefreshing.set(true);
    else this.isLoading.set(true);

    this.loadError.set(null);
    const timestamp = Date.now();

    // ارسال پارامتر به‌صورت صریح در query string
    this.api
      .get<CategoryWithChildren[]>(`/categories/tree?showAll=true&_t=${timestamp}`)
      .subscribe({
        next: (res) => {
          if (res.success && res.data) {
            this.categories.set(res.data);
          } else if (!hasData) {
            this.loadError.set('لیست دسته‌بندی‌ها از سرور دریافت نشد.');
          }

          this.isLoading.set(false);
          this.isRefreshing.set(false);
        },
        error: (err) => {
          const message =
            err?.error?.message || 'اتصال به سرور برقرار نشد. چند لحظه دیگر دوباره تلاش کنید.';

          this.isLoading.set(false);
          this.isRefreshing.set(false);

          // اگر داده‌ی قبلی هست، صفحه را خالی نکن؛ فقط پیام نشان بده.
          if (hasData) this.openSnack('به‌روزرسانی لیست ناموفق بود', 'error');
          else this.loadError.set(message);
        },
      });
  }

  private refreshMegaMenu(): void {
    // پاک‌سازی کش دسته‌بندی‌ها تا صفحه‌ی اصلی و کاتالوگ داده‌ی تازه بگیرند.
    this.courseService.invalidateCategoryCache();
    this.megaMenuService.clearCache();
    this.megaMenuService.loadMegaMenu(true).subscribe();
  }

  // ================= Search / filters =================
  /**
   * جست‌وجو علاوه بر فیلترکردن، دسته‌ای را که زیردسته‌اش پیدا شده باز می‌کند؛
   * وگرنه کاربر یک کارت می‌بیند و نمی‌داند چرا در نتایج آمده است.
   */
  setSearchQuery(value: string): void {
    this.searchQuery.set(value ?? '');

    const query = this.normalizeText(value ?? '');
    if (!query) return;

    const matchingParentIds = this.categories()
      .filter((cat) =>
        cat.children?.some((sub) => this.normalizeText(sub.name).includes(query)),
      )
      .map((cat) => cat._id);

    if (!matchingParentIds.length) return;

    this.expandedIds.update((ids) => new Set([...ids, ...matchingParentIds]));
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.searchQuery.set('');
    this.showInactive.set(true);
    this.sortBy.set('name');
  }

  setSortBy(sort: SortBy): void {
    this.sortBy.set(sort);
  }

  toggleShowInactive(): void {
    this.showInactive.update((value) => !value);
  }

  isSearchMatch(name: string): boolean {
    const query = this.normalizeText(this.searchQuery());
    return !!query && this.normalizeText(name).includes(query);
  }

  /**
   * یکدست‌کردن متن فارسی و عربی:
   * «ي» و «ی»، «ك» و «ک»، نیم‌فاصله، اعراب و فاصله‌های اضافه
   * نباید باعث شوند نتیجه‌ی درست پیدا نشود.
   */
  private normalizeText(value: string): string {
    return (value || '')
      .toLowerCase()
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/ة/g, 'ه')
      .replace(/[\u064b-\u065f\u0670]/g, '')
      .replace(/[\u200c\u200d]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ================= View =================
  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);

    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // در حالت خصوصی مرورگر یا SSR، ذخیره‌نشدن نباید UI را خراب کند.
    }
  }

  private restoreViewMode(): void {
    try {
      const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === 'grid' || saved === 'list') this.viewMode.set(saved);
    } catch {
      this.viewMode.set('grid');
    }
  }

  toggleExpand(id: string): void {
    this.expandedIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  isExpanded(id: string): boolean {
    return this.expandedIds().has(id);
  }

  toggleAllExpanded(): void {
    const expandableIds = this.expandableCategories().map((cat) => cat._id);

    this.expandedIds.update((ids) => {
      const next = new Set(ids);

      if (this.allExpanded()) expandableIds.forEach((id) => next.delete(id));
      else expandableIds.forEach((id) => next.add(id));

      return next;
    });
  }

  formatNumber(value?: number | null): string {
    return this.numberFormatter.format(value || 0);
  }

  // ================= Create / edit =================
  /**
   * ابعاد دیالوگ از خود viewport می‌آید، نه از عرض ثابت ۵۲۰ پیکسل.
   * در گوشی همیشه دست‌کم ۲۴ پیکسل حاشیه باقی می‌ماند و با بازشدن
   * کیبورد، ارتفاع دیالوگ از صفحه بیرون نمی‌زند.
   */
  private dialogConfig(data: Record<string, unknown>): MatDialogConfig {
    return {
      width: '520px',
      maxWidth: 'calc(100vw - 24px)',
      maxHeight: 'calc(100dvh - 24px)',
      autoFocus: false,
      restoreFocus: true,
      data,
    };
  }

  /**
   * بازکردن دیالوگ ساخت دسته‌بندی.
   * اگر parentCategory داده شود، دیالوگ در حالت «ساخت زیردسته» باز می‌شود
   * و والد در آن قفل می‌شود تا کاربر اشتباه دسته‌ی اصلی نسازد.
   */
  openCreateDialog(parentCategory?: Category): void {
    // بک‌اند حداکثر دو سطح را پشتیبانی می‌کند (root → subcategory)
    if (parentCategory && (parentCategory.level ?? 0) >= 1) {
      this.openSnack('امکان ساخت زیردسته برای زیردسته وجود ندارد (حداکثر ۲ سطح)', 'error', 4000);
      return;
    }

    const ref = this.dialog.open(
      CategoryDialogComponent,
      this.dialogConfig({
        parent: parentCategory || null,
        categories: this.categories(),
      }),
    );

    ref.afterClosed().subscribe((result) => {
      if (!result) return;

      // زیردسته‌ی تازه باید همان‌جا دیده شود، نه پشت یک بخش بسته.
      if (parentCategory) {
        this.expandedIds.update((ids) => new Set([...ids, parentCategory._id]));
      }

      this.loadCategories();
      this.refreshMegaMenu();
    });
  }

  editCategory(cat: Category, event?: Event): void {
    event?.stopPropagation();

    const ref = this.dialog.open(
      CategoryDialogComponent,
      this.dialogConfig({
        category: cat,
        categories: this.categories(),
      }),
    );

    ref.afterClosed().subscribe((result) => {
      if (!result) return;
      this.loadCategories();
      this.refreshMegaMenu();
    });
  }

  // ================= Active / inactive =================
  isToggling(id: string): boolean {
    return this.pendingToggleIds().has(id);
  }

  toggleActive(cat: Category, event?: Event): void {
    event?.stopPropagation();
    if (this.isToggling(cat._id)) return;

    this.setToggling(cat._id, true);

    this.api.patch<any>(`/categories/${cat._id}/toggle-active`, {}).subscribe({
      next: (res) => {
        this.setToggling(cat._id, false);
        this.openSnack(
          `دسته‌بندی «${cat.name}» با موفقیت ${res.data?.isActive ? 'فعال' : 'غیرفعال'} شد`,
          'success',
        );

        // ابتدا جدول ادمین لود می‌شود، بعد مگامنو با تأخیر کوتاه؛ تا کش‌ها تداخل نکنند.
        this.loadCategories();
        setTimeout(() => this.refreshMegaMenu(), 500);
      },
      error: (err) => {
        this.setToggling(cat._id, false);
        this.openSnack(err?.error?.message || 'خطا در تغییر وضعیت', 'error', 4000);
      },
    });
  }

  private setToggling(id: string, pending: boolean): void {
    this.pendingToggleIds.update((ids) => {
      const next = new Set(ids);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // ================= Delete =================
  deleteCategory(cat: CategoryWithChildren, event?: Event): void {
    event?.stopPropagation();
    this.requestDelete(cat, false);
  }

  deleteSubCategory(sub: Category, event?: Event): void {
    event?.stopPropagation();
    this.requestDelete(sub, true);
  }

  private requestDelete(category: Category, isSubCategory: boolean): void {
    this.pendingDelete.set({
      category,
      isSubCategory,
      childrenCount: (category as CategoryWithChildren).children?.length || 0,
    });

    this.lockBodyScroll();
  }

  closeDeleteDialog(): void {
    if (this.isDeleting()) return;
    this.pendingDelete.set(null);
    this.unlockBodyScroll();
  }

  confirmDelete(): void {
    const target = this.pendingDelete();
    if (!target || this.isDeleting()) return;

    const { category, isSubCategory } = target;
    this.isDeleting.set(true);

    this.api.delete<any>(`/categories/${category._id}`).subscribe({
      next: () => {
        this.isDeleting.set(false);
        this.pendingDelete.set(null);
        this.unlockBodyScroll();

        this.openSnack(
          isSubCategory
            ? `زیردسته‌ی «${category.name}» با موفقیت حذف شد`
            : `«${category.name}» با موفقیت حذف شد`,
          'success',
        );

        this.loadCategories();
        setTimeout(() => this.refreshMegaMenu(), 500);
      },
      error: (err) => {
        this.isDeleting.set(false);

        // مودال باز می‌ماند تا کاربر دقیقاً بداند کدام مورد حذف نشد.
        this.openSnack(
          err?.error?.message ||
            (isSubCategory
              ? 'خطا در حذف زیردسته. ممکن است دارای زیرشاخه یا دوره باشد.'
              : 'خطا در حذف. ممکن است دسته دارای زیرشاخه یا دوره باشد.'),
          'error',
          4000,
        );
      },
    });
  }

  // ================= Colour =================
  /** آیا دسته‌بندی رنگ پس‌زمینه دارد؟ رنگ، اختیاری است. */
  hasCategoryColor(cat: Category): boolean {
    const color = typeof cat?.color === 'string' ? cat.color.trim() : '';
    return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color);
  }

  /**
   * رنگ کارت دسته‌بندی.
   *
   * اسم متد را نگه داشته‌ام تا جای دیگری نشکند، اما دیگر گرادیان
   * نمی‌سازد: رنگ ذخیره‌شده در دیتابیس همان رنگی است که کاربر انتخاب
   * کرده و روشن‌کردن خودکار آن، کنتراست آیکون سفید را خراب می‌کرد.
   * بدون رنگ هم شفاف برمی‌گردد تا فقط آیکون یا تصویر دیده شود.
   */
  catGradient(cat: Category, _index = 0): string {
    const color = typeof cat?.color === 'string' ? cat.color.trim() : '';
    return this.hasCategoryColor(cat) ? color : 'transparent';
  }

  /** ته‌رنگ خیلی روشن از همان رنگ دسته، برای نشانگرها و پس‌زمینه‌های فرعی. */
  catSoftColor(cat: Category): string {
    return this.hasCategoryColor(cat)
      ? `color-mix(in srgb, ${cat.color} 12%, transparent)`
      : 'transparent';
  }

  // ================= Small helpers =================
  private openSnack(message: string, type: 'success' | 'error', duration = 3000): void {
    this.snackBar.open(message, 'بستن', {
      duration,
      direction: 'rtl',
      panelClass: [type === 'success' ? 'snackbar-success' : 'snackbar-error'],
    });
  }

  private lockBodyScroll(): void {
    if (typeof document === 'undefined' || this.previousBodyOverflow !== null) return;
    this.previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }

  private unlockBodyScroll(): void {
    if (typeof document === 'undefined' || this.previousBodyOverflow === null) return;
    document.body.style.overflow = this.previousBodyOverflow;
    this.previousBodyOverflow = null;
  }
}
