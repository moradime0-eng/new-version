import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ApiService } from '../../../../core/services/api.service';
import { Category } from '../../../../core/models/category.model';
import { generateSlug } from '../../../../core/utils/slug.util';
import { CategoryIconComponent } from '../../../../shared/components/category-icon/category-icon.component';

export interface CategoryDialogData {
  category?: Category;
  parent?: Category | null;
  categories: Category[];
}

/**
 * حالت‌های دیالوگ
 * - `create`      : ساخت دستهٔ اصلی (والد قابل انتخاب است)
 * - `create-child`: ساخت زیردسته با والدِ از پیش تعیین‌شده (والد قفل است)
 * - `edit`        : ویرایش دستهٔ موجود
 */
export type CategoryDialogMode = 'create' | 'create-child' | 'edit';

interface IconOption {
  value: string;
  label: string;
  keywords: string[];
}

const MOBILE_BREAKPOINT = '(max-width: 600px)';

@Component({
  selector: 'app-category-dialog',
  standalone: true,
  imports: [
    CommonModule,
    MatIconModule,
    MatDialogModule,
    MatSnackBarModule,
    MatTooltipModule,
    FormsModule,
    CategoryIconComponent,
  ],
  templateUrl: './category-dialog.component.html',
  styleUrl: './category-dialog.component.scss',
})
export class CategoryDialogComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialogRef = inject(MatDialogRef<CategoryDialogComponent>);
  private snackBar = inject(MatSnackBar);
  private platformId = inject(PLATFORM_ID);
  readonly data: CategoryDialogData = inject(MAT_DIALOG_DATA);

  @ViewChild('dialogContent', { read: ElementRef })
  private dialogContentRef?: ElementRef<HTMLElement>;

  private mediaQueryList?: MediaQueryList;
  private readonly handleViewportChange = (event: MediaQueryListEvent): void => {
    this.applyResponsiveDialogLayout(event.matches);
  };

  // ================= State =================
  isSaving = signal(false);
  isMobile = signal(false);
  isPreviewExpanded = signal(true);
  activeTab = signal<'basic' | 'appearance' | 'advanced'>('basic');
  iconSearchQuery = signal('');
  showIconPicker = signal(false);
  activeIconTab = signal<'material' | 'emoji' | 'upload'>('material');
  isUploadingIcon = signal(false);
  customIconUrlInput = signal('');

  form: {
    name: string;
    slug: string;
    description: string;
    icon: string;
    iconType: 'material' | 'emoji' | 'google' | 'custom';
    customIconUrl: string;
    color: string;
    parent: string | null;
    order: number;
    isActive: boolean;
  };

  // ================= Options =================
  readonly iconOptions: IconOption[] = [
    { value: 'code', label: 'کد', keywords: ['برنامه‌نویسی', 'code', 'developer'] },
    { value: 'psychology', label: 'روانشناسی', keywords: ['ذهن', 'مغز', 'ai'] },
    { value: 'computer', label: 'کامپیوتر', keywords: ['کامپیوتر', 'pc'] },
    { value: 'language', label: 'زبان', keywords: ['زبان', 'ترجمه', 'translate'] },
    { value: 'business', label: 'کسب‌وکار', keywords: ['بیزنس', 'کار'] },
    { value: 'account_balance', label: 'مالی', keywords: ['بانک', 'مالی', 'پول'] },
    { value: 'self_improvement', label: 'توسعه فردی', keywords: ['یوگا', 'مدیتیشن'] },
    { value: 'palette', label: 'طراحی', keywords: ['طراحی', 'رنگ', 'design'] },
    { value: 'engineering', label: 'مهندسی', keywords: ['مهندسی', 'ابزار'] },
    { value: 'science', label: 'علم', keywords: ['علم', 'آزمایش', 'science'] },
    { value: 'child_care', label: 'کودک', keywords: ['کودک', 'بچه'] },
    { value: 'school', label: 'مدرسه', keywords: ['آموزش', 'مدرسه'] },
    { value: 'music_note', label: 'موسیقی', keywords: ['موسیقی', 'آهنگ'] },
    { value: 'brush', label: 'قلم‌مو', keywords: ['نقاشی', 'هنر'] },
    { value: 'trending_up', label: 'رشد', keywords: ['رشد', 'ترند'] },
    { value: 'groups', label: 'گروه', keywords: ['گروه', 'تیم'] },
    { value: 'quiz', label: 'آزمون', keywords: ['کوییز', 'آزمون'] },
    { value: 'article', label: 'مقاله', keywords: ['متن', 'مقاله'] },
    { value: 'speed', label: 'سرعت', keywords: ['سرعت', 'performance'] },
    { value: 'data_exploration', label: 'داده', keywords: ['داده', 'analytics'] },
    { value: 'dataset', label: 'دیتاست', keywords: ['دیتا', 'database'] },
    { value: 'cloud', label: 'ابر', keywords: ['ابر', 'cloud'] },
    { value: 'network_node', label: 'شبکه', keywords: ['شبکه', 'network'] },
    { value: 'security', label: 'امنیت', keywords: ['امنیت', 'security'] },
    { value: 'currency_bitcoin', label: 'ارز دیجیتال', keywords: ['بیت‌کوین', 'crypto'] },
    { value: 'photo_camera', label: 'عکاسی', keywords: ['عکس', 'دوربین'] },
    { value: 'design_services', label: 'خدمات طراحی', keywords: ['طراحی', 'ui'] },
    { value: 'art_track', label: 'آرت', keywords: ['هنر', 'موزیک'] },
    { value: 'auto_stories', label: 'کتاب', keywords: ['کتاب', 'مطالعه'] },
    { value: 'headphones', label: 'هدفون', keywords: ['صدا', 'موسیقی'] },
    { value: 'terminal', label: 'ترمینال', keywords: ['ترمینال', 'کد', 'cli'] },
    { value: 'smartphone', label: 'موبایل', keywords: ['موبایل', 'اپلیکیشن'] },
    { value: 'videogame_asset', label: 'بازی', keywords: ['بازی', 'گیم'] },
    { value: 'fitness_center', label: 'ورزش', keywords: ['ورزش', 'تناسب'] },
    { value: 'restaurant', label: 'آشپزی', keywords: ['آشپزی', 'غذا'] },
    { value: 'flight', label: 'سفر', keywords: ['سفر', 'گردشگری'] },
    { value: 'pets', label: 'حیوانات', keywords: ['حیوان', 'پت'] },
    { value: 'local_hospital', label: 'پزشکی', keywords: ['پزشکی', 'سلامت'] },
    { value: 'gavel', label: 'حقوق', keywords: ['حقوق', 'قانون'] },
    { value: 'translate', label: 'ترجمه', keywords: ['ترجمه', 'زبان'] },
    { value: 'calculate', label: 'ریاضی', keywords: ['ریاضی', 'حساب'] },
    { value: 'biotech', label: 'زیست', keywords: ['زیست', 'علوم'] },
    { value: 'architecture', label: 'معماری', keywords: ['معماری', 'ساختمان'] },
    { value: 'agriculture', label: 'کشاورزی', keywords: ['کشاورزی', 'زراعت'] },
    { value: 'movie', label: 'فیلم', keywords: ['فیلم', 'سینما'] },
    { value: 'theater_comedy', label: 'تئاتر', keywords: ['تئاتر', 'نمایش'] },
    { value: 'handyman', label: 'تعمیرات', keywords: ['تعمیر', 'ابزار'] },
    { value: 'storefront', label: 'فروشگاه', keywords: ['فروش', 'تجارت'] },
    { value: 'rocket_launch', label: 'استارتاپ', keywords: ['استارتاپ', 'راکت'] },
    { value: 'insights', label: 'تحلیل', keywords: ['تحلیل', 'آمار'] },
    { value: 'hub', label: 'شبکه‌سازی', keywords: ['شبکه', 'اتصال'] },
    { value: 'memory', label: 'سخت‌افزار', keywords: ['سخت‌افزار', 'چیپ'] },
    { value: 'api', label: 'API', keywords: ['api', 'برنامه‌نویسی'] },
    { value: 'web', label: 'وب', keywords: ['وب', 'سایت'] },
    { value: 'storage', label: 'ذخیره‌سازی', keywords: ['ذخیره', 'دیتابیس'] },
    { value: 'bug_report', label: 'دیباگ', keywords: ['باگ', 'دیباگ'] },
    { value: 'devices', label: 'دستگاه‌ها', keywords: ['دستگاه', 'ریسپانسیو'] },
    { value: 'auto_fix_high', label: 'بهینه‌سازی', keywords: ['بهینه', 'جادو'] },
    { value: 'workspace_premium', label: 'حرفه‌ای', keywords: ['حرفه‌ای', 'پریمیوم'] },
    { value: 'emoji_events', label: 'جایزه', keywords: ['جایزه', 'جام'] },
    { value: 'verified', label: 'تأییدشده', keywords: ['تأیید', 'معتبر'] },
    { value: 'lightbulb', label: 'ایده', keywords: ['ایده', 'نوآوری'] },
    { value: 'explore', label: 'کاوش', keywords: ['کاوش', 'کشف'] },
    { value: 'public', label: 'جهانی', keywords: ['جهانی', 'دنیا'] },
    { value: 'eco', label: 'محیط زیست', keywords: ['محیط', 'طبیعت'] },
    { value: 'volunteer_activism', label: 'خیریه', keywords: ['خیریه', 'کمک'] },
    { value: 'diversity_3', label: 'تنوع', keywords: ['تنوع', 'اجتماعی'] },
    { value: 'psychology_alt', label: 'تفکر', keywords: ['تفکر', 'ذهن'] },
    // آیکون‌های تکمیلی (Google Material Icons)
    { value: 'home', label: 'خانه', keywords: ['خانه', 'home'] },
    { value: 'menu_book', label: 'کتاب باز', keywords: ['کتاب', 'مطالعه'] },
    { value: 'camera_alt', label: 'دوربین', keywords: ['دوربین', 'عکس'] },
    { value: 'work', label: 'کار', keywords: ['کار', 'شغل'] },
    { value: 'attach_money', label: 'پول', keywords: ['پول', 'مالی'] },
    { value: 'sports_esports', label: 'بازی', keywords: ['بازی', 'گیم'] },
    { value: 'apartment', label: 'ساختمان', keywords: ['ساختمان', 'برج'] },
    { value: 'shopping_cart', label: 'خرید', keywords: ['خرید', 'سبد'] },
    { value: 'build', label: 'ابزار', keywords: ['ابزار', 'تعمیر'] },
    { value: 'favorite', label: 'علاقه', keywords: ['علاقه', 'قلب'] },
    { value: 'record_voice_over', label: 'مکالمه', keywords: ['مکالمه', 'صدا'] },
    { value: 'bar_chart', label: 'نمودار', keywords: ['نمودار', 'آمار'] },
    { value: 'lock', label: 'قفل', keywords: ['قفل', 'امنیت'] },
    { value: 'smart_toy', label: 'ربات', keywords: ['ربات', 'هوش مصنوعی'] },
    { value: 'bolt', label: 'انرژی', keywords: ['انرژی', 'برق'] },
    { value: 'star', label: 'ستاره', keywords: ['ستاره', 'ویژه'] },
    { value: 'track_changes', label: 'هدف', keywords: ['هدف', 'هدف‌گذاری'] },
  ];

  /** شکلک‌های آماده برای دسته‌بندی‌ها */
  readonly emojiOptions: { value: string; label: string }[] = [
    { value: '📚', label: 'کتاب' },
    { value: '🎓', label: 'تحصیل' },
    { value: '💻', label: 'کامپیوتر' },
    { value: '🧠', label: 'هوش' },
    { value: '🚀', label: 'استارتاپ' },
    { value: '🎨', label: 'هنر' },
    { value: '🎵', label: 'موسیقی' },
    { value: '📷', label: 'عکاسی' },
    { value: '🎬', label: 'فیلم' },
    { value: '💼', label: 'کسب‌وکار' },
    { value: '💰', label: 'مالی' },
    { value: '📈', label: 'رشد' },
    { value: '🏥', label: 'پزشکی' },
    { value: '⚖️', label: 'حقوق' },
    { value: '🔬', label: 'علم' },
    { value: '🧮', label: 'ریاضی' },
    { value: '🌍', label: 'زبان' },
    { value: '🏗️', label: 'مهندسی' },
    { value: '🍳', label: 'آشپزی' },
    { value: '✈️', label: 'سفر' },
    { value: '🏋️', label: 'ورزش' },
    { value: '🎮', label: 'بازی' },
    { value: '🐾', label: 'حیوانات' },
    { value: '🌱', label: 'کشاورزی' },
    { value: '🏠', label: 'معماری' },
    { value: '🛒', label: 'فروشگاه' },
    { value: '🔧', label: 'تعمیرات' },
    { value: '💡', label: 'ایده' },
    { value: '🏆', label: 'جایزه' },
    { value: '❤️', label: 'سلامت' },
    { value: '🧘', label: 'مدیتیشن' },
    { value: '👶', label: 'کودک' },
    { value: '🗣️', label: 'مکالمه' },
    { value: '📊', label: 'تحلیل' },
    { value: '🔐', label: 'امنیت' },
    { value: '☁️', label: 'ابر' },
    { value: '🤖', label: 'ربات' },
    { value: '⚡', label: 'انرژی' },
    { value: '🌟', label: 'ویژه' },
    { value: '🎯', label: 'هدف' },
  ];

  readonly colorOptions = [
    { hex: '#8b5cf6', name: 'بنفش' },
    { hex: '#6366f1', name: 'ایندیگو' },
    { hex: '#3b82f6', name: 'آبی' },
    { hex: '#06b6d4', name: 'فیروزه‌ای' },
    { hex: '#10b981', name: 'سبز' },
    { hex: '#14b8a6', name: 'تیل' },
    { hex: '#f59e0b', name: 'کهربایی' },
    { hex: '#f97316', name: 'نارنجی' },
    { hex: '#ef4444', name: 'قرمز' },
    { hex: '#ec4899', name: 'صورتی' },
    { hex: '#a855f7', name: 'ارغوانی' },
    { hex: '#0ea5e9', name: 'آسمانی' },
  ];

  // ================= Computed =================
  filteredIcons = computed(() => {
    const query = this.iconSearchQuery().toLowerCase().trim();
    if (!query) return this.iconOptions;
    return this.iconOptions.filter(
      (icon) =>
        icon.value.toLowerCase().includes(query) ||
        icon.label.toLowerCase().includes(query) ||
        icon.keywords.some((k) => k.toLowerCase().includes(query)),
    );
  });

  /** شکلک‌های فیلترشده بر اساس جستجو */
  filteredEmojis = computed(() => {
    const query = this.iconSearchQuery().toLowerCase().trim();
    if (!query) return this.emojiOptions;
    return this.emojiOptions.filter(
      (e) => e.label.toLowerCase().includes(query) || e.value.includes(query),
    );
  });

  // ================= Getters =================
  /** حالت جاری دیالوگ */
  get mode(): CategoryDialogMode {
    if (this.data.category) return 'edit';
    return this.data.parent ? 'create-child' : 'create';
  }

  get isEditMode(): boolean {
    return this.mode === 'edit';
  }

  /** آیا در حال ساخت زیردسته هستیم؟ (والد قفل می‌شود) */
  get isChildMode(): boolean {
    return this.mode === 'create-child';
  }

  /**
   * والدهای مجاز برای انتخاب
   * فقط دسته‌های سطح بالا (root) — و در حالت ویرایش، بدون خودِ دستهٔ جاری
   */
  get parentCategories(): Category[] {
    const currentId = this.data.category?._id;
    return (this.data.categories || []).filter(
      (c) => (!c.parent || c.level === 0) && c._id !== currentId,
    );
  }

  get isFormValid(): boolean {
    return !!this.form.name && this.form.name.trim().length >= 2;
  }

  /** نام والدِ انتخاب‌شده */
  get selectedParentName(): string {
    if (!this.form.parent) return 'دسته اصلی (سطح بالا)';
    const parent =
      this.data.parent?._id === this.form.parent
        ? this.data.parent
        : this.data.categories.find((c) => c._id === this.form.parent);
    return parent?.name || 'دسته اصلی';
  }

  /** آیا والد قفل است؟ */
  get isParentLocked(): boolean {
    return this.isChildMode;
  }

  /** عنوان فارسی آیکون انتخاب‌شده (با نمایش نام فنی در صورت نیاز) */
  get selectedIconLabel(): string {
    if (!this.form.icon) return 'انتخاب کنید';
    const match = this.iconOptions.find((item) => item.value === this.form.icon);
    return match ? `${match.label} (${match.value})` : this.form.icon;
  }

  /** آیا رنگ معتبر انتخاب شده است؟ */
  get hasColor(): boolean {
    return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test((this.form.color || '').trim());
  }

  /** نرمال‌سازی رنگ هگز ۳ رقمی به ۶ رقمی برای input[type=color] و گرادیان */
  get normalizedColor(): string {
    return this.normalizeHex(this.form.color);
  }

  get headerIconBackground(): string {
    return this.hasColor
      ? this.getColorGradient(this.form.color)
      : 'linear-gradient(135deg, var(--primary-color, #6366f1), #7c3aed)';
  }

  get iconBackground(): string {
    return this.hasColor ? this.getColorGradient(this.form.color) : 'transparent';
  }

  // ================= Constructor & Lifecycle =================
  constructor() {
    // کلاس اختصاصی برای کنترل ریسپانسیو MatDialog بدون تأثیر روی سایر دیالوگ‌ها
    this.dialogRef.addPanelClass('category-dialog-panel');

    const cat = this.data.category;
    const rawParent = (cat as any)?.parent;
    const resolvedParentId =
      typeof rawParent === 'object' && rawParent !== null ? rawParent._id : rawParent;

    this.form = {
      name: cat?.name || '',
      slug: cat?.slug || '',
      description: cat?.description || '',
      icon: cat?.icon || 'category',
      iconType: cat?.iconType || 'material',
      customIconUrl: cat?.customIconUrl || '',
      // رنگ اختیاری — پیش‌فرض خالی (بدون رنگ پس‌زمینه)
      color: ((cat as any)?.color || '').trim(),
      // در حالت ساخت زیردسته، والدِ از پیش تعیین‌شده حتماً اعمال می‌شود
      parent: this.data.parent?._id || resolvedParentId || null,
      order: cat?.order ?? 0,
      isActive: cat?.isActive ?? true,
    };

    // تب آیکون را بر اساس نوع ذخیره‌شده باز کن
    if (cat?.iconType === 'custom') {
      this.activeIconTab.set('upload');
    } else if (cat?.iconType === 'emoji') {
      this.activeIconTab.set('emoji');
    } else {
      this.activeIconTab.set('material');
    }
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId) && typeof window.matchMedia === 'function') {
      this.mediaQueryList = window.matchMedia(MOBILE_BREAKPOINT);
      this.applyResponsiveDialogLayout(this.mediaQueryList.matches);
      this.mediaQueryList.addEventListener('change', this.handleViewportChange);
    }
  }

  ngOnDestroy(): void {
    this.mediaQueryList?.removeEventListener('change', this.handleViewportChange);
  }

  private applyResponsiveDialogLayout(isMobile: boolean): void {
    this.isMobile.set(isMobile);
    if (isMobile) {
      this.dialogRef.addPanelClass('category-dialog-panel--mobile');
      this.dialogRef.updateSize('100vw', '');
      this.dialogRef.updatePosition({ bottom: '0' });
    } else {
      this.dialogRef.removePanelClass('category-dialog-panel--mobile');
      this.dialogRef.updateSize('580px', '');
      this.dialogRef.updatePosition();
    }
  }

  // ================= Methods =================
  private normalizeHex(hex: string): string {
    const clean = (hex || '').trim();
    if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
      return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
    }
    return clean;
  }

  getColorGradient(hex: string): string {
    const fullHex = this.normalizeHex(hex);
    return `linear-gradient(135deg, ${fullHex}, ${fullHex}cc)`;
  }

  togglePreview(): void {
    this.isPreviewExpanded.update((v) => !v);
  }

  onNameChange(): void {
    // اسلاگ فقط در حالت ساخت تولید می‌شود؛ در ویرایش، اسلاگ فعلی حفظ می‌شود
    if (!this.data.category) {
      this.form.slug = generateSlug(this.form.name);
    }
  }

  /** بازتولید دستی اسلاگ از نام */
  regenerateSlug(): void {
    this.form.slug = generateSlug(this.form.name);
  }

  setTab(tab: 'basic' | 'appearance' | 'advanced'): void {
    if (this.activeTab() === tab) return;
    this.activeTab.set(tab);
    // بازگشت اسکرول محتوا به بالا هنگام جابه‌جایی بین تب‌ها در موبایل
    const el = this.dialogContentRef?.nativeElement;
    if (el) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  selectIcon(icon: string): void {
    this.form.icon = icon;
    this.form.iconType = 'material';
    this.form.customIconUrl = '';
    this.showIconPicker.set(false);
    this.iconSearchQuery.set('');
  }

  /** انتخاب شکلک */
  selectEmoji(emoji: string): void {
    this.form.icon = emoji;
    this.form.iconType = 'emoji';
    this.form.customIconUrl = '';
    this.showIconPicker.set(false);
    this.iconSearchQuery.set('');
  }

  /** انتخاب آیکون سفارشی (آپلودشده یا URL) */
  selectCustomIcon(url: string): void {
    this.form.customIconUrl = url;
    this.form.iconType = 'custom';
    this.showIconPicker.set(false);
    this.iconSearchQuery.set('');
  }

  /** آپلود فایل آیکون سفارشی */
  onIconFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowed.includes(file.type)) {
      this.snackBar.open('فقط فرمت‌های JPEG، PNG، GIF و WebP مجاز هستند', 'بستن', {
        duration: 4000,
        direction: 'rtl',
        panelClass: ['snackbar-error'],
      });
      input.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      this.snackBar.open('حجم فایل نباید بیشتر از ۲ مگابایت باشد', 'بستن', {
        duration: 4000,
        direction: 'rtl',
        panelClass: ['snackbar-error'],
      });
      input.value = '';
      return;
    }

    const formData = new FormData();
    formData.append('icon', file);

    this.isUploadingIcon.set(true);
    this.api
      .upload<{ url: string; customIconUrl: string }>('/categories/upload-icon', formData)
      .subscribe({
        next: (res) => {
          this.isUploadingIcon.set(false);
          const url = res.data?.url || res.data?.customIconUrl;
          if (url) {
            this.selectCustomIcon(url);
            this.snackBar.open('آیکون با موفقیت آپلود شد ✓', 'بستن', {
              duration: 3000,
              direction: 'rtl',
              panelClass: ['snackbar-success'],
            });
          }
        },
        error: (err) => {
          this.isUploadingIcon.set(false);
          this.snackBar.open(err?.error?.message || 'خطا در آپلود آیکون', 'بستن', {
            duration: 4000,
            direction: 'rtl',
            panelClass: ['snackbar-error'],
          });
        },
      });
    input.value = '';
  }

  /** اعمال آیکون از URL خارجی یا مسیر محلی /assets/... */
  applyCustomIconUrl(): void {
    const url = (this.customIconUrlInput() || '').trim();
    if (!url) return;
    const isHttpUrl = /^https?:\/\//i.test(url);
    const isLocalPath = /^\/(?!\/)/.test(url);
    if (!isHttpUrl && !isLocalPath) {
      this.snackBar.open('آدرس باید با http، https یا / شروع شود', 'بستن', {
        duration: 4000,
        direction: 'rtl',
        panelClass: ['snackbar-error'],
      });
      return;
    }
    this.selectCustomIcon(url);
    this.customIconUrlInput.set('');
    this.snackBar.open('آیکون اعمال شد ✓', 'بستن', {
      duration: 3000,
      direction: 'rtl',
      panelClass: ['snackbar-success'],
    });
  }

  /** حذف آیکون سفارشی */
  clearCustomIcon(): void {
    this.form.customIconUrl = '';
    this.form.iconType = 'material';
    this.form.icon = 'category';
  }

  setIconTab(tab: 'material' | 'emoji' | 'upload'): void {
    this.activeIconTab.set(tab);
    this.iconSearchQuery.set('');
  }

  selectColor(color: string): void {
    this.form.color = (color || '').trim();
  }

  /** حذف رنگ — دسته‌بندی فقط با آیکون/تصویر نمایش داده می‌شود */
  clearColor(): void {
    this.form.color = '';
  }

  toggleIconPicker(): void {
    this.showIconPicker.update((v) => !v);
    if (!this.showIconPicker()) {
      this.iconSearchQuery.set('');
    }
  }

  decrementOrder(): void {
    const current = Number(this.form.order) || 0;
    this.form.order = current > 0 ? current - 1 : 0;
  }

  incrementOrder(): void {
    const current = Number(this.form.order) || 0;
    this.form.order = Math.max(0, current + 1);
  }

  normalizeOrder(): void {
    const parsed = Math.floor(Number(this.form.order));
    this.form.order = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  save(): void {
    if (!this.isFormValid) {
      this.activeTab.set('basic');
      this.snackBar.open('لطفاً نام دسته‌بندی را وارد کنید', 'بستن', {
        duration: 3000,
        direction: 'rtl',
        panelClass: ['snackbar-error'],
      });
      return;
    }

    // در حالت ساخت زیردسته، والدِ از پیش تعیین‌شده قفل است و نباید تغییر کند
    const parentId = this.isChildMode ? this.data.parent?._id ?? null : this.form.parent || null;

    // والد نباید خودِ دسته باشد (ویرایش)
    if (this.isEditMode && parentId && this.data.category?._id === parentId) {
      this.snackBar.open('یک دسته‌بندی نمی‌تواند والد خودش باشد', 'بستن', {
        duration: 4000,
        direction: 'rtl',
        panelClass: ['snackbar-error'],
      });
      return;
    }

    this.normalizeOrder();
    this.isSaving.set(true);

    const payload: any = {
      name: this.form.name.trim(),
      slug: (this.form.slug || '').trim(),
      description: this.form.description?.trim() || '',
      icon: this.form.icon,
      iconType: this.form.iconType,
      customIconUrl: this.form.customIconUrl,
      color: this.hasColor ? this.form.color : '',
      parent: parentId,
      order: this.form.order,
      isActive: this.form.isActive,
    };

    const request$ = this.data.category
      ? this.api.put<any>(`/categories/${this.data.category._id}`, payload)
      : this.api.post<any>('/categories', payload);

    request$.subscribe({
      next: () => {
        const name = this.form.name.trim();
        if (this.isEditMode) {
          this.snackBar.open(`دسته‌بندی «${name}» ویرایش شد ✓`, 'بستن', {
            duration: 3000,
            direction: 'rtl',
            panelClass: ['snackbar-success'],
          });
        } else if (this.isChildMode) {
          this.snackBar.open(
            `زیردسته «${name}» زیر «${this.selectedParentName}» ایجاد شد ✓`,
            'بستن',
            {
              duration: 4000,
              direction: 'rtl',
              panelClass: ['snackbar-success'],
            },
          );
        } else {
          this.snackBar.open(`دسته‌بندی «${name}» ایجاد شد ✓`, 'بستن', {
            duration: 3000,
            direction: 'rtl',
            panelClass: ['snackbar-success'],
          });
        }
        this.dialogRef.close(true);
      },
      error: (err) => {
        this.snackBar.open(err?.error?.message || 'خطا در ذخیره دسته‌بندی', 'بستن', {
          duration: 4000,
          direction: 'rtl',
          panelClass: ['snackbar-error'],
        });
        this.isSaving.set(false);
      },
    });
  }

  close(): void {
    this.dialogRef.close(false);
  }
}
