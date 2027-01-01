import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AuthService } from '../../../../core/auth/auth.service';
import { ApiDataService } from '../../../../core/http/api.service';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { ToastService } from '../../../../shared/common-services/toast.service';
import { Bill, Voucher, billDue, billTotals } from '../../../../shared/models/accounts.model';
import { displayDate, inr } from '../../../../shared/utils/format.util';
import { openPdf, receiptPdfPath, taxInvoicePdfPath } from '../bill-pdf.util';

/** The payments received on one bill, oldest first, each with its receipt PDF, and the bill's tax invoice. */
@Component({
  selector: 'app-bill-receipts',
  standalone: true,
  templateUrl: './bill-receipts.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './bill-receipts.scss'],
})
export class BillReceipts {
  private readonly dialogRef = inject(MatDialogRef<BillReceipts>);
  private readonly data = inject<{ bill: Bill; receipts: Voucher[] }>(MAT_DIALOG_DATA);
  private readonly auth = inject(AuthService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  readonly acc = inject(AccountsService);
  readonly inr = inr;
  readonly displayDate = displayDate;

  readonly bill = this.data.bill;
  readonly receipts = this.data.receipts;
  readonly total = billTotals(this.bill.items).grandTotal;
  readonly due = Math.max(0, billDue(this.bill));
  /** A proforma's invoice is the bill it became once fully paid. */
  readonly invoiceId = this.bill.kind === 'Service' ? this.bill.id : this.bill.convertedToId;

  canInvoice(): boolean {
    return !!this.invoiceId && this.auth.hasActionAccess('download-bill-pdf');
  }

  modeIcon(mode?: string): string {
    return mode === 'Cash' ? 'bi-cash-stack' : mode === 'UPI' ? 'bi-phone' : mode === 'Card' ? 'bi-credit-card' : 'bi-bank';
  }

  openReceipt(id: string): void {
    openPdf(this.api, this.toast, receiptPdfPath(id));
  }

  openInvoice(): void {
    openPdf(this.api, this.toast, taxInvoicePdfPath(this.invoiceId!));
  }

  close(): void {
    this.dialogRef.close();
  }
}
