import { Component, input, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BillUpload } from '../../../../shared/common-services/accounts.service';
import { VOUCHER_BILL_TYPES, VoucherBillType } from '../../../../shared/models/accounts.model';

/** Same limits as the server (config/uploads.php voucher_bill, ExpenseVoucherService::MAX_BILLS). */
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_BILLS = 10;
const ACCEPTED = ['application/pdf', 'image/jpeg', 'image/png'];

/** Chooses the bills to upload with a voucher: pick the bill type, then add the files. */
@Component({
  selector: 'app-bill-uploads',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './bill-uploads.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './bill-uploads.scss'],
})
export class BillUploads {
  readonly bills = model<BillUpload[]>([]);
  /** The document types offered. */
  readonly types = input<readonly VoucherBillType[]>(VOUCHER_BILL_TYPES);
  /** Ask for the supplier's bill no next to each file (optional). */
  readonly withReference = input(false);
  readonly required = input(false);
  readonly title = input('Upload bills');
  readonly error = signal('');
  type: VoucherBillType = 'Bill / Invoice';

  add(picker: HTMLInputElement): void {
    this.error.set('');
    const next = [...this.bills()];
    for (const file of Array.from(picker.files ?? [])) {
      if (!ACCEPTED.includes(file.type)) this.error.set(`${file.name}: only PDF, JPG or PNG.`);
      else if (file.size > MAX_BYTES) this.error.set(`${file.name}: larger than 5 MB.`);
      else if (next.length >= MAX_BILLS) this.error.set(`At most ${MAX_BILLS} bills on one voucher.`);
      else next.push({ type: this.type, file });
    }
    this.bills.set(next);
    picker.value = ''; // the same file can be chosen again
  }

  setType(i: number, type: VoucherBillType): void {
    this.bills.update(list => list.map((b, x) => (x === i ? { ...b, type } : b)));
  }

  setReference(i: number, referenceNo: string): void {
    this.bills.update(list => list.map((b, x) => (x === i ? { ...b, referenceNo } : b)));
  }

  remove(i: number): void {
    this.bills.update(list => list.filter((_, x) => x !== i));
  }

  size(file: File): string {
    return file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`;
  }
}
