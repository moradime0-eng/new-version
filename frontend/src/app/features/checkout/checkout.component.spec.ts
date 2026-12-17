import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { CartService } from '../../core/services/cart.service';
import { PaymentService, WalletSummary } from '../../core/services/payment.service';
import { CheckoutComponent } from './checkout.component';

@Component({ template: '' })
class WalletPageStub {}

describe('checkout payment selection', () => {
  let fixture: ComponentFixture<CheckoutComponent>;
  let wallet: Subject<WalletSummary>;
  let createPayment: jasmine.Spy;
  let total: number;

  beforeEach(async () => {
    total = 100_000;
    wallet = new Subject();
    createPayment = jasmine.createSpy('createPayment').and.returnValue(of({ success: false }));
    TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [
        provideRouter([{ path: 'wallet', component: WalletPageStub }]),
        {
          provide: CartService,
          useValue: {
            cart: () => ({ items: [{ course: 'course-id', priceAtAdd: total }] }),
            cartCount: () => 1,
            totalPrice: () => total,
          },
        },
        {
          provide: PaymentService,
          useValue: { getWalletSummary: () => wallet, createPayment },
        },
      ],
    });

    fixture = TestBed.createComponent(CheckoutComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  function setWalletBalance(balance: number): void {
    wallet.next({ wallet: { balance, totalDeposited: balance, totalWithdrawn: 0 }, recentTransactions: [] });
    fixture.detectChanges();
  }

  function selectPayment(method: 'nikpal' | 'wallet'): void {
    const radio: HTMLInputElement = fixture.nativeElement.querySelector(`input[value="${method}"]`);
    radio.closest('label')!.click();
    fixture.detectChanges();
  }

  function payButton(): HTMLButtonElement {
    return fixture.nativeElement.querySelector('.btn-pay');
  }

  it('requires an explicit selection and submits the method the customer chose', () => {
    expect(fixture.nativeElement.querySelector('input[type="radio"]:checked')).toBeNull();
    expect(payButton().disabled).toBeTrue();
    fixture.componentInstance.submitOrder();
    expect(createPayment).not.toHaveBeenCalled();

    selectPayment('wallet');
    expect(payButton().disabled).toBeTrue();
    setWalletBalance(total);
    expect(payButton().disabled).toBeFalse();
    payButton().click();
    expect(createPayment).toHaveBeenCalledWith(jasmine.objectContaining({ paymentMethod: 'wallet' }));
    createPayment.calls.reset();

    selectPayment('nikpal');
    expect(fixture.nativeElement.querySelector('input[type="radio"]:checked').value).toBe('nikpal');
    payButton().click();
    expect(createPayment).toHaveBeenCalledWith(jasmine.objectContaining({ paymentMethod: 'nikpal' }));

    const selected: HTMLElement = fixture.nativeElement.querySelector('.payment-option.selected');
    const check = selected.querySelector('.option-check')!;
    const badges = selected.querySelector('.option-badges')!;
    expect(check.textContent?.trim()).toBe('check_circle');
    expect(check.getBoundingClientRect().right).toBeLessThanOrEqual(badges.getBoundingClientRect().left);
  });

  it('keeps an underfunded wallet selectable and navigates to top-up only from its link', async () => {
    setWalletBalance(0);
    const router = TestBed.inject(Router);
    const startingUrl = router.url;
    selectPayment('wallet');
    expect(fixture.componentInstance.paymentMethod).toBe('wallet');
    expect(payButton().disabled).toBeTrue();
    expect(payButton().textContent).toContain('موجودی کیف پول کافی نیست');
    fixture.componentInstance.submitOrder();
    expect(createPayment).not.toHaveBeenCalled();
    expect(router.url).toBe(startingUrl);

    fixture.nativeElement.querySelector('.wallet-actions a').click();
    await fixture.whenStable();
    expect(router.url).toBe('/wallet');
  });

  it('submits a zero-total order without a payment choice', () => {
    total = 0;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.payment-methods')).toBeNull();
    expect(payButton().disabled).toBeFalse();
    payButton().click();
    expect(createPayment).toHaveBeenCalledWith(jasmine.objectContaining({ paymentMethod: 'free' }));
  });
});
