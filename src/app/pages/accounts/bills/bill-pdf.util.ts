import { ApiDataService } from '../../../core/http/api.service';
import { ToastService } from '../../../shared/common-services/toast.service';

/** Opens a file from the server (tax invoice, receipt bill, uploaded bill) in a new tab. Call it straight from a click, or the browser blocks the tab. */
export function openPdf(api: ApiDataService, toast: ToastService, path: string): void {
  const tab = window.open('', '_blank');
  api.GET_BLOB(path).subscribe({
    next: (blob: Blob) => {
      const url = URL.createObjectURL(new Blob([blob], { type: blob.type || 'application/pdf' }));
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    error: () => {
      tab?.close();
      toast.error('Could not open the file.');
    },
  });
}

export const billPdfPath = (billId: string): string => `accounts/bills/${billId}/pdf`;
/** The same bill headed "Tax Invoice". */
export const taxInvoicePdfPath = (billId: string): string => `${billPdfPath(billId)}?doc=invoice`;
export const expensePdfPath = (voucherId: string): string => `accounts/vouchers/${voucherId}/expense`;
export const receiptPdfPath = (voucherId: string): string => `accounts/vouchers/${voucherId}/receipt`;
