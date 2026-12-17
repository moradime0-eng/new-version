import { Directive, ElementRef, Renderer2, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
const groupSeparators = /[,،٬\s]/g;

@Directive({
  selector: 'input[appAmountInput]',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: AmountInputDirective, multi: true }],
  host: {
    '(input)': 'handleInput($event)',
    '(blur)': 'onTouched()',
  },
})
export class AmountInputDirective implements ControlValueAccessor {
  private readonly input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private readonly renderer = inject(Renderer2);
  private onChange: (value: number | null) => void = () => {};
  onTouched = () => {};

  writeValue(value: number | string | null | undefined): void {
    this.renderer.setProperty(this.input, 'value', this.format(this.normalize(String(value ?? ''))));
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.renderer.setProperty(this.input, 'disabled', disabled);
  }

  handleInput(event: Event): void {
    const raw = this.input.value;
    const normalized = this.normalize(raw);
    const isNumeric = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized);
    const amount = isNumeric ? Number(normalized) : NaN;

    if (isNumeric || /^-?\.?$/.test(normalized)) {
      const formatted = this.format(normalized);
      if (formatted !== raw) {
        const charsAfterCaret = this.normalize(
          raw.slice(this.input.selectionStart ?? raw.length),
        ).length;
        this.renderer.setProperty(this.input, 'value', formatted);

        // Count from the right to preserve the caret when grouping or trimming leading zeros.
        let caret = formatted.length;
        let chars = 0;
        while (caret > 0 && chars < charsAfterCaret) {
          caret--;
          if (formatted[caret] !== ',') chars++;
        }
        const deletingForward = event instanceof InputEvent && event.inputType === 'deleteContentForward';
        if (!deletingForward && formatted[caret - 1] === ',') caret--;
        this.input.setSelectionRange(caret, caret);
      }
    }

    this.onChange(Number.isFinite(amount) ? amount : null);
  }

  private normalize(value: string): string {
    return value
      .replace(groupSeparators, '')
      .replace(/٫/g, '.')
      .replace(/[۰-۹]/g, (digit) => String(persianDigits.indexOf(digit)))
      .replace(/[٠-٩]/g, (digit) => String(arabicDigits.indexOf(digit)));
  }

  private format(value: string): string {
    return value
      .replace(/^(-?)0+(?=\d)/, '$1')
      .replace(/^-?\d+/, (integer) => integer.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
      .replace(/\d/g, (digit) => persianDigits[Number(digit)]);
  }
}
