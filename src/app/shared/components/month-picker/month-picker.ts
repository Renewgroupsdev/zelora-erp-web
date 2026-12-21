import { Component, ElementRef, HostListener, Input, forwardRef, inject, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { monthLabel } from '../../utils/format.util';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Month picker (value 'YYYY-MM') that replaces <input type="month">, whose browser popup cannot be styled. Works with ngModel. */
@Component({
  selector: 'app-month-picker',
  standalone: true,
  templateUrl: './month-picker.html',
  styleUrl: './month-picker.scss',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MonthPicker), multi: true }],
})
export class MonthPicker implements ControlValueAccessor {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Latest month that can be chosen, 'YYYY-MM'. */
  @Input() max = '';
  /** Earliest month that can be chosen, 'YYYY-MM'. */
  @Input() min = '';
  @Input() ariaLabel = 'Month';

  readonly months = MONTHS;
  readonly open = signal(false);
  readonly value = signal('');
  readonly year = signal(new Date().getFullYear());
  readonly focused = signal(0);

  private onChange: (v: string) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  get label(): string { return this.value() ? monthLabel(this.value()) : 'Select month'; }
  get thisMonthKey(): string { const d = new Date(); return this.key(d.getFullYear(), d.getMonth()); }

  writeValue(v: string | null): void {
    this.value.set(v ?? '');
    if (v) this.year.set(Number(v.slice(0, 4)));
  }
  registerOnChange(fn: (v: string) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }

  key(year: number, month: number): string { return `${year}-${String(month + 1).padStart(2, '0')}`; }
  disabled(month: number): boolean {
    const k = this.key(this.year(), month);
    return (!!this.max && k > this.max) || (!!this.min && k < this.min);
  }
  selected(month: number): boolean { return this.key(this.year(), month) === this.value(); }
  current(month: number): boolean { return this.key(this.year(), month) === this.thisMonthKey; }
  get canNext(): boolean { return !this.max || this.year() < Number(this.max.slice(0, 4)); }
  get canPrev(): boolean { return !this.min || this.year() > Number(this.min.slice(0, 4)); }

  toggle(): void {
    if (this.open()) return this.close();
    this.year.set(this.value() ? Number(this.value().slice(0, 4)) : new Date().getFullYear());
    this.focused.set(this.value() ? Number(this.value().slice(5)) - 1 : new Date().getMonth());
    this.open.set(true);
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.mp-month[tabindex="0"]')?.focus());
  }

  close(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.onTouched();
    this.host.nativeElement.querySelector<HTMLElement>('.mp-trigger')?.focus();
  }

  shiftYear(delta: number): void { this.year.update(y => y + delta); }

  pick(month: number): void {
    if (this.disabled(month)) return;
    this.set(this.key(this.year(), month));
  }

  thisMonth(): void {
    const k = this.thisMonthKey;
    if (this.max && k > this.max) return;
    this.set(k);
  }

  clear(): void {
    this.value.set('');
    this.onChange('');
    this.close();
  }

  private set(v: string): void {
    this.value.set(v);
    this.onChange(v);
    this.close();
  }

  /** Arrow keys move through the grid, Enter / Space pick, Esc closes. */
  onGridKey(e: KeyboardEvent): void {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = Math.min(11, Math.max(0, this.focused() + step));
    this.focused.set(next);
    setTimeout(() => this.host.nativeElement.querySelectorAll<HTMLElement>('.mp-month')[next]?.focus());
  }

  @HostListener('document:click', ['$event'])
  outside(e: Event): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close();
  }

  @HostListener('keydown.escape')
  escape(): void { this.close(); }
}
