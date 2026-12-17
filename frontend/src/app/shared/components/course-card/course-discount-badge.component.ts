import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { CoursePricingView, formatCourseDiscount } from '../../../core/services/course-pricing.service';

@Component({
  selector: 'app-course-discount-badge',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `:host { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px; }`,
  template: `
    @let timer = countdown();
    @if (view().percent > 0 && (!timer || showPercentWithCountdown())) {
      <span class="off" dir="ltr">{{ formatDiscount(view().percent) }}٪</span>
    }
    @if (timer) {
      <div class="countdown-chip active">
        <div class="countdown-chip__inner">
          <mat-icon class="countdown-chip__icon">timer</mat-icon>
          <span class="countdown-chip__label">{{ timer.text }}</span>
        </div>
        <div class="countdown-chip__bar">
          <span class="countdown-chip__fill" [style.width.%]="timer.progress"></span>
        </div>
      </div>
    }
  `,
})
export class CourseDiscountBadgeComponent {
  readonly view = input.required<CoursePricingView>();
  readonly showPercentWithCountdown = input(false);
  protected readonly formatDiscount = formatCourseDiscount;

  protected readonly countdown = computed(() => {
    const countdown = this.view().countdown;
    if (!countdown) return null;
    const totalSec = countdown.remainingSeconds;
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (part: number) => String(part).padStart(2, '0');
    const text = days > 0
      ? `${days}روز ${hours}:${pad(mins)}:${pad(secs)}`
      : `${pad(hours)}:${pad(mins)}:${pad(secs)}`;

    return { text, progress: countdown.progress * 100 };
  });
}
