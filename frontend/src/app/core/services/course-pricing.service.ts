import { inject, Injectable } from '@angular/core';
import { Course } from '../models/course.model';
import { ServerClockService } from './server-clock.service';

export type CoursePriceSource = Partial<Pick<Course,
  'price' | 'isFree' | 'pricing' | 'discountPrice' | 'discountEndsAt' | 'currentPrice' |
  'discountPercentage' | 'countdownDiscount' | 'activeCampaign'>>;

type Countdown = { remainingSeconds: number; progress: number };

const percentFormatter = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
export const formatCourseDiscount = (percent: number): string => percentFormatter.format(percent);

export function resolveCoursePricing(course: CoursePriceSource, now: number | null) {
  const snapshot = course.pricing;
  const originalPrice = course.isFree ? 0 : (snapshot?.originalPrice ?? course.price ?? 0);
  let price = snapshot?.currentPrice ?? course.currentPrice ?? course.discountPrice ?? originalPrice;
  let percent = snapshot?.currentDiscountPercent ?? course.discountPercentage ?? discountPercent(originalPrice, price);
  let campaignApplied = snapshot?.campaignApplied === true;
  let priceBeforeCampaign = snapshot?.priceBeforeCampaign ?? price;
  const offer = snapshot?.campaignOffer;
  const campaign = offer ?? course.activeCampaign;
  const configured = course.countdownDiscount;
  const isCountdown = snapshot?.discountType === 'countdown' || (!snapshot && configured?.enabled === true);
  let countdown: Countdown | null = null;

  if (originalPrice === 0) {
    return { originalPrice, price: 0, percent: 0, campaignApplied: false, priceBeforeCampaign: 0, campaign, countdown };
  }

  if (now !== null) {
    // The server provides the schedule. The same server-clock sample drives price and timer.
    const start = Date.parse(snapshot?.discountStartAt ?? configured?.startAt ?? '');
    const end = Date.parse(snapshot?.discountEndAt ?? configured?.endAt ?? '');
    const initial = snapshot?.initialPercent ?? configured?.initialPercent;
    const final = snapshot?.finalPercent ?? configured?.finalPercent;
    const campaignStart = Date.parse(offer?.startAt ?? '');
    const campaignEnd = Date.parse(campaign?.endAt ?? '');
    const useCoursePrice = !campaignApplied || !!offer || now >= campaignEnd;

    if (useCoursePrice) {
      if (campaignApplied) {
        price = snapshot?.priceBeforeCampaign ??
          (snapshot?.discountType === 'manual' ? course.discountPrice ?? originalPrice : originalPrice);
      }
      percent = campaignApplied ? discountPercent(originalPrice, price) : percent;
      campaignApplied = false;

      if (isCountdown && Number.isFinite(end)) {
        const courseCountdown = activeCountdown(now, start, end);
        if (now >= end) {
          percent = final ?? 0;
          price = Math.round(originalPrice * (1 - percent / 100));
        } else if (courseCountdown && (Number.isFinite(start) || snapshot?.discountActive)) {
          countdown = courseCountdown;
          if (initial !== undefined && final !== undefined && start < end) {
            const stepPercent = snapshot?.stepPercent ?? configured?.stepPercent;
            const stepMinutes = snapshot?.stepIntervalMinutes ?? configured?.stepIntervalMinutes;
            const mode = snapshot?.countdownMode ?? configured?.mode;
            let reduction = countdown.progress * (initial - final);
            if (mode === 'step') {
              reduction = stepPercent && stepMinutes ? Math.floor((now - start) / (stepMinutes * 60_000)) * stepPercent : 0;
            }
            percent = Math.max(final, initial - reduction);
            price = Math.round(originalPrice * (1 - percent / 100));
          }
        } else if (now < start) {
          price = originalPrice;
          percent = 0;
        }
      } else if (!isCountdown && now >= Date.parse(snapshot?.discountEndAt ?? course.discountEndsAt ?? '')) {
        price = originalPrice;
        percent = 0;
      }

      priceBeforeCampaign = price;
      if (offer && now >= campaignStart && now < campaignEnd) {
        const discount = offer.discountType === 'percentage'
          ? Math.min(Math.floor(price * offer.discountValue / 100), offer.maxDiscount || Infinity)
          : offer.discountValue;
        const offerPrice = Math.max(offer.minimumPrice, Math.floor(price - discount), 0);
        if (offerPrice < price) {
          price = offerPrice;
          percent = discountPercent(originalPrice, price);
          campaignApplied = true;
        }
      }
    }

    if (campaignApplied) {
      countdown = activeCountdown(now, campaignStart, campaignEnd);
    }
  }

  return { originalPrice, price, percent, campaignApplied, priceBeforeCampaign, campaign, countdown: price < originalPrice ? countdown : null };
}

function activeCountdown(now: number, start: number, end: number): Countdown | null {
  if (!Number.isFinite(end) || now >= end || now < start) return null;

  return {
    remainingSeconds: Math.ceil((end - now) / 1000),
    progress: start < end ? (now - start) / (end - start) : 0,
  };
}

function discountPercent(originalPrice: number, price: number): number {
  return originalPrice > 0 ? Math.max(0, Math.round((originalPrice - price) / originalPrice * 100)) : 0;
}

export type CoursePricingView = ReturnType<typeof resolveCoursePricing>;

@Injectable({ providedIn: 'root' })
export class CoursePricingService {
  private readonly serverClock = inject(ServerClockService);

  resolve(course: CoursePriceSource) {
    return resolveCoursePricing(course, this.serverClock.time());
  }
}
