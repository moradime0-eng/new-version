import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { ApiService } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';
import { DiscussionService } from '../../../core/services/discussion.service';
import { TomanPipe } from '../../../shared/pipes/toman.pipe';
import { JalaliDatePipe } from '../../../shared/pipes/jalali-date.pipe';
import { AdminBreadcrumbComponent } from '../admin-breadcrumb.component';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ApiResponse<T> {
  success: boolean;
  data?: T;
}

interface DashboardHealthItem {
  label: string;
  icon?: string;
  /** e.g. 'ok' | 'warn' | 'degraded' | 'error' | 'down' */
  status?: string;
  statusLabel?: string;
}

interface ActivityItem {
  type: string;
  icon: string;
  color: string;
  title: string;
  description: string;
  time: string;
}

interface DashboardStats {
  users?: { total?: number; newThisMonth?: number };
  courses?: { total?: number; pending?: number; published?: number };
  revenue?: { total?: number; thisMonth?: number; lastMonth?: number };
  tickets?: { open?: number; total?: number };
  orders?: { total?: number; pending?: number };
  instructors?: { total?: number };
  recentActivities?: ActivityItem[];
  /**
   * Optional. Only rendered when the API actually returns it — the old
   * version hard-coded «سالم» for the database, storage and payment
   * gateway, which is exactly the kind of false confidence an admin
   * panel must never give.
   */
  systemHealth?: DashboardHealthItem[];
  health?: DashboardHealthItem[];
}

interface QuickLink {
  label: string;
  description: string;
  icon: string;
  route: string;
  color: string;
  badge?: number;
}

interface AlertItem {
  icon: string;
  color: string;
  title: string;
  desc: string;
  route: string;
}

interface SummaryItem {
  label: string;
  value: number;
  icon: string;
  color: string;
}

interface HealthRow {
  label: string;
  icon: string;
  tone: 'ok' | 'warn' | 'error';
  statusLabel: string;
}

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    MatIconModule,
    TomanPipe,
    JalaliDatePipe,
    AdminBreadcrumbComponent,
  ],
  templateUrl: './admin-dashboard.component.html',
  styleUrl: './admin-dashboard.component.scss',
})
export class AdminDashboardComponent implements OnInit {
  private readonly discussionService = inject(DiscussionService);
  private readonly destroyRef = inject(DestroyRef);

  stats = signal<DashboardStats | null>(null);

  /** First load only — this is what shows the skeleton. */
  isLoading = signal<boolean>(true);

  /**
   * Refresh is tracked separately on purpose. The old refresh button
   * re-used `isLoading`, so pressing «بروزرسانی» threw the whole
   * dashboard away and rebuilt it from a skeleton. Now the data stays
   * on screen and only the button spins.
   */
  isRefreshing = signal<boolean>(false);

  hasError = signal<boolean>(false);
  lastUpdated = signal<string | null>(null);
  currentTime = signal<string>('');

  /*
   * NOTE — the week/month/year tabs are gone.
   * `setPeriod()` only flipped a signal; every number on the page stayed
   * monthly because /dashboard/admin doesn't return per-period data.
   * A control that looks functional but isn't is worse than no control.
   * Bring the tabs back together with a `?period=` parameter on the API.
   */

  /** تعداد پرسش‌های بی‌پاسخ در کل پلتفرم (برای نشان روی لینک پرسش و پاسخ) */
  unansweredQuestions = signal<number>(0);

  readonly skeletonStats = [0, 1, 2, 3];
  readonly skeletonLinks = [0, 1, 2, 3, 4, 5];

  constructor(
    private api: ApiService,
    public authService: AuthService,
  ) {}

  ngOnInit(): void {
    this.updateGreeting();
    this.loadDashboard();
    this.loadQuestionStats();
  }

  /* ---------------------------------------------------------------- */
  /*  Loading                                                          */
  /* ---------------------------------------------------------------- */

  loadDashboard(refresh = false): void {
    if (refresh) {
      if (this.isRefreshing()) return;
      this.isRefreshing.set(true);
      this.loadQuestionStats();
    } else {
      this.isLoading.set(true);
    }
    this.hasError.set(false);

    this.api
      .get<DashboardStats>('/dashboard/admin')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          if (res?.success && res.data) {
            this.stats.set(res.data);
            this.lastUpdated.set(new Date().toISOString());
          } else {
            this.hasError.set(true);
          }
          this.stopLoading();
        },
        error: () => {
          this.hasError.set(true);
          this.stopLoading();
        },
      });
  }

  /** Template-facing helpers, so the markup stays readable. */
  refresh(): void {
    this.loadDashboard(true);
  }

  retry(): void {
    this.loadQuestionStats();
    this.loadDashboard();
  }

  private stopLoading(): void {
    this.isLoading.set(false);
    this.isRefreshing.set(false);
  }

  /** آمار پرسش‌های بی‌پاسخ — ادمین به همه دوره‌ها دسترسی دارد */
  private loadQuestionStats(): void {
    this.discussionService
      .getInstructorQuestionStats()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res: any) => {
          if (res?.success && res.data) {
            this.unansweredQuestions.set(res.data.unanswered || 0);
          }
        },
        // A failed question count must never take the dashboard down.
        error: () => this.unansweredQuestions.set(0),
      });
  }

  updateGreeting(): void {
    const hour = new Date().getHours();
    if (hour < 5) this.currentTime.set('شب بخیر');
    else if (hour < 12) this.currentTime.set('صبح بخیر');
    else if (hour < 15) this.currentTime.set('ظهر بخیر');
    else if (hour < 20) this.currentTime.set('عصر بخیر');
    else this.currentTime.set('شب بخیر');
  }

  /* ---------------------------------------------------------------- */
  /*  Derived data                                                     */
  /* ---------------------------------------------------------------- */

  /** Full error screen only when we have nothing at all to show. */
  showErrorState = computed(() => this.hasError() && !this.stats());

  /** Refresh failed but stale data is still on screen. */
  showStaleNotice = computed(() => this.hasError() && !!this.stats());

  displayStats = computed(() => {
    const d = this.stats() || {};
    return {
      totalUsers: d.users?.total || 0,
      newUsers: d.users?.newThisMonth || 0,
      totalCourses: d.courses?.total || 0,
      pendingCourses: d.courses?.pending || 0,
      publishedCourses: d.courses?.published || 0,
      totalRevenue: d.revenue?.total || 0,
      monthlyRevenue: d.revenue?.thisMonth || 0,
      openTickets: d.tickets?.open || 0,
      totalTickets: d.tickets?.total || 0,
      totalOrders: d.orders?.total || 0,
      pendingOrders: d.orders?.pending || 0,
      totalInstructors: d.instructors?.total || 0,
    };
  });

  /**
   * Returns null when there is no previous month to compare against,
   * instead of inventing a 0%. Negative growth is rendered too — the
   * old template quietly hid every bad month.
   */
  revenueTrend = computed(() => {
    const revenue = this.stats()?.revenue;
    const current = revenue?.thisMonth;
    const last = revenue?.lastMonth;
    if (current == null || !last) return null;

    const value = Math.round(((current - last) / last) * 100);
    return {
      value,
      isUp: value >= 0,
      label: `${value > 0 ? '+' : ''}${value}٪`,
    };
  });

  /**
   * Everything waiting on an admin, in one queue. Unanswered questions
   * belong here too; they used to exist only as a badge buried in the
   * quick links.
   */
  alerts = computed<AlertItem[]>(() => {
    const s = this.displayStats();
    const questions = this.unansweredQuestions();
    const items: AlertItem[] = [];

    if (s.pendingCourses > 0) {
      items.push({
        icon: 'pending_actions',
        color: 'amber',
        title: `${s.pendingCourses} دوره در انتظار تأیید`,
        desc: 'دوره‌های جدید پیش از انتشار نیاز به بررسی دارند',
        route: '/admin/courses',
      });
    }
    if (s.openTickets > 0) {
      items.push({
        icon: 'mark_email_unread',
        color: 'rose',
        title: `${s.openTickets} تیکت باز`,
        // Was '/support' here and '/admin/tickets' in the quick links.
        desc: 'درخواست‌های پشتیبانی هنوز پاسخ نگرفته‌اند',
        route: '/admin/tickets',
      });
    }
    if (questions > 0) {
      items.push({
        icon: 'question_answer',
        color: 'purple',
        title: `${questions} پرسش بی‌پاسخ`,
        desc: 'شرکت‌کنندگان دوره‌ها منتظر پاسخ هستند',
        route: '/admin/questions',
      });
    }
    if (s.pendingOrders > 0) {
      items.push({
        icon: 'shopping_bag',
        color: 'blue',
        title: `${s.pendingOrders} سفارش در انتظار`,
        desc: 'این سفارش‌ها نیاز به بررسی مالی دارند',
        route: '/admin/payments',
      });
    }
    return items;
  });

  quickLinks = computed<QuickLink[]>(() => {
    const s = this.displayStats();
    return [
      {
        label: 'مدیریت کاربران',
        description: 'جستجو، وضعیت و نقش کاربران',
        icon: 'group',
        route: '/admin/users',
        color: 'blue',
      },
      {
        label: 'مدیریت دوره‌ها',
        description: 'بررسی، تأیید و انتشار دوره‌ها',
        icon: 'library_books',
        route: '/admin/courses',
        color: 'purple',
        badge: s.pendingCourses > 0 ? s.pendingCourses : undefined,
      },
      {
        label: 'درخواست‌های مدرس',
        description: 'بررسی درخواست‌های تبدیل به مدرس',
        icon: 'school',
        route: '/admin/instructor-applications',
        color: 'blue',
      },
      {
        label: 'مسیرهای یادگیری',
        description: 'چینش دوره‌ها در مسیرهای آموزشی',
        icon: 'route',
        route: '/admin/learning-paths',
        color: 'purple',
      },
      {
        label: 'تراکنش‌های مالی',
        description: 'پرداخت‌ها، سفارش‌ها و تسویه‌ها',
        icon: 'account_balance_wallet',
        route: '/admin/payments',
        color: 'green',
      },
      {
        label: 'تیکت‌های پشتیبانی',
        description: 'پاسخ‌گویی به درخواست‌های کاربران',
        icon: 'support_agent',
        route: '/admin/tickets',
        color: 'rose',
        badge: s.openTickets > 0 ? s.openTickets : undefined,
      },
      {
        label: 'مدیریت پرسش و پاسخ',
        description: 'پاسخ به پرسش‌های دوره‌ها',
        icon: 'question_answer',
        route: '/admin/questions',
        color: 'amber',
        badge:
          this.unansweredQuestions() > 0
            ? this.unansweredQuestions()
            : undefined,
      },
      {
        label: 'مدیریت دسته‌بندی‌ها',
        description: 'ساختار دسته‌بندی دوره‌ها',
        icon: 'category',
        route: '/admin/categories',
        color: 'amber',
      },
      {
        label: 'کمپین‌های تخفیف',
        description: 'فلش‌سیل‌ها و تخفیف‌های زمان‌دار',
        icon: 'local_offer',
        route: '/admin/campaigns',
        color: 'orange',
      },
      {
        label: 'تنظیمات سیستم',
        description: 'پیکربندی عمومی پلتفرم',
        icon: 'settings',
        route: '/admin/settings',
        color: 'slate',
      },
    ];
  });

  /** Sidebar numbers that aren't already in the KPI row. */
  summaryItems = computed<SummaryItem[]>(() => {
    const s = this.displayStats();
    return [
      {
        label: 'مدرس',
        value: s.totalInstructors,
        icon: 'co_present',
        color: 'purple',
      },
      {
        label: 'کل سفارش‌ها',
        value: s.totalOrders,
        icon: 'shopping_cart',
        color: 'green',
      },
      {
        label: 'دوره منتشرشده',
        value: s.publishedCourses,
        icon: 'publish',
        color: 'blue',
      },
      {
        label: 'کل تیکت‌ها',
        value: s.totalTickets,
        icon: 'confirmation_number',
        color: 'amber',
      },
    ];
  });

  /**
   * Real health rows when the API sends them; otherwise the one thing
   * this component actually knows — whether its own request worked.
   */
  healthRows = computed<HealthRow[]>(() => {
    const d = this.stats();
    const rows = d?.systemHealth || d?.health;

    if (Array.isArray(rows) && rows.length > 0) {
      return rows.map((row) => {
        const status = (row.status || '').toLowerCase();
        const tone: HealthRow['tone'] =
          status.includes('error') || status.includes('down')
            ? 'error'
            : status.includes('warn') || status.includes('degraded')
              ? 'warn'
              : 'ok';
        return {
          label: row.label,
          icon: row.icon || 'dns',
          tone,
          statusLabel:
            row.statusLabel ||
            (tone === 'ok' ? 'سالم' : tone === 'warn' ? 'کند' : 'قطع'),
        };
      });
    }

    const ok = !this.hasError();
    return [
      {
        label: 'سرویس داشبورد',
        icon: ok ? 'cloud_done' : 'cloud_off',
        tone: ok ? 'ok' : 'error',
        statusLabel: ok ? 'متصل' : 'قطع',
      },
    ];
  });

  systemOk = computed(() =>
    this.healthRows().every((row) => row.tone === 'ok'),
  );

  recentActivities = computed<ActivityItem[]>(() => {
    const activities = this.stats()?.recentActivities;
    return Array.isArray(activities) ? activities : [];
  });

  /* ---------------------------------------------------------------- */
  /*  trackBy — keeps the DOM stable across refreshes                  */
  /* ---------------------------------------------------------------- */

  trackByRoute(_: number, item: { route: string }): string {
    return item.route;
  }

  trackByLabel(_: number, item: { label: string }): string {
    return item.label;
  }

  trackByActivity(_: number, item: ActivityItem): string {
    return `${item.time}-${item.title}`;
  }
}
