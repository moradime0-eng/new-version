import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-admin-breadcrumb',
  imports: [MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let parent = parentPage();
    <nav class="breadcrumb" dir="rtl" aria-label="مسیر صفحه">
      <a [routerLink]="parent.link">
        <mat-icon aria-hidden="true">{{ parent.icon }}</mat-icon>
        <span>{{ parent.label }}</span>
      </a>
      <mat-icon class="separator" aria-hidden="true">chevron_left</mat-icon>
      <span class="current" aria-current="page">{{ label() }}</span>
    </nav>
  `,
  styles: `
    :host {
      display: block;
    }

    .breadcrumb {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.875rem;
    }

    a {
      display: inline-flex;
      min-block-size: 36px;
      align-items: center;
      flex: none;
      gap: 4px;
      color: var(--text-secondary, #64748b);
      text-decoration: none;
    }

    a:hover, a:focus-visible {
      color: var(--primary-color, #6366f1);
      text-decoration: underline;
    }

    mat-icon {
      flex: none;
      inline-size: 18px;
      block-size: 18px;
      font-size: 18px;
    }

    .separator {
      color: var(--text-muted, #94a3b8);
    }

    .current {
      color: var(--text-primary, #0f172a);
      font-weight: 600;
    }

    :host(.on-hero) .breadcrumb {
      inline-size: fit-content;
      padding-inline: 0.625rem;
      border-radius: 0.5rem;
      background: rgba(36, 16, 68, 0.28);
    }

    :host(.on-hero) a,
    :host(.on-hero) .separator,
    :host(.on-hero) .current {
      color: #fff;
    }
  `,
})
export class AdminBreadcrumbComponent {
  readonly label = input.required<string>();
  readonly parent = input<'dashboard' | 'home'>('dashboard');

  protected readonly parentPage = computed(() => this.parent() === 'home'
    ? { link: '/', icon: 'home', label: 'صفحهٔ اصلی' }
    : { link: '/admin/dashboard', icon: 'dashboard', label: 'پنل مدیریت' },
  );
}
