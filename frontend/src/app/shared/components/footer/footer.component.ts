import {
  Component,
  OnInit,
  AfterViewInit,
  Inject,
  PLATFORM_ID,
  DestroyRef,
  ElementRef,
  ViewChild,
  inject,
  signal,
  computed,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { SettingsService } from '../../../core/services/settings.service';
import { CourseService } from '../../../core/services/course.service';
import { Category } from '../../../core/models/category.model';

@Component({
  selector: 'app-footer',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, MatIconModule],
  templateUrl: './footer.component.html',
  styleUrl: './footer.component.scss',
})
export class FooterComponent implements OnInit, AfterViewInit {
  public settingsService = inject(SettingsService);
  private courseService = inject(CourseService);
  private destroyRef = inject(DestroyRef);

  @ViewChild('mapContainer', { static: false })
  private mapContainer?: ElementRef<HTMLElement>;

  /**
   * دسته‌بندی‌های فوتر — کاملاً داینامیک از API.
   */
  readonly footerCategories = signal<Category[]>([]);
  readonly visibleCategories = computed(() => this.footerCategories().slice(0, 6));
  readonly enamadImageUnavailable = signal(false);

  currentPersianYear = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(
    new Date(),
  );

  newsletterEmail = '';
  isSubscribed = false;

  // 📍 مختصات دقیق پلاس کد گوگل مپس (8GW6+5C7) - ساختمان خورشید، میدان امام حسن (ع)
  private readonly latitude = 32.34552;
  private readonly longitude = 51.50356;

  /** لینک مستقیم مسیریابی برای کاربران موبایل */
  readonly googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${this.latitude},${this.longitude}`;

  constructor(@Inject(PLATFORM_ID) private platformId: Object) {}

  ngOnInit(): void {
    this.settingsService.loadSettings().subscribe();
    this.loadFooterCategories();
  }

  /** بارگذاری دسته‌بندی‌های ریشه از API (بدون داده static) */
  private loadFooterCategories(): void {
    this.courseService.getParentCategories().subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.footerCategories.set(res.data.filter((c) => c.isActive));
        }
      },
      error: () => {
        this.footerCategories.set([]);
      },
    });
  }

  ngAfterViewInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;

    const target = this.mapContainer?.nativeElement;
    if (!target || typeof IntersectionObserver === 'undefined') {
      this.initMap();
      return;
    }

    // لود تنبل نقشه وقتی کاربر به نزدیکی فوتر اسکرول می‌کند
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          this.initMap();
        }
      },
      { rootMargin: '250px 0px' },
    );

    io.observe(target);
    this.destroyRef.onDestroy(() => io.disconnect());
  }

  private async initMap(): Promise<void> {
    const leaflet = await import('leaflet');
    const L = (leaflet as any).default || leaflet;

    const container = document.getElementById('footer-map');
    if (!container) return;

    // تنظیم آیکون مارکر
    const iconUrl = 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png';
    const shadowUrl = 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png';
    const iconDefault = L.icon({
      iconUrl,
      shadowUrl,
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34],
      shadowSize: [41, 41],
    });
    L.Marker.prototype.options.icon = iconDefault;

    const isTouchDevice =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

    // ایجاد نقشه دقیقاً روی ساختمان خورشید
    // در موبایل dragging غیرفعال است تا اسکرول صفحه روی نقشه گیر نکند
    const map = L.map('footer-map', {
      center: [this.latitude, this.longitude],
      zoom: 16,
      zoomControl: !isTouchDevice,
      scrollWheelZoom: false,
      dragging: !isTouchDevice,
      tap: false,
      attributionControl: false,
    });

    // بارگذاری تایل‌های نقشه
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(map);

    // علامت‌گذاری دقیق موقعیت آموزشگاه روی ساختمان خورشید
    const marker = L.marker([this.latitude, this.longitude]).addTo(map);
    marker.bindPopup(
      `
      <div style="font-family: inherit; text-align: right; direction: rtl; padding: 2px; line-height: 1.55;">
        <strong style="color: #4f46e5; font-size: 12px; display: block; margin-bottom: 2px;">شرکت فناوری اطلاعات همایون اصفهان</strong>
        <span style="font-size: 11px; color: #334155;">مبارکه، بلوار ولایت، میدان امام حسن (ع)، ساختمان خورشید، طبقه ۲</span>
      </div>
    `,
    );

    // در دسکتاپ پاپ‌آپ باز باشد؛ در موبایل بسته می‌ماند تا کادر کوچک نقشه را نپوشاند
    if (!isTouchDevice) {
      marker.openPopup();
    }

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 300);

    this.destroyRef.onDestroy(() => {
      clearTimeout(resizeTimer);
      map.remove();
    });
  }

  onSubscribeNewsletter(event: Event): void {
    event.preventDefault();
    if (!this.newsletterEmail || !this.newsletterEmail.includes('@')) return;

    this.isSubscribed = true;
    this.newsletterEmail = '';

    setTimeout(() => {
      this.isSubscribed = false;
    }, 4000);
  }

  scrollToTop(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? 'instant' : 'smooth',
    });
  }
}