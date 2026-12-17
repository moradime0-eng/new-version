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
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatMenuModule } from '@angular/material/menu';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';
import moment from 'jalali-moment';

import { ApiService } from '../../../core/services/api.service';
import { ServerClockService } from '../../../core/services/server-clock.service';
import { Campaign } from '../../../core/models/campaign.model';
import { ConfirmModalComponent } from '../../../shared/components/confirm-modal/confirm-modal.component';
import { PaginationComponent } from '../../../shared/components/pagination/pagination.component';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

/** تبدیل تاریخ میلادی به جلالی با فرمت مشخص */
function jalaliDate(value: string | Date | null | undefined, format: string): string {
  if (!value) return '';
  const m = moment(value).locale('fa');
  return m.isValid() ? m.format(format) : '';
}

function hexLuminance(hex: string): number {
  const clean = hex.trim().replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return 0.2;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const ch = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

type FilterStatus = 'all' | 'active' | 'scheduled' | 'expired' | 'inactive';
type ViewMode = 'grid' | 'list';
type MobileDensity = 'compact' | 'detailed';

interface RemainingTime {
  days: number;
  hours: number;
  mins: number;
  secs: number;
  total: number;
}

@Component({
  selector: 'app-campaigns-list',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatProgressSpinnerModule,
    MatMenuModule,
    ConfirmModalComponent,
    PaginationComponent,
  ],
  templateUrl: './campaigns-list.component.html',
  styleUrl: './campaigns-list.component.scss',
})
export class CampaignsListComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private platformId = inject(PLATFORM_ID);
  private readonly now = inject(ServerClockService).time;

  private subs = new Subscription();
  private campaignsSub?: Subscription;
  private statsSub?: Subscription;
  private searchTimeout?: ReturnType<typeof setTimeout>;
  private actionErrorTimeout?: ReturnType<typeof setTimeout>;
  private mediaQuery: MediaQueryList | null = null;
  private mediaListener: ((e: MediaQueryListEvent) => void) | null = null;
  private previousBodyOverflow = '';

  readonly pageSize = 12;
  readonly skeletonItems = [1, 2, 3, 4];

  // Core data & state
  campaigns = signal<Campaign[]>([]);
  isLoading = signal(true);
  error = signal<string | null>(null);
  actionError = signal<string | null>(null);
  togglingId = signal<string | null>(null);
  deletingId = signal<string | null>(null);
  showConfirmModal = signal(false);
  campaignToDelete = signal<Campaign | null>(null);

  // Responsive & mobile UI state
  isBrowser = signal(false);
  isMobile = signal(false);
  mobileDensity = signal<MobileDensity>('compact');
  selectedCampaign = signal<Campaign | null>(null);

  // Pagination
  currentPage = signal(1);
  totalPages = signal(1);
  totalCampaigns = signal(0);

  // Filters & View
  searchQuery = signal('');
  activeFilter = signal<FilterStatus>('all');
  viewMode = signal<ViewMode>('grid');

  filteredCampaigns = computed(() => this.campaigns());
  hasActiveFilters = computed(
    () => this.activeFilter() !== 'all' || this.searchQuery().trim().length > 0
  );

  // Statistics — loaded from /campaigns/stats (now includes inactive!)
  stats = signal<{
    total: number;
    active: number;
    scheduled: number;
    expired: number;
    inactive: number;
  }>({ total: 0, active: 0, scheduled: 0, expired: 0, inactive: 0 });

  ngOnInit(): void {
    const browser = isPlatformBrowser(this.platformId);
    this.isBrowser.set(browser);

    if (browser) {
      this.mediaQuery = window.matchMedia('(max-width: 900px)');
      this.applyMobileMatch(this.mediaQuery.matches);
      this.mediaListener = (e: MediaQueryListEvent) => this.applyMobileMatch(e.matches);
      this.mediaQuery.addEventListener('change', this.mediaListener);
    }

    this.loadCampaigns();
    this.loadStats();

    this.subs.add(
      this.router.events
        .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
        .subscribe((event) => {
          if (
            event.urlAfterRedirects === '/admin/campaigns' ||
            event.urlAfterRedirects.startsWith('/admin/campaigns?')
          ) {
            this.loadCampaigns();
            this.loadStats();
          }
        })
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.campaignsSub?.unsubscribe();
    this.statsSub?.unsubscribe();
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    if (this.actionErrorTimeout) clearTimeout(this.actionErrorTimeout);
    if (this.mediaQuery && this.mediaListener) {
      this.mediaQuery.removeEventListener('change', this.mediaListener);
    }
    this.unlockBodyScroll();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.selectedCampaign()) {
      this.closeDetailSheet();
    }
  }

  private applyMobileMatch(matches: boolean): void {
    this.isMobile.set(matches);
    if (!matches && this.selectedCampaign()) {
      this.closeDetailSheet();
    }
  }

  private showActionError(message: string): void {
    this.actionError.set(message);
    if (this.actionErrorTimeout) clearTimeout(this.actionErrorTimeout);
    this.actionErrorTimeout = setTimeout(() => this.actionError.set(null), 4500);
  }

  // ─── Mobile Detail Bottom Sheet ───

  openDetailSheet(campaign: Campaign): void {
    this.selectedCampaign.set(campaign);
    if (this.isBrowser()) {
      this.previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
  }

  closeDetailSheet(): void {
    this.selectedCampaign.set(null);
    this.unlockBodyScroll();
  }

  openDeleteFromSheet(campaign: Campaign): void {
    this.closeDetailSheet();
    this.confirmDelete(campaign);
  }

  toggleMobileDensity(): void {
    this.mobileDensity.update((d) => (d === 'compact' ? 'detailed' : 'compact'));
  }

  private unlockBodyScroll(): void {
    if (this.isBrowser()) {
      document.body.style.overflow = this.previousBodyOverflow;
    }
  }

  // ─── Data Loading (with stale-request cancellation) ───

  refreshAll(): void {
    this.loadCampaigns();
    this.loadStats();
  }

  loadCampaigns(): void {
    // Cancel any in-flight request so rapid filter switches never show stale data
    this.campaignsSub?.unsubscribe();
    this.isLoading.set(true);
    this.error.set(null);

    const params: Record<string, any> = {
      page: this.currentPage(),
      limit: this.pageSize,
    };

    const status = this.activeFilter();
    if (status !== 'all') {
      params['status'] = status;
    }

    const search = this.searchQuery().trim();
    if (search) {
      params['search'] = search;
    }

    this.campaignsSub = this.api.getPaginated<Campaign>('/campaigns', params).subscribe({
      next: (res) => {
        this.campaigns.set(res.success && Array.isArray(res.data) ? res.data : []);

        if (res.meta) {
          const pages = Math.max(res.meta.totalPages || 0, 1);
          this.totalPages.set(pages);
          this.totalCampaigns.set(res.meta.total || 0);

          if (this.currentPage() > pages) {
            this.currentPage.set(pages);
            this.loadCampaigns();
            return;
          }
        } else {
          this.totalPages.set(1);
          this.totalCampaigns.set(this.campaigns().length);
        }
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set(err?.error?.message || 'خطا در بارگذاری کمپین‌ها');
        this.campaigns.set([]);
        this.isLoading.set(false);
      },
    });
  }

  loadStats(): void {
    this.statsSub?.unsubscribe();
    this.statsSub = this.api
      .get<{
        total: number;
        active: number;
        scheduled: number;
        expired: number;
        inactive: number;
      }>('/campaigns/stats')
      .subscribe({
        next: (res) => {
          if (res.success && res.data) {
            this.stats.set({
              total: res.data.total || 0,
              active: res.data.active || 0,
              scheduled: res.data.scheduled || 0,
              expired: res.data.expired || 0,
              inactive: res.data.inactive || 0,
            });
          }
        },
        error: () => {
          const all = this.campaigns();
          this.stats.set({
            total: this.totalCampaigns() || all.length,
            active: all.filter((c) => this.getCampaignStatus(c) === 'active').length,
            scheduled: all.filter((c) => this.getCampaignStatus(c) === 'scheduled').length,
            expired: all.filter((c) => this.getCampaignStatus(c) === 'expired').length,
            inactive: all.filter((c) => this.getCampaignStatus(c) === 'inactive').length,
          });
        },
      });
  }

  onPageChange(page: number): void {
    this.currentPage.set(page);
    this.loadCampaigns();
    if (this.isBrowser()) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  // ─── Status & Time Helpers ───

  getCampaignStatus(campaign: Campaign): FilterStatus {
    if (!campaign.isActive) return 'inactive';
    const now = this.now();
    if (now === null) return 'all';
    const startAt = new Date(campaign.startAt).getTime();
    const endAt = new Date(campaign.endAt).getTime();
    if (now < startAt) return 'scheduled';
    if (now >= endAt) return 'expired';
    return 'active';
  }

  getStatusMeta(campaign: Campaign): { label: string; class: string; icon: string } {
    const status = this.getCampaignStatus(campaign);
    const map: Record<FilterStatus, { label: string; class: string; icon: string }> = {
      active: { label: 'فعال', class: 'status-active', icon: 'bolt' },
      scheduled: { label: 'زمان‌بندی شده', class: 'status-scheduled', icon: 'schedule' },
      expired: { label: 'منقضی شده', class: 'status-expired', icon: 'history' },
      inactive: { label: 'غیرفعال', class: 'status-inactive', icon: 'pause_circle' },
      all: { label: '-', class: '', icon: '' },
    };
    return map[status];
  }

  getRemainingTime(campaign: Campaign): RemainingTime | null {
    if (this.getCampaignStatus(campaign) !== 'active') return null;
    const endAt = new Date(campaign.endAt).getTime();
    const now = this.now();
    if (now === null) return null;
    const diff = endAt - now;
    if (diff <= 0) return null;
    const days = Math.floor(diff / 86_400_000);
    const hours = Math.floor((diff / 3_600_000) % 24);
    const mins = Math.floor((diff / 60_000) % 60);
    const secs = Math.floor((diff / 1000) % 60);
    return { days, hours, mins, secs, total: diff };
  }

  formatRemainingCompact(remaining: RemainingTime): string {
    const hh = this.toFaPad(remaining.hours);
    const mm = this.toFaPad(remaining.mins);
    const ss = this.toFaPad(remaining.secs);
    if (remaining.days > 0) {
      return `${this.toFa(remaining.days)} روز · ${hh}:${mm}`;
    }
    return `${hh}:${mm}:${ss}`;
  }

  getTimeUntilStart(campaign: Campaign): string | null {
    if (this.getCampaignStatus(campaign) !== 'scheduled') return null;
    const startAt = new Date(campaign.startAt).getTime();
    const now = this.now();
    if (now === null) return null;
    const diff = startAt - now;
    if (diff <= 0) return null;
    const days = Math.floor(diff / 86_400_000);
    const hours = Math.floor((diff / 3_600_000) % 24);
    if (days > 0) return `${this.toFa(days)} روز و ${this.toFa(hours)} ساعت دیگر`;
    const mins = Math.floor((diff / 60_000) % 60);
    if (hours > 0) return `${this.toFa(hours)} ساعت و ${this.toFa(mins)} دقیقه دیگر`;
    return `${this.toFa(Math.max(1, mins))} دقیقه دیگر`;
  }

  getTimeUntilStartShort(campaign: Campaign): string | null {
    if (this.getCampaignStatus(campaign) !== 'scheduled') return null;
    const startAt = new Date(campaign.startAt).getTime();
    const now = this.now();
    if (now === null) return null;
    const diff = startAt - now;
    if (diff <= 0) return null;
    const days = Math.floor(diff / 86_400_000);
    if (days > 0) return `شروع ${this.toFa(days)} روز دیگر`;
    const hours = Math.max(1, Math.floor(diff / 3_600_000));
    return `شروع ${this.toFa(hours)} ساعت دیگر`;
  }

  getProgressPercent(campaign: Campaign): number {
    const start = new Date(campaign.startAt).getTime();
    const end = new Date(campaign.endAt).getTime();
    const now = this.now();
    if (now === null || now < start || end <= start) return 0;
    if (now >= end) return 100;
    return Math.round(((now - start) / (end - start)) * 100);
  }

  // ─── Formatting & Discount Helpers ───

  toFa(value: number | string): string {
    return toPersianDigits(value);
  }

  toFaPad(value: number): string {
    return toPersianDigits(String(value).padStart(2, '0'));
  }

  getScopeLabel(campaign: Campaign): string {
    if (campaign.scope === 'all') return 'همه دوره‌ها';
    return `${this.toFa(campaign.categories?.length || 0)} دسته‌بندی`;
  }

  /** عدد خالص تخفیف برای نمایش کنار برچسب «تخفیف / تومان تخفیف» (رفع تکرار «تومان») */
  getDiscountAmount(campaign: Campaign): string {
    if (campaign.discountType === 'percentage') return `${this.toFa(campaign.discountValue)}٪`;
    return campaign.discountValue.toLocaleString('fa-IR');
  }

  /** نمایش کامل تخفیف در نمای لیستی و Bottom Sheet */
  getDiscountLabel(campaign: Campaign): string {
    if (campaign.discountType === 'percentage') return `${this.toFa(campaign.discountValue)}٪`;
    return `${campaign.discountValue.toLocaleString('fa-IR')} تومان`;
  }

  /** نمایش فشرده برای کارت‌های موبایل */
  getDiscountCompact(campaign: Campaign): string {
    if (campaign.discountType === 'percentage') {
      return `${this.toFa(campaign.discountValue)}٪ تخفیف`;
    }
    return `${campaign.discountValue.toLocaleString('fa-IR')} تومان`;
  }

  /** سقف تخفیف — مطابق قرارداد فعلی بک‌اند شما (ریال به تومان). */
  getMaxDiscountToman(campaign: Campaign): number {
    return Math.round((campaign.maxDiscount || 0) / 10);
  }

  // ─── Theme & Custom Colors Support ───

  hasCustomColors(campaign: Campaign): boolean {
    const c = campaign.colors;
    if (!c) return false;
    return Boolean((c.gradient && c.gradient.length >= 2) || c.background);
  }

  getCampaignThemeVars(campaign: Campaign): Record<string, string> {
    const c = campaign.colors;
    if (!c) return {};
    const angle = c.gradientAngle ?? 125;
    const gradient = (c.gradient ?? []).filter(Boolean);
    if (gradient.length >= 2) {
      return {
        '--theme-1': gradient[0],
        '--theme-2': gradient[gradient.length - 1],
        '--theme-glow': gradient[0],
        '--theme-bg': `linear-gradient(${angle}deg, ${gradient.join(', ')})`,
      };
    }
    if (c.background) {
      return {
        '--theme-1': c.background,
        '--theme-2': c.background,
        '--theme-glow': c.background,
        '--theme-bg': `linear-gradient(${angle}deg, ${c.background}, ${c.background})`,
      };
    }
    return {};
  }

  isLightBanner(campaign: Campaign): boolean {
    const c = campaign.colors;
    if (c) {
      const stops = (c.gradient ?? []).filter(Boolean);
      if (stops.length >= 2) {
        const avg = stops.reduce((sum, hex) => sum + hexLuminance(hex), 0) / stops.length;
        return avg > 0.52;
      }
      if (c.background) {
        return hexLuminance(c.background) > 0.52;
      }
    }
    return campaign.theme === 'gold' || campaign.theme === 'green';
  }

  getThemeIcon(theme: string): string {
    switch (theme) {
      case 'cold':
        return 'ac_unit';
      case 'gold':
        return 'workspace_premium';
      case 'green':
        return 'eco';
      case 'fire':
      default:
        return 'local_fire_department';
    }
  }

  getThemeLabel(theme: string): string {
    switch (theme) {
      case 'cold':
        return 'سرد';
      case 'gold':
        return 'طلایی';
      case 'green':
        return 'سبز';
      case 'fire':
      default:
        return 'آتشین';
    }
  }

  formatDate(dateString: string): string {
    return jalaliDate(dateString, 'YYYY/MM/DD');
  }

  formatTime(dateString: string): string {
    return jalaliDate(dateString, 'HH:mm');
  }

  // ─── Filter & Search ───

  setFilter(filterStatus: FilterStatus): void {
    if (this.activeFilter() === filterStatus) return;
    this.activeFilter.set(filterStatus);
    this.currentPage.set(1);
    this.loadCampaigns();
  }

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    this.searchTimeout = setTimeout(() => {
      this.currentPage.set(1);
      this.loadCampaigns();
    }, 350);
  }

  clearSearch(): void {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    this.searchQuery.set('');
    this.currentPage.set(1);
    this.loadCampaigns();
  }

  resetFilters(): void {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    this.searchQuery.set('');
    this.activeFilter.set('all');
    this.currentPage.set(1);
    this.loadCampaigns();
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  // ─── CRUD Actions & Navigation ───

  editCampaign(campaign: Campaign): void {
    this.router.navigate(['/admin/campaigns', campaign._id, 'edit']);
  }

  confirmDelete(campaign: Campaign): void {
    this.campaignToDelete.set(campaign);
    this.showConfirmModal.set(true);
  }

  deleteCampaign(): void {
    const campaign = this.campaignToDelete();
    if (!campaign || this.deletingId()) return;
    this.deletingId.set(campaign._id);
    this.subs.add(
      this.api.delete(`/campaigns/${campaign._id}`).subscribe({
        next: (res) => {
          if (res.success) {
            this.showConfirmModal.set(false);
            this.campaignToDelete.set(null);
            this.loadCampaigns();
            this.loadStats();
          } else {
            this.showActionError(res.message || 'خطا در حذف کمپین');
          }
          this.deletingId.set(null);
        },
        error: (err) => {
          this.showActionError(err?.error?.message || 'خطا در حذف کمپین');
          this.deletingId.set(null);
        },
      })
    );
  }

  cancelDelete(): void {
    this.showConfirmModal.set(false);
    this.campaignToDelete.set(null);
  }

  toggleActive(campaign: Campaign): void {
    if (this.togglingId() === campaign._id) return;
    this.togglingId.set(campaign._id);
    this.subs.add(
      this.api
        .put<Campaign>(`/campaigns/${campaign._id}`, { isActive: !campaign.isActive })
        .subscribe({
          next: (res) => {
            if (res.success && res.data) {
              const updated = res.data;
              this.campaigns.update((list) =>
                list.map((c) => (c._id === campaign._id ? updated : c))
              );
              if (this.selectedCampaign()?._id === campaign._id) {
                this.selectedCampaign.set(updated);
              }
              this.loadStats();
              if (this.activeFilter() !== 'all') {
                this.loadCampaigns();
              }
            } else {
              this.showActionError(res.message || 'خطا در تغییر وضعیت کمپین');
            }
            this.togglingId.set(null);
          },
          error: (err) => {
            this.showActionError(err?.error?.message || 'خطا در تغییر وضعیت کمپین');
            this.togglingId.set(null);
          },
        })
    );
  }

  duplicateCampaign(campaign: Campaign): void {
    this.router.navigate(['/admin/campaigns/new'], { queryParams: { duplicate: campaign._id } });
  }

  createNew(): void {
    this.router.navigate(['/admin/campaigns/new']);
  }

  trackByCampaignId(_: number, c: Campaign): string {
    return c._id;
  }
}
