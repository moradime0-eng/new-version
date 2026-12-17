import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { AmountInputDirective } from './amount-input.directive';

@Component({
  imports: [AmountInputDirective, FormsModule, ReactiveFormsModule],
  template: `
    <input appAmountInput [formControl]="price" />
    <input appAmountInput [(ngModel)]="walletAmount" />
  `,
})
class AmountFormComponent {
  price = new FormControl<number | null>(750_000.5);
  walletAmount: number | null = null;
}

describe('AmountInputDirective', () => {
  let fixture: ComponentFixture<AmountFormComponent>;
  let priceInput: HTMLInputElement;
  let walletInput: HTMLInputElement;

  beforeEach(async () => {
    fixture = TestBed.createComponent(AmountFormComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    [priceInput, walletInput] = fixture.nativeElement.querySelectorAll('input');
  });

  function enter(input: HTMLInputElement, value: string, caret = value.length): void {
    input.value = value;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event('input'));
  }

  it('formats a saved price and keeps the model numeric when pasting or clearing it', () => {
    expect(priceInput.value).toBe('۷۵۰,۰۰۰.۵');

    enter(priceInput, '١٢٬٣۴۵٫۵');
    expect(priceInput.value).toBe('۱۲,۳۴۵.۵');
    expect(fixture.componentInstance.price.value).toBe(12_345.5);

    enter(priceInput, '');
    expect(fixture.componentInstance.price.value).toBeNull();
  });

  it('formats a wallet preset and keeps the caret in place when regrouping an edit', async () => {
    fixture.componentInstance.walletAmount = 100_000;
    fixture.detectChanges();
    await fixture.whenStable();
    expect(walletInput.value).toBe('۱۰۰,۰۰۰');

    enter(walletInput, '19۰۰,۰۰۰', 2);
    expect(walletInput.value).toBe('۱,۹۰۰,۰۰۰');
    expect(walletInput.selectionStart).toBe(3);
    expect(fixture.componentInstance.walletAmount).toBe(1_900_000);
  });
});
