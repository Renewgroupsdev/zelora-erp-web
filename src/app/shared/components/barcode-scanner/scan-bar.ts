import { AfterViewInit, Component, ElementRef, HostListener, inject, input, signal, viewChild } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ScanCameraData, ScanCameraDialog } from './scan-camera-dialog';
import { ScanHandler, ScanOutcome, scanFeedback } from './scan-match';

/** A hardware scanner types a whole code in a few ms per key; a person never does. */
const SCANNER_KEY_GAP_MS = 50;
const MIN_SCAN_LENGTH = 3;

/**
 * Scan bar for the purchase forms: barcode / QR code by
 *  - a USB / Bluetooth barcode scanner (it types the code + Enter, like the reference "Barcode" box),
 *    also caught when the cursor is not in the box (fast keystrokes ending in Enter / Tab),
 *  - the device camera (button on the right), or
 *  - typing the product code / batch no and pressing Enter.
 *
 *   <app-scan-bar [handler]="onScan" placeholder="Scan product barcode / QR code" />
 *
 * `handler` gets the scanned text and returns { ok, message }; the message shows under the box.
 */
@Component({
  selector: 'app-scan-bar',
  standalone: true,
  templateUrl: './scan-bar.html',
  styleUrl: './scan-bar.scss',
})
export class ScanBar implements AfterViewInit {
  private readonly dialog = inject(MatDialog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');

  readonly handler = input.required<ScanHandler>();
  readonly placeholder = input('Scan barcode / QR code, or type product code / batch no and press Enter');
  readonly cameraTitle = input('Scan Barcode / QR Code');
  readonly disabled = input(false);
  /** Put the cursor in the box when the form opens (ready for the scanner gun). */
  readonly autofocus = input(false);
  /** Also accept scanner input while the cursor is outside any text box. */
  readonly listenGlobal = input(true);
  readonly inputId = input<string | null>(null);

  readonly result = signal<(ScanOutcome & { value: string }) | null>(null);
  readonly busy = signal(false);

  private keys = '';
  private lastKeyAt = 0;

  ngAfterViewInit(): void {
    if (this.autofocus()) setTimeout(() => this.box().nativeElement.focus(), 150);
  }

  /** Enter in the box (scanner gun or typed). Never submits the surrounding form. */
  onEnter(event: Event): void {
    event.preventDefault();
    const el = this.box().nativeElement;
    const value = el.value;
    el.value = '';
    void this.run(value);
  }

  /** Scanner input while the cursor is not in a text box: collect the fast keystrokes, run them on Enter / Tab. */
  @HostListener('document:keydown', ['$event'])
  onDocumentKey(event: KeyboardEvent): void {
    if (!this.listenGlobal() || this.disabled() || event.ctrlKey || event.altKey || event.metaKey) return;
    if (isEditable(event.target) || !this.isTopmost()) {
      this.keys = '';
      return;
    }
    const now = performance.now();
    const fast = now - this.lastKeyAt <= SCANNER_KEY_GAP_MS;
    if (event.key.length === 1) {
      this.keys = fast ? this.keys + event.key : event.key;
      this.lastKeyAt = now;
      return;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && fast && this.keys.length >= MIN_SCAN_LENGTH) {
      event.preventDefault();
      const value = this.keys;
      this.keys = '';
      void this.run(value);
      return;
    }
    if (event.key !== 'Shift') this.keys = '';
  }

  openCamera(): void {
    if (this.disabled()) return;
    const data: ScanCameraData = { title: this.cameraTitle(), handler: value => this.run(value, false) };
    this.dialog.open(ScanCameraDialog, { data, width: '520px', maxWidth: '96vw', autoFocus: false })
      .afterClosed().subscribe(() => this.box().nativeElement.focus());
  }

  /** Hands one scan to the form; the camera window beeps itself, so `beep` is false from there. */
  async run(raw: string, beep = true): Promise<ScanOutcome> {
    const value = String(raw ?? '').trim();
    if (!value || this.disabled()) return { ok: false, message: 'Nothing scanned.' };
    this.busy.set(true);
    let outcome: ScanOutcome;
    try {
      outcome = await this.handler()(value);
    } catch {
      outcome = { ok: false, message: 'Could not use this code. Try again.' };
    }
    this.busy.set(false);
    this.result.set({ ...outcome, value });
    if (beep) scanFeedback(outcome.ok);
    return outcome;
  }

  /** Only the scan bar of the dialog on top reacts (e.g. not the one under an open alert). */
  private isTopmost(): boolean {
    if (document.querySelector('.swal2-container')) return false;
    const panes = document.querySelectorAll('.cdk-overlay-pane');
    const top = panes[panes.length - 1];
    if (!top) return true;
    // The camera window is opened by this bar: keep accepting the scanner gun while it is open.
    return top.contains(this.host.nativeElement) || !!top.querySelector('app-scan-camera-dialog');
  }
}

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select' || el.isContentEditable) return true;
  if (tag !== 'input') return false;
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
}
