import { CommonModule } from '@angular/common';
import { Component, OnDestroy, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../../core/services/auth.service';
import { ThemeService } from '../../../core/services/theme.service';

type Method = 'email' | 'phone' | 'github' | 'google';
type Step = 'method' | 'otp' | 'password' | 'profile';
type AuthMode = 'login' | 'register';

@Component({
  selector: 'app-auth-flow',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule, MatIconModule],
  templateUrl: './auth-flow.component.html',
  styleUrl: './auth-flow.component.scss',
})
export class AuthFlowComponent implements OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);
  readonly theme = inject(ThemeService);

  readonly mode = signal<AuthMode>('login');
  readonly method = signal<Method>('email');
  readonly step = signal<Step>('method');
  readonly challengeId = signal('');
  readonly continuation = signal('');
  readonly isNew = signal(false);
  readonly initialAdminAvailable = signal<boolean | null>(null);
  readonly busy = signal(false);
  readonly showPassword = signal(false);
  readonly showConfirmPassword = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  readonly resendIn = signal(0);
  readonly oauthTicket = signal('');
  readonly maskedIdentifier = signal('');
  private timer?: ReturnType<typeof setInterval>;

  constructor() {
    this.mode.set(this.router.url.split('?')[0].endsWith('/register') ? 'register' : 'login');
    this.oauthTicket.set(this.route.snapshot.queryParamMap.get('oauthTicket') || '');
    if (this.oauthTicket()) this.method.set('email');
    const oauthError = this.route.snapshot.queryParamMap.get('error');
    if (oauthError)
      this.error.set(
        oauthError === 'oauth_cancelled'
          ? 'فرایند ورود لغو شد.'
          : 'ورود با ارائه‌دهنده ناموفق بود. دوباره تلاش کنید.',
      );
    const requestedRole = this.route.snapshot.queryParamMap.get('role');
    if (requestedRole === 'instructor' || requestedRole === 'student')
      this.credentials.controls.role.setValue(requestedRole);
  }

  readonly identifier = this.fb.nonNullable.control('', [Validators.required]);
  readonly otp = this.fb.nonNullable.control('', [
    Validators.required,
    Validators.pattern(/^\d{6}$/),
  ]);
  readonly credentials = this.fb.nonNullable.group({
    password: [
      '',
      [Validators.required, Validators.pattern(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/)],
    ],
    confirmPassword: ['', Validators.required],
    fullName: ['', [Validators.minLength(3), Validators.maxLength(100)]],
    role: ['student' as 'student' | 'instructor', Validators.required],
  });

  get title(): string {
    return this.step() === 'method'
      ? this.mode() === 'login'
        ? 'ورود به همایون'
        : 'ساخت حساب در همایون'
      : this.step() === 'otp'
        ? 'تأیید هویت شما'
        : this.step() === 'password'
          ? 'رمز عبور حساب'
          : 'تکمیل پروفایل';
  }
  get channelCaption(): string {
    return this.method() === 'email' ? 'ایمیل' : 'شماره موبایل';
  }
  get currentIdentifier(): string {
    return this.maskedIdentifier() || this.identifier.value;
  }
  get passwordHasLength(): boolean {
    return this.credentials.controls.password.value.length >= 8;
  }
  get passwordHasMixedCase(): boolean {
    return (
      /[A-Z]/.test(this.credentials.controls.password.value) &&
      /[a-z]/.test(this.credentials.controls.password.value)
    );
  }
  get passwordHasNumber(): boolean {
    return /\d/.test(this.credentials.controls.password.value);
  }

  normalizeOtpInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = this.toEnglishDigits(input.value).replace(/\D/g, '').slice(0, 6);
    input.value = value;
    this.otp.setValue(value);
  }

  private toEnglishDigits(value: string): string {
    return value.replace(/[۰-۹٠-٩]/g, (digit) =>
      String(
        '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) >= 0
          ? '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)
          : '٠١٢٣٤٥٦٧٨٩'.indexOf(digit),
      ),
    );
  }

  selectMethod(method: Method): void {
    this.method.set(method);
    this.identifier.reset('');
    this.error.set('');
  }

  sendCode(): void {
    this.error.set('');
    this.message.set('');
    const selectedMethod = this.method();
    if (selectedMethod === 'github' || selectedMethod === 'google') {
      this.startOAuth(selectedMethod);
      return;
    }
    const value =
      this.method() === 'phone'
        ? this.toEnglishDigits(this.identifier.value.trim())
        : this.identifier.value.trim();
    if (this.method() === 'phone') this.identifier.setValue(value);
    const autoLinkedChannel = !!this.oauthTicket() && !value;
    const valid =
      autoLinkedChannel ||
      (this.method() === 'email'
        ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
        : /^(?:(?:\+|00)98|0)?9\d{9}$/.test(value.replace(/[\s()-]/g, '')));
    if (!valid) {
      this.identifier.setErrors({ ...(this.identifier.errors || {}), format: true });
      this.identifier.markAsTouched();
      this.error.set(
        this.method() === 'email'
          ? 'لطفاً ایمیل معتبر وارد کنید.'
          : 'شماره موبایل ایران را به‌درستی وارد کنید.',
      );
      return;
    }
    this.busy.set(true);
    this.auth
      .sendAuthCode(this.method() as 'email' | 'phone', value, this.oauthTicket() || undefined)
      .subscribe({
        next: (response) => {
          const data = response.data;
          if (!data) {
            this.fail(null, 'پاسخ سرویس قابل‌خواندن نیست.');
            return;
          }
          this.challengeId.set(data.challengeId);
          this.maskedIdentifier.set(data.maskedIdentifier);
          this.method.set(data.channel);
          this.step.set('otp');
          this.otp.reset('');
          this.startCountdown(data.resendAfterSeconds || 60);
          this.busy.set(false);
        },
        error: (err) => {
          this.fail(err, 'ارسال کد انجام نشد. دوباره تلاش کنید.');
        },
      });
  }

  verifyCode(): void {
    if (this.otp.invalid) {
      this.otp.markAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.auth.verifyAuthCode(this.challengeId(), this.otp.value).subscribe({
      next: (response) => {
        const data = response.data;
        if (!data) {
          this.fail(null, 'پاسخ سرویس قابل‌خواندن نیست.');
          return;
        }
        this.continuation.set(data.continuationToken);
        this.isNew.set(data.isNewAccount);
        if (data.isNewAccount) {
          this.auth.checkFirstUser().subscribe({
            next: (status) =>
              this.initialAdminAvailable.set(
                status.success ? status.data?.isFirstUser === true : null,
              ),
            error: () => this.initialAdminAvailable.set(null),
          });
        }
        if (!data.needsPassword && !data.needsProfile) {
          this.auth
            .completeAuthFlow({ continuationToken: data.continuationToken, password: '' }, false)
            .subscribe({
              next: (result) => this.finishSession(result),
              error: (err) => this.fail(err, 'تکمیل ورود با GitHub انجام نشد.'),
            });
          return;
        }
        this.step.set(data.needsProfile ? 'profile' : 'password');
        this.busy.set(false);
      },
      error: (err) => this.fail(err, 'کد واردشده معتبر نیست یا منقضی شده است.'),
    });
  }

  resendCode(): void {
    if (this.resendIn() > 0) return;
    this.sendCode();
  }

  complete(): void {
    this.error.set('');
    const form = this.credentials;
    const password = form.controls.password.value;
    if (form.controls.password.invalid) {
      form.controls.password.markAsTouched();
      this.error.set('رمز باید حداقل ۸ نویسه و شامل حروف بزرگ، کوچک و عدد انگلیسی باشد.');
      return;
    }
    if (this.isNew() && password !== form.controls.confirmPassword.value) {
      form.controls.confirmPassword.markAsTouched();
      this.error.set('تکرار رمز عبور با رمز واردشده مطابقت ندارد.');
      return;
    }
    if (
      this.isNew() &&
      (form.controls.fullName.invalid || form.controls.fullName.value.trim().length < 3)
    ) {
      form.controls.fullName.markAsTouched();
      this.error.set('نام کامل را وارد کنید.');
      return;
    }
    this.busy.set(true);
    this.auth
      .completeAuthFlow({
        continuationToken: this.continuation(),
        password,
        ...(this.isNew()
          ? {
              fullName: form.controls.fullName.value.trim(),
              role: form.controls.role.value,
            }
          : {}),
      }, this.isNew())
      .subscribe({
        next: (response) => this.finishSession(response),
        error: (err) => this.fail(err, 'احراز هویت تکمیل نشد. اطلاعات را بررسی کنید.'),
      });
  }

  startOAuth(provider: 'github' | 'google'): void {
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl') || '/';
    this.auth.startOAuth(provider, this.safeReturnUrl(returnUrl));
  }
  goBack(): void {
    this.error.set('');
    if (this.step() === 'otp') {
      this.step.set('method');
      this.stopCountdown();
    } else if (this.step() === 'password') this.step.set('otp');
    else if (this.step() === 'profile') this.step.set('otp');
  }
  editIdentifier(): void {
    this.step.set('method');
    this.stopCountdown();
    this.error.set('');
  }
  togglePassword(): void {
    this.showPassword.update((value) => !value);
  }
  toggleConfirmPassword(): void {
    this.showConfirmPassword.update((value) => !value);
  }
  setRole(role: 'student' | 'instructor'): void {
    this.credentials.controls.role.setValue(role);
  }
  toggleTheme(): void {
    this.theme.toggleTheme();
  }

  private finishSession(response: any): void {
    const data = response?.data;
    if (data?.user) this.auth.setUser(data.user);
    const queryReturn = this.route.snapshot.queryParamMap.get('returnUrl') || '/';
    const serverTarget = data?.redirectTo || '/';
    const target =
      serverTarget === '/instructor-application' || this.oauthTicket()
        ? this.safeReturnUrl(serverTarget)
        : this.safeReturnUrl(queryReturn);
    this.busy.set(false);
    this.router.navigateByUrl(target, { replaceUrl: true });
  }

  private fail(err: any, fallback: string): void {
    this.error.set(err?.error?.message || err?.message || fallback);
    this.busy.set(false);
  }
  private safeReturnUrl(url: string): string {
    return url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/auth') ? url : '/';
  }
  private startCountdown(seconds: number): void {
    this.stopCountdown();
    this.resendIn.set(seconds);
    this.timer = setInterval(() => {
      const next = this.resendIn() - 1;
      this.resendIn.set(next);
      if (next <= 0) this.stopCountdown();
    }, 1000);
  }
  private stopCountdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
  ngOnDestroy(): void {
    this.stopCountdown();
  }
}
