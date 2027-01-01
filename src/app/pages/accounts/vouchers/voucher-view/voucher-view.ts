import { CommonModule } from '@angular/common';
import Swal from 'sweetalert2';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { ApiDataService } from '../../../../core/http/api.service';
import { ToastService } from '../../../../shared/common-services/toast.service';
import { expensePdfPath, openPdf, receiptPdfPath } from '../../bills/bill-pdf.util';
import { BillUploads } from '../bill-uploads/bill-uploads';
import { AccountsService, BillUpload } from '../../../../shared/common-services/accounts.service';
import { RecordHistory } from '../../../../shared/components/record-history/record-history';
import { COMPANY_GSTIN, CASH_GROUPS, EXPENSE_BILL_TYPES, travelText, VOUCHER_BILL_TYPES, Voucher, voucherAmount } from '../../../../shared/models/accounts.model';
import { printDocument } from '../../../../shared/utils/export.util';
import { amountInWords, displayDate } from '../../../../shared/utils/format.util';

/** Printable voucher - Credit / Debit notes print as notes addressed to the party. */
@Component({
  selector: 'app-voucher-view',
  standalone: true,
  imports: [CommonModule, MatDialogModule, CanActionDirective, RecordHistory, BillUploads],
  templateUrl: './voucher-view.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../../../../shared/styles/erp-document.scss'],
})
export class VoucherView {
  private readonly dialogRef = inject(MatDialogRef<VoucherView>);
  private readonly data = inject<{ voucherId: string }>(MAT_DIALOG_DATA);
  readonly acc = inject(AccountsService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private readonly sheet = viewChild.required<ElementRef<HTMLElement>>('sheet');

  /** A cancelled voucher leaves the list while the dialog is still closing: keep showing the last copy. */
  private last!: Voucher;
  readonly voucher = computed(() => (this.last = this.acc.vouchers().find(v => v.id === this.data.voucherId) ?? this.last));
  readonly amount = computed(() => voucherAmount(this.voucher()));
  readonly isNote = computed(() => this.voucher().type === 'Credit Note' || this.voucher().type === 'Debit Note');
  /** The party a note is addressed to: the debtor / creditor line, else the first non-cash ledger. */
  readonly party = computed(() => {
    const ledgers = this.voucher().entries.map(e => this.acc.ledger(e.ledgerId)).filter(l => !!l);
    return ledgers.find(l => l!.group === 'Sundry Debtors' || l!.group === 'Sundry Creditors') ?? ledgers.find(l => !CASH_GROUPS.includes(l!.group));
  });
  readonly isExpense = computed(() => !!this.voucher().expenseLines?.length);
  readonly billTypes = computed(() => (this.isExpense() ? EXPENSE_BILL_TYPES : VOUCHER_BILL_TYPES));
  /** Bills chosen here, not uploaded yet. */
  readonly newBills = signal<BillUpload[]>([]);
  readonly uploading = signal(false);
  readonly title = computed(() => this.isExpense() ? (this.voucher().mode === 'Cash' ? 'PETTY CASH VOUCHER' : 'EXPENSE VOUCHER') : (this.isNote() ? this.voucher().type.toUpperCase() : `${this.voucher().type.toUpperCase()} VOUCHER`));

  /** A bill receipt shows only the receipt itself: the server PDF, the very document that is downloaded. */
  readonly isBillReceipt = computed(() => this.voucher()?.type === 'Receipt' && !!this.voucher().billId);
  private readonly sanitizer = inject(DomSanitizer);
  readonly receiptUrl = signal<SafeResourceUrl | null>(null);
  readonly receiptLoading = signal(false);
  private blobUrl: string | null = null;
  private readonly wantsReceipt = computed(() => (this.isBillReceipt() ? this.voucher().id : null));
  private readonly preview = effect(() => {
    const id = this.wantsReceipt();
    if (!id) return;
    untracked(() => {
      this.receiptLoading.set(true);
      this.api.GET_BLOB(receiptPdfPath(id)).subscribe({
        next: (blob: Blob) => {
          this.blobUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
          this.receiptUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.blobUrl));
          this.receiptLoading.set(false);
        },
        // No permission to download, or a server error: the on-screen voucher stays visible instead.
        error: () => this.receiptLoading.set(false),
      });
    });
  });
  private readonly cleanup = inject(DestroyRef).onDestroy(() => { if (this.blobUrl) URL.revokeObjectURL(this.blobUrl); });

  readonly companyGstin = COMPANY_GSTIN;
  readonly displayDate = displayDate;
  readonly travelText = travelText;
  readonly amountInWords = amountInWords;

  openBill(id: string): void {
    openPdf(this.api, this.toast, `accounts/vouchers/${this.voucher().id}/attachments/${id}`);
  }

  async uploadBills(): Promise<void> {
    if (this.uploading() || !this.newBills().length) return;
    this.uploading.set(true);
    const result = await this.acc.addVoucherBills(this.voucher().id, this.newBills());
    this.uploading.set(false);
    if (typeof result === 'string') this.toast.error(result);
    else this.newBills.set([]);
  }

  /** The receipt of a payment made to a named person. */
  openReceipt(): void {
    openPdf(this.api, this.toast, receiptPdfPath(this.voucher().id));
  }

  downloadPdf(): void {
    if (this.isBillReceipt()) return this.openReceipt();
    if (this.isExpense()) return openPdf(this.api, this.toast, expensePdfPath(this.voucher().id));
    printDocument(`${this.voucher().type} ${this.voucher().voucherNo}`, this.sheet().nativeElement.innerHTML);
  }

  async cancelVoucher(): Promise<void> {
    const v = this.voucher();
    const answer = await Swal.fire({
      icon: 'warning', title: `Cancel ${v.voucherNo}?`, text: 'On a closed day, a reverse entry is posted on the next open day.',
      input: 'text', inputLabel: 'Reason', inputValidator: value => (value.trim().length < 2 ? 'Enter the reason.' : null),
      showCancelButton: true, confirmButtonText: 'Cancel voucher', cancelButtonText: 'Keep', confirmButtonColor: '#dc4c4c',
    });
    if (!answer.isConfirmed) return;
    const error = await this.acc.cancelVoucher(v.id, String(answer.value).trim());
    if (error) void Swal.fire({ icon: 'error', title: 'Voucher not cancelled', text: error });
    else this.close();
  }

  close(): void {
    this.dialogRef.close();
  }
}
