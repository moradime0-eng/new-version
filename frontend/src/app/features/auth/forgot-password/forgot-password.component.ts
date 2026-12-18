import { Component, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterModule, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../../core/services/auth.service';
import { ThemeService } from '../../../core/services/theme.service';

type RecoveryChannel = 'email' | 'phone';
type RecoveryStep = 'identifier' | 'otp' | 'password';

@Component({
  selector: 'app-forgot-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule, MatIconModule],
  templateUrl: './forgot-password.component.html',
  styleUrl: './forgot-password.component.scss',
})
export class ForgotPasswordComponent implements OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  readonly themeService = inject(ThemeService);
  private readonly router = inject(Router);

  readonly channel = signal<RecoveryChannel>('email');
  readonly step = signal<RecoveryStep>('identifier');
  readonly busy = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly maskedIdentifier = signal('');
  readonly challengeId = signal('');
  readonly continuationToken = signal('');
  readonly resendIn = signal(0);
  readonly showPassword = signal(false);
  readonly showConfirmPassword = signal(false);
  private timer?: ReturnType<typeof setInterval>;

  readonly identifier = this.fb.nonNullable.control('', Validators.required);
  readonly otp = this.fb.nonNullable.control('', [Validators.required, Validators.pattern(/^\d{6}$/)]);
  readonly passwordForm = this.fb.nonNullable.group({
    newPassword: ['', [Validators.required, Validators.pattern(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/)]],
    confirmPassword: ['', Validators.required],
  });

  selectChannel(channel: RecoveryChannel): void {
    this.channel.set(channel);
    this.identifier.reset('');
    this.errorMessage.set('');
  }

  sendCode(): void {
    this.errorMessage.set('');
    this.successMessage.set('');
    let value = this.identifier.value.trim();
    if (this.channel() === 'email') {
      value = value.toLowerCase();
      if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        this.identifier.markAsTouched();
        this.errorMessage.set('لطفاً ایمیل معتبر وارد کنید.');
        return;
      }
    } else {
      value = this.toEnglishDigits(value).replace(/[\s()-]/g, '').replace(/^\+98/, '0').replace(/^0098/, '0');
      if (!/^09\d{9}$/.test(value)) {
        this.identifier.markAsTouched();
        this.errorMessage.set('شماره موبایل ایران را با قالب معتبر وارد کنید.');
        return;
      }
    }
    this.identifier.setValue(value);
    this.busy.set(true);
    this.authService.sendRecoveryCode(this.channel(), value).subscribe({
      next: response => {
        const data = response.data;
        if (!data) { this.fail(null, 'پاسخ سرویس قابل‌خواندن نیست.'); return; }
        this.challengeId.set(data.challengeId);
        this.channel.set(data.channel);
        this.maskedIdentifier.set(data.maskedIdentifier);
        this.otp.reset('');
        this.step.set('otp');
        this.startCountdown(data.resendAfterSeconds || 60);
        this.successMessage.set('اگر حسابی با این شناسه وجود داشته باشد، کد بازیابی ارسال می‌شود.');
        this.busy.set(false);
      },
      error: err => this.fail(err, 'ارسال درخواست بازیابی انجام نشد. کمی بعد دوباره تلاش کنید.'),
    });
  }

  normalizeOtp(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = this.toEnglishDigits(input.value).replace(/\D/g, '').slice(0, 6);
    input.value = value;
    this.otp.setValue(value);
  }

  verifyCode(): void {
    if (this.otp.invalid) { this.otp.markAsTouched(); return; }
    this.errorMessage.set('');
    this.busy.set(true);
    this.authService.verifyRecoveryCode(this.challengeId(), this.otp.value).subscribe({
      next: response => {
        const data = response.data;
        if (!data?.continuationToken || !data.isRecovery) {
          this.fail(null, 'کد بازیابی نامعتبر یا منقضی شده است.');
          return;
        }
        this.continuationToken.set(data.continuationToken);
        this.step.set('password');
        this.successMessage.set('کد تأیید شد. رمز عبور جدید را انتخاب کنید.');
        this.busy.set(false);
      },
      error: err => this.fail(err, 'کد بازیابی نامعتبر یا منقضی شده است.'),
    });
  }

  resendCode(): void { if (this.resendIn() === 0 && !this.busy()) this.sendCode(); }

  completeRecovery(): void {
    const { newPassword, confirmPassword } = this.passwordForm.getRawValue();
    if (this.passwordForm.invalid || !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(newPassword)) {
      this.passwordForm.markAllAsTouched();
      this.errorMessage.set('رمز باید حداقل ۸ نویسه و شامل حروف بزرگ، کوچک و عدد انگلیسی باشد.');
      return;
    }
    if (newPassword !== confirmPassword) {
      this.passwordForm.controls.confirmPassword.markAsTouched();
      this.errorMessage.set('تکرار رمز عبور مطابقت ندارد.');
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    this.authService.completePasswordRecovery({
      continuationToken: this.continuationToken(),
      newPassword,
      confirmPassword,
    }).subscribe({
      next: response => {
        if (!response.success) { this.fail(null, 'بازیابی رمز عبور تکمیل نشد.'); return; }
        this.successMessage.set('رمز عبور تغییر کرد. در حال انتقال به صفحه ورود…');
        this.busy.set(false);
        this.stopCountdown();
        setTimeout(() => this.router.navigate(['/auth/login']), 1200);
      },
      error: err => this.fail(err, 'بازیابی رمز عبور تکمیل نشد.'),
    });
  }

  back(): void {
    this.errorMessage.set('');
    this.successMessage.set('');
    if (this.step() === 'password') this.step.set('otp');
    else if (this.step() === 'otp') { this.step.set('identifier'); this.stopCountdown(); }
  }
  togglePassword(): void { this.showPassword.update(value => !value); }
  toggleConfirmPassword(): void { this.showConfirmPassword.update(value => !value); }
  toggleTheme(): void { this.themeService.toggleTheme(); }
  ngOnDestroy(): void { this.stopCountdown(); }

  private startCountdown(seconds: number): void {
    this.stopCountdown();
    this.resendIn.set(seconds);
    this.timer = setInterval(() => {
      this.resendIn.update(value => Math.max(0, value - 1));
      if (this.resendIn() === 0) this.stopCountdown();
    }, 1000);
  }
  private stopCountdown(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
  private fail(error: any, fallback: string): void {
    this.errorMessage.set(error?.error?.message || error?.message || fallback);
    this.busy.set(false);
  }
  private toEnglishDigits(value: string): string {
    return value.replace(/[۰-۹٠-٩]/g, digit => {
      const persian = '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit);
      return String(persian >= 0 ? persian : '٠١٢٣٤٥٦٧٨٩'.indexOf(digit));
    });
  }
}
