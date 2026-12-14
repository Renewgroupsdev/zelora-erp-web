import { Component, input } from '@angular/core';
import { ScanBar } from './scan-bar';
import { ScanHandler } from './scan-match';

/**
 * The scan panel of the purchase / stock forms: live "Ready to scan" status, a counter, the scan box (gun / camera / typed)
 * and an empty prompt until something is scanned.
 *   <app-scan-stage [handler]="onScan" [count]="n" unit="product" cameraTitle="..." placeholder="..." />
 */
@Component({
  selector: 'app-scan-stage',
  standalone: true,
  imports: [ScanBar],
  template: `
    <section class="scan-stage" [class.has-error]="error()">
      <header>
        <span class="scan-live" [class.off]="disabled()"><i></i> {{ disabled() ? disabledText() : 'Ready to scan' }}</span>
        <span class="scan-count">{{ count() }} {{ count() === 1 ? unit() : unit() + 's' }} {{ countLabel() }}</span>
      </header>
      <app-scan-bar [handler]="handler()" [autofocus]="autofocus()" [disabled]="disabled()" [cameraTitle]="cameraTitle()" [placeholder]="placeholder()" />
      @if (!count() && showEmpty()) {
        <div class="scan-empty">
          <i class="bi bi-upc-scan"></i>
          <strong>Nothing scanned yet</strong>
          <span>{{ emptyText() }}</span>
          @if (error()) { <em>{{ error() }}</em> }
        </div>
      }
    </section>`,
  styleUrl: './scan-stage.scss',
})
export class ScanStage {
  readonly handler = input.required<ScanHandler>();
  readonly count = input(0);
  readonly unit = input('product');
  readonly countLabel = input('scanned');
  readonly disabled = input(false);
  readonly disabledText = input('Not ready to scan');
  readonly autofocus = input(true);
  readonly cameraTitle = input('Scan Barcode / QR Code');
  readonly placeholder = input('Scan barcode / QR code, or type the product code and press Enter');
  readonly showEmpty = input(true);
  readonly emptyText = input('Point the scanner gun at a product label, or use the camera. Scan the same product again to add 1 more.');
  readonly error = input<string | null>(null);
}
