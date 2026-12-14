import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, Inject, inject, signal, viewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { InventoryService, ProductRecord } from '../../../../shared/common-services/inventory.service';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import * as QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';
import { PageLoader } from '../../../../shared/components/page-loader/page-loader';

export interface ProductViewData {
  product: ProductRecord;
}

@Component({
  selector: 'app-product-view',
  standalone: true,
  imports: [PageLoader, CommonModule, MatDialogModule, CanActionDirective],
  templateUrl: './product-view.html',
  styleUrl: './product-view.scss',
})
export class ProductView implements AfterViewInit {
  readonly product: ProductRecord;
  readonly zoom = signal(false);
  /** Label codes - both encode the product code, which the scan bars on the purchase forms read. */
  readonly qrUrl = signal('');
  private readonly barcodeSvg = viewChild<ElementRef<SVGElement>>('barcodeSvg');
  readonly imgFailed = signal(false);
  private readonly inventory = inject(InventoryService);
  /** Price history rows (null while loading). */
  readonly history = signal<any[] | null>(null);
  readonly sourceLabel = (s: string) => ({ created: 'Opening price', edited: 'Edited', vendor_revision: 'Vendor quote' } as Record<string, string>)[s] ?? s;

  constructor(
    private readonly ref: MatDialogRef<ProductView, 'edit' | undefined>,
    @Inject(MAT_DIALOG_DATA) data: ProductViewData,
  ) {
    this.product = data.product;
    this.inventory.productPriceHistory(data.product.id).subscribe({ next: (res: any) => this.history.set(res?.data ?? []), error: () => this.history.set([]) });
  }

  async ngAfterViewInit(): Promise<void> {
    const code = this.product.code;
    try {
      const svg = this.barcodeSvg()?.nativeElement;
      if (svg) JsBarcode(svg, code, { format: 'CODE128', height: 60, width: 2, displayValue: true, fontSize: 14, margin: 6 });
      this.qrUrl.set(await QRCode.toDataURL(code, { width: 240, margin: 1 }));
    } catch { /* a code Code128 cannot encode leaves the label blank */ }
  }

  /** Opens a print window with the barcode + QR label (name, code, price). */
  printLabel(): void {
    const svg = this.barcodeSvg()?.nativeElement.outerHTML ?? '';
    const esc = (v: string) => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
    const w = window.open('', '_blank', 'width=420,height=520');
    if (!w) return;
    w.document.write(`<!doctype html><title>${esc(this.product.code)}</title>
      <style>body{font-family:Arial,sans-serif;text-align:center;margin:16px}.l{border:1px dashed #999;padding:12px;display:inline-block}
      h3{margin:0 0 4px;font-size:15px}p{margin:2px 0;font-size:12px}img{width:130px;height:130px}svg{max-width:240px}</style>
      <div class="l"><h3>${esc(this.product.name)}</h3><p>MRP ${esc(this.inr(this.product.total_amount))}</p>${svg}<br><img src="${this.qrUrl()}" alt="QR"></div>
      <script>window.onload=()=>{window.print();}<\/script>`);
    w.document.close();
  }

  get initials(): string {
    const words = this.product.name.trim().split(/\s+/);
    return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || 'P';
  }

  num(v: number | string | null | undefined): number {
    return Number(v ?? 0);
  }

  inr(v: number | string | null | undefined): string {
    return `₹${this.num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  /** Purchase price + margin, before discount and GST. */
  get marginAmount(): number {
    return this.num(this.product.purchase_price) * this.num(this.product.margin_percent) / 100;
  }

  get isActive(): boolean {
    return this.product.status === 'Active';
  }

  edit(): void {
    this.ref.close('edit');
  }

  close(): void {
    this.ref.close();
  }
}
