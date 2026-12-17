import {
  Component,
  inject,
  computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { CampaignService } from '../../../core/services/campaign.service';
import { buildBannerStyle } from '../../../core/utils/color.utils';
import { distinctBannerMessage } from '../../../core/utils/campaign-text.utils';
@Component({
  selector: 'app-campaign-banner',
  standalone: true,
  imports: [CommonModule, MatIconModule, MatButtonModule],
  templateUrl: './campaign-banner.component.html',
  styleUrl: './campaign-banner.component.scss',
})
export class CampaignBannerComponent {
  protected campaignService = inject(CampaignService);
  readonly countdown = computed(() => this.campaignService.formattedRemainingTime());

  /**
   * ⚠️ FIX: متن پیام بنر فقط وقتی نمایش داده می‌شود که با عنوان کمپین فرق دارد.
   * بدون این بررسی، عنوان «کمپین جدید» دو بار پشت‌سرهم نمایش داده می‌شد.
   */
  readonly distinctMessage = computed(() => {
    const campaign = this.campaignService.activeCampaign();
    return distinctBannerMessage(campaign?.title, campaign?.bannerText);
  });

  /** Theme-specific icon */
  readonly themeIcon = computed(() => {
    const campaign = this.campaignService.activeCampaign();
    if (!campaign) return 'local_fire_department';
    switch (campaign.theme) {
      case 'fire':
        return 'local_fire_department';
      case 'cold':
        return 'ac_unit';
      case 'gold':
        return 'workspace_premium';
      case 'green':
        return 'eco';
      default:
        return 'local_fire_department';
    }
  });

  /** Theme-specific CSS class */
  readonly themeClass = computed(() => {
    const campaign = this.campaignService.activeCampaign();
    return campaign ? `theme-${campaign.theme}` : 'theme-fire';
  });

  /**
   * 🎨 Inline style built from the admin's custom colors.
   * When present, it overrides the built-in CSS theme variables.
   */
  readonly customStyle = computed(() => {
    const campaign = this.campaignService.activeCampaign();
    return buildBannerStyle(campaign?.colors);
  });

  /** Dismiss the banner (saves to localStorage) */
  dismiss(): void {
    const campaign = this.campaignService.activeCampaign();
    if (campaign) {
      this.campaignService.dismiss(campaign._id);
    }
  }
}
