import { Bill, BillItem, billTotals, lineAmount, gstSplit, billDue } from '../../../shared/models/accounts.model';

export type SaleType = 'Service' | 'Product';

/** Services carry a SAC code starting 99; everything else (HSN code) is a product. Same rule as isProductBill(). */
export const saleType = (i: Pick<BillItem, 'sac'>): SaleType => ((i.sac ?? '').startsWith('99') ? 'Service' : 'Product');

export interface SaleAmounts {
  salePrice: number;
  discount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  gst: number;
  qty: number;
  payable: number;
}

export interface SaleLine extends SaleAmounts {
  bill: Bill;
  type: SaleType;
  product: string;
  hsn: string;
  cgstPercent: number;
  sgstPercent: number;
}

export interface CustomerSale {
  name: string;
  phone: string;
  bills: number;
  service: number;
  product: number;
  total: number;
  received: number;
  balance: number;
}

/** Tax invoices of the period (proformas post nothing, cancelled bills are reversed), oldest first. */
export function saleBills(bills: Bill[], from: string, to: string, search = ''): Bill[] {
  const q = search.trim().toLowerCase();
  return bills
    .filter(b => b.kind === 'Service' && b.status !== 'Cancelled' && b.date >= from && b.date <= to)
    .filter(b => !q || `${b.customerName} ${b.customerPhone} ${b.customerGstin} ${b.billNo}`.toLowerCase().includes(q))
    .sort((a, b) => a.date.localeCompare(b.date) || a.billNo.localeCompare(b.billNo));
}

/** One row per bill item. GST is charged on top of the rate and split half CGST, half SGST, as the books post it. */
export function saleLines(bills: Bill[], type: SaleType | 'All' = 'All'): SaleLine[] {
  return bills.flatMap(bill => bill.items
    .filter(i => type === 'All' || saleType(i) === type)
    .map(i => {
      const a = lineAmount(i);
      return {
        bill, type: saleType(i), product: i.description, hsn: i.sac, qty: i.qty,
        salePrice: a.gross, discount: a.discount, taxable: a.taxable, gst: a.gst, ...gstSplit(a.gst, bill.taxType),
        cgstPercent: gstSplit(i.gstPercent, bill.taxType).cgst, sgstPercent: gstSplit(i.gstPercent, bill.taxType).sgst, payable: a.total,
      };
    }));
}

/** Grand totals. Round off counts only for bills whose every line is listed (a type filter can split a mixed bill). */
export function saleTotals(lines: SaleLine[]): SaleAmounts & { roundOff: number; grandTotal: number } {
  const t: SaleAmounts = { salePrice: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, qty: 0, payable: 0 };
  const listed = new Map<Bill, number>();
  for (const l of lines) {
    for (const k of Object.keys(t) as (keyof SaleAmounts)[]) t[k] += l[k];
    listed.set(l.bill, (listed.get(l.bill) ?? 0) + 1);
  }
  const roundOff = [...listed].reduce((s, [bill, n]) => s + (n === bill.items.length ? billTotals(bill.items).roundOff : 0), 0);
  return { ...t, roundOff, grandTotal: t.payable + roundOff };
}

/** What each customer bought: services and products apart, then collected and still due. */
export function customerSales(bills: Bill[]): CustomerSale[] {
  const map = new Map<string, CustomerSale>();
  for (const b of bills) {
    const key = b.partyLedgerId || `${b.customerName.toLowerCase()}|${b.customerPhone}`;
    const c = map.get(key) ?? { name: b.customerName, phone: b.customerPhone, bills: 0, service: 0, product: 0, total: 0, received: 0, balance: 0 };
    const grand = billTotals(b.items).grandTotal;
    c.bills++;
    for (const i of b.items) c[saleType(i) === 'Service' ? 'service' : 'product'] += lineAmount(i).total;
    c.total += grand;
    c.received += b.paidAmount;
    c.balance += billDue(b);
    map.set(key, c);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

/** Treatment invoices and consultation fees have no bill: shown in the register as one-line sales, posted already. */
export function serviceSaleBill(r: any): Bill {
  const tax = Number(r.cgst) + Number(r.sgst) + Number(r.igst);
  const taxable = Number(r.taxable);
  const total = Math.round(taxable + tax);
  const paid = Math.min(total, Number(r.paid) || 0);
  return {
    id: `v:${r.voucher_id}`, kind: 'Service', billNo: r.number, date: r.date, dueDate: null, customerName: r.customer ?? '', customerPhone: '', customerAddress: '', customerGstin: r.gstin ?? '',
    branch: '', notes: '', financePartner: r.finance_partner || undefined, emiMonths: r.emi_months || undefined, status: paid >= total - 1 ? 'Paid' : paid > 0 ? 'Partially Paid' : 'Unpaid', paidAmount: paid >= total - 1 ? total : paid, salesVoucherId: String(r.voucher_id), createdBy: '', createdAt: r.date, taxType: Number(r.igst) ? 'IGST' : 'CGST_SGST',
    items: [{ description: r.description, sac: r.sac, qty: 1, rate: taxable, discountPercent: 0, gstPercent: taxable ? Math.round((tax / taxable) * 100) : 0 }],
  } as Bill;
}
