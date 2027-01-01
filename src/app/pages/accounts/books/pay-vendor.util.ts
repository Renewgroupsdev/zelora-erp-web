import Swal from 'sweetalert2';
import { AccountsService } from '../../../shared/common-services/accounts.service';
import { isoDate } from '../../../shared/utils/format.util';

/** One posted goods receipt as the server lists it (GET /accounts/vendor-bills). */
export interface VendorBill {
  id: number;
  grn_no: string;
  invoice_no: string | null;
  date: string;
  due_date: string;
  vendor_id: number;
  vendor: string | null;
  vendor_code?: string | null;
  vendor_gstin: string | null;
  branch: string;
  net: number;
  debit_notes: number;
  paid: number;
  balance: number;
  status: 'Unpaid' | 'Partially Paid' | 'Paid' | 'Cancelled';
  overdue: boolean;
}

/** Asks for one payment to one vendor and posts it against the given bills (anything over their balance is an advance). True when saved. */
export async function payVendor(acc: AccountsService, vendorId: number, bills: VendorBill[]): Promise<boolean> {
  const today = isoDate();
  const due = bills.reduce((s, b) => s + b.balance, 0);
  const form = await Swal.fire({
    title: 'Pay Vendor',
    html: `<input id="v-amt" type="number" min="1" step="0.01" class="swal2-input" placeholder="Amount" value="${due ? due.toFixed(2) : ''}" style="width:100%;margin:6px 0">
      <select id="v-mode" class="swal2-select" style="width:100%;margin:6px 0"><option>Bank Transfer</option><option>UPI</option><option>Cheque</option><option>Cash</option><option>Card</option></select>
      <input id="v-ref" maxlength="60" class="swal2-input" placeholder="Reference" style="width:100%;margin:6px 0">
      <input id="v-date" type="date" class="swal2-input" value="${today}" max="${today}" style="width:100%;margin:6px 0">`,
    showCancelButton: true,
    confirmButtonText: 'Pay',
    preConfirm: () => {
      const v = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
      const amount = Number(v('v-amt'));
      if (!(amount > 0)) return Swal.showValidationMessage('Enter the amount.');
      return { amount, mode: v('v-mode'), reference: v('v-ref').trim() || null, date: v('v-date') };
    },
  });
  if (!form.isConfirmed) return false;
  // The amount settles the bills in the order listed; the rest stays as an advance.
  let left = form.value.amount;
  const allocations = bills.map(b => {
    const amount = Math.round(Math.min(left, b.balance) * 100) / 100;
    left -= amount;
    return { inward_id: b.id, amount };
  });
  const error = await acc.write('vendor-payments', { ...form.value, vendor_id: vendorId, allocations });
  if (error) { Swal.fire({ icon: 'error', title: 'Payment not saved', text: error }); return false; }
  return true;
}
