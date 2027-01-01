import { CommonModule } from '@angular/common';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';
import { AuthService } from '../../../../core/auth/auth.service';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { PageLoader } from '../../../../shared/components/page-loader/page-loader';
import { ApiDataService } from '../../../../core/http/api.service';
import { ToastService } from '../../../../shared/common-services/toast.service';
import { COMPANY_GSTIN, isOpenProforma, PAYMENT_MODES, Voucher, billLabel, isProductBill, billTotals, lineAmount, billDue } from '../../../../shared/models/accounts.model';
import { billPdfPath, openPdf, receiptPdfPath } from '../bill-pdf.util';
import { printDocument } from '../../../../shared/utils/export.util';
import { amountInWords, displayDate, isoDate } from '../../../../shared/utils/format.util';

@Component({
  selector: 'app-bill-view',
  standalone: true,
  imports: [CommonModule, MatDialogModule, CanActionDirective, PageLoader],
  templateUrl: './bill-view.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../../../../shared/styles/erp-document.scss'],
})
export class BillView {
  private readonly dialogRef = inject(MatDialogRef<BillView>);
  private readonly data = inject<{ billId: string; collect?: boolean }>(MAT_DIALOG_DATA);
  private readonly auth = inject(AuthService);
  readonly acc = inject(AccountsService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private readonly sheet = viewChild.required<ElementRef<HTMLElement>>('sheet');

  readonly billId = signal(this.data.billId);
  readonly bill = computed(() => this.acc.bills().find(b => b.id === this.billId())!);
  readonly totals = computed(() => billTotals(this.bill().items));
  readonly balance = computed(() => billDue(this.bill()));
  readonly receipts = computed(() => this.acc.vouchers().filter(v => v.type === 'Receipt' && !!v.billId && (v.billId === this.billId() || v.billId === this.bill().convertedFromId)));
  readonly creditNote = computed(() => this.acc.vouchers().find(v => v.billId === this.billId() && v.type === 'Credit Note'));
  readonly linked = computed(() => {
    const b = this.bill();
    const id = b.convertedToId ?? b.convertedFromId;
    return id ? this.acc.bills().find(x => x.id === id) : undefined;
  });

  /** The receipts this role may open, each a tab next to the invoice. */
  readonly receiptTabs = computed(() => (this.auth.hasActionAccess('download-voucher-pdf') ? this.receipts() : []));
  /** The receipt on show; null = the bill itself. */
  readonly receipt = signal<Voucher | null>(null);

  readonly billLabel = billLabel;
  // Receipts and product bills preview the server PDF (the very document that is downloaded); a bill reloads when it is paid / changed.
  private readonly sanitizer = inject(DomSanitizer);
  readonly pdfUrl = signal<SafeResourceUrl | null>(null);
  readonly pdfLoading = signal(false);
  private pdfBlobUrl: string | null = null;
  private pdfRequest?: Subscription;
  private readonly previewPdf = effect(() => {
    const b = this.bill();
    const receipt = this.receipt();
    if (!b) return;
    void [b.status, b.paidAmount];
    untracked(() => this.loadPdfPreview(receipt ? receiptPdfPath(receipt.id) : isProductBill(b) ? billPdfPath(b.id) : null));
  });
  private readonly cleanup = inject(DestroyRef).onDestroy(() => { this.pdfRequest?.unsubscribe(); if (this.pdfBlobUrl) URL.revokeObjectURL(this.pdfBlobUrl); });

  /** null: nothing to load, the on-screen sheet is the preview. */
  private loadPdfPreview(path: string | null): void {
    // A slower earlier document must not replace the one picked after it.
    this.pdfRequest?.unsubscribe();
    this.pdfUrl.set(null);
    this.pdfLoading.set(!!path);
    if (!path) return;
    this.pdfRequest = this.api.GET_BLOB(path).subscribe({
      next: (blob: Blob) => {
        if (this.pdfBlobUrl) URL.revokeObjectURL(this.pdfBlobUrl);
        this.pdfBlobUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        this.pdfUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.pdfBlobUrl));
        this.pdfLoading.set(false);
      },
      // Preview unavailable (no download-bill-pdf permission, server error): the on-screen sheet below stays visible.
      error: () => { this.pdfUrl.set(null); this.pdfLoading.set(false); },
    });
  }

  constructor() {
    // "Collect Payment" picked on the Bills list: ask straight away.
    if (this.data.collect) setTimeout(() => void this.collect());
  }

  readonly companyGstin = COMPANY_GSTIN;
  readonly isOpenProforma = isOpenProforma;
  readonly line = lineAmount;
  readonly displayDate = displayDate;
  readonly amountInWords = amountInWords;

  /** SAC-wise tax summary, as printed on GST invoices. */
  readonly taxSummary = computed(() => {
    const map = new Map<string, { sac: string; rate: number; taxable: number; gst: number }>();
    for (const i of this.bill().items) {
      const key = `${i.sac}|${i.gstPercent}`;
      const l = lineAmount(i);
      const row = map.get(key) ?? { sac: i.sac, rate: i.gstPercent, taxable: 0, gst: 0 };
      row.taxable += l.taxable;
      row.gst += l.gst;
      map.set(key, row);
    }
    return [...map.values()];
  });

  /** Tax invoices (service and product bills): the server builds the PDF. A proforma prints the sheet on screen. */
  downloadPdf(): void {
    if (this.bill().kind === 'Service') return openPdf(this.api, this.toast, billPdfPath(this.billId()));

    printDocument(`Proforma ${this.bill().billNo}`, this.sheet().nativeElement.innerHTML);
  }

  /** Previews a receipt in this window; null goes back to the bill. A receipt whose preview failed is loaded again. */
  showReceipt(voucher: Voucher | null): void {
    if (voucher && voucher.id === this.receipt()?.id && !this.pdfUrl() && !this.pdfLoading()) return this.loadPdfPreview(receiptPdfPath(voucher.id));
    this.receipt.set(voucher);
  }

  /** The receipt bill of one payment, in a new tab. */
  openReceipt(voucher: Voucher): void {
    openPdf(this.api, this.toast, receiptPdfPath(voucher.id));
  }

  /** Choose what came back; the server posts the credit note, restocks and refunds. */
  async salesReturn(): Promise<void> {
    const res = await this.acc.read(`bills/${this.billId()}/returns`);
    if (typeof res === 'string') { Swal.fire({ icon: 'error', title: 'Cannot return', text: res }); return; }
    const items: { bill_item_id: number; description: string; sold: number; returned: number }[] = res.data.items.filter((i: any) => i.sold > i.returned);
    if (!items.length) { Swal.fire({ icon: 'info', title: 'Everything on this bill is already returned.' }); return; }
    const escape = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
    const rows = items.map(i => `<div style="display:flex;gap:8px;align-items:center;margin:6px 0;text-align:left">
      <span style="flex:1">${escape(i.description)} (max ${i.sold - i.returned})</span>
      <input id="r-q-${i.bill_item_id}" type="number" min="0" max="${i.sold - i.returned}" value="0" style="width:70px">
      <label><input id="r-s-${i.bill_item_id}" type="checkbox"> resellable</label></div>`).join('');
    const today = isoDate();
    const form = await Swal.fire({
      title: 'Sales Return',
      html: `${rows}<input id="r-why" maxlength="255" class="swal2-input" placeholder="Reason" style="width:100%;margin:6px 0">
        <select id="r-mode" class="swal2-select" style="width:100%;margin:6px 0"><option value="">Keep as customer credit</option><option value="Cash">Refund in cash</option><option value="UPI">Refund by UPI</option><option value="Bank Transfer">Refund by bank</option></select>`,
      showCancelButton: true,
      confirmButtonText: 'Save return',
      preConfirm: () => {
        const el = (id: string) => document.getElementById(id) as HTMLInputElement;
        const lines = items.map(i => ({ bill_item_id: i.bill_item_id, qty: Number(el(`r-q-${i.bill_item_id}`).value) || 0, resellable: el(`r-s-${i.bill_item_id}`).checked })).filter(l => l.qty > 0);
        if (!lines.length) return Swal.showValidationMessage('Enter the quantity coming back.');
        return { date: today, lines, reason: el('r-why').value.trim() || null, refund_mode: el('r-mode').value || null };
      },
    });
    if (!form.isConfirmed) return;
    const error = await this.acc.write(`bills/${this.billId()}/returns`, form.value);
    if (error) Swal.fire({ icon: 'error', title: 'Return not saved', text: error });
  }

  async markSent(): Promise<void> {
    await this.acc.markProformaSent(this.billId());
  }

  async collect(): Promise<void> {
    const due = this.balance();
    const result = await Swal.fire({
      title: `Collect payment · ${this.bill().billNo}`,
      html: `
        <p style="margin:0 0 8px">Balance due <strong>₹${due.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></p>
        ${this.bill().kind === 'Proforma' ? '<p style="margin:0 0 8px;font-size:12px">Full balance: the tax invoice is generated. Less: only a receipt bill.</p>' : ''}
        <input id="c-amt" type="number" min="1" max="${due}" class="swal2-input" value="${due}" style="width:100%;margin:6px 0">
        <select id="c-mode" class="swal2-select" style="width:100%;margin:6px 0">${PAYMENT_MODES.map(m => `<option>${m}</option>`).join('')}</select>
        <input id="c-ref" type="text" maxlength="60" class="swal2-input" placeholder="UPI / bank reference" style="width:100%;margin:6px 0">
        <input id="c-date" type="date" class="swal2-input" value="${isoDate()}" max="${isoDate()}" style="width:100%;margin:6px 0">`,
      showCancelButton: true,
      confirmButtonText: 'Post receipt',
      confirmButtonColor: '#0f9d58',
      preConfirm: async () => {
        const v = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
        const r = await this.acc.collectPayment(this.billId(), Number(v('c-amt')), v('c-mode') as (typeof PAYMENT_MODES)[number], v('c-date'), v('c-ref').trim());
        if (typeof r === 'string') { Swal.showValidationMessage(r); return false; }
        return r;
      },
    });
    if (!result.isConfirmed) return;
    const receipt: Voucher = result.value;
    // The payment that completes a proforma generated its service bill: show that one.
    const serviceBill = this.bill().kind === 'Proforma' ? this.linked() : undefined;
    if (serviceBill) this.billId.set(serviceBill.id);
    const receiptPdf = this.auth.hasActionAccess('download-voucher-pdf');
    const invoicePdf = !!serviceBill && this.auth.hasActionAccess('download-bill-pdf');
    const next = await Swal.fire({
      icon: 'success',
      title: serviceBill ? `${billLabel(serviceBill)} ${serviceBill.billNo} generated` : `Receipt ${receipt.voucherNo} posted`,
      text: serviceBill ? `Paid in full. Last receipt: ${receipt.voucherNo}.` : `Balance ₹${this.balance().toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
      showConfirmButton: invoicePdf, confirmButtonText: 'Receipt',
      showDenyButton: receiptPdf, denyButtonText: 'Receipt bill', denyButtonColor: '#0f9d58',
      showCancelButton: true, cancelButtonText: 'Close',
    });
    if (next.isConfirmed && serviceBill) openPdf(this.api, this.toast, billPdfPath(serviceBill.id));
    if (next.isDenied) this.openReceipt(receipt);
  }

  async cancel(): Promise<void> {
    const isProforma = this.bill().kind === 'Proforma';
    const { value: reason, isConfirmed } = await Swal.fire({
      icon: 'warning',
      title: `Cancel ${this.bill().billNo}?`,
      text: isProforma ? 'The quotation will be marked cancelled.' : 'A Credit Note reversing the sales entry will be posted today.',
      input: 'text',
      inputPlaceholder: 'Reason',
      inputValidator: v => (v?.trim() ? null : 'Give a reason'),
      showCancelButton: true,
      confirmButtonText: 'Cancel bill',
      confirmButtonColor: '#dc4c4c',
    });
    if (!isConfirmed) return;
    const result = await this.acc.cancelBill(this.billId(), reason.trim());
    if (typeof result === 'string') Swal.fire({ icon: 'error', title: 'Cannot cancel', text: result, confirmButtonColor: '#6C63FF' });
  }

  close(): void {
    this.dialogRef.close();
  }
}
