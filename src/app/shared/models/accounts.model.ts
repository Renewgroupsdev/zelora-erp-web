/**
 * Accounts - Tally-style double entry (persisted by the API, see AccountsService; every id is a database id):
 *  - Ledgers sit under groups (Cash-in-Hand, Bank Accounts, Sundry Debtors, Sales Accounts...).
 *  - Every voucher (Sales, Purchase, Receipt, Payment, Contra, Journal, Credit Note, Debit Note) posts
 *    equal debits and credits to ledgers.
 *  - Service bills post a Sales voucher; collections post Receipt vouchers; proforma bills post nothing.
 *  - Day Book: opening cash + bank, total collection, payments, closing. Closing = next day's opening.
 */

export type LedgerGroup =
  | 'Cash-in-Hand'
  | 'Bank Accounts'
  | 'Sundry Debtors'
  | 'Sundry Creditors'
  | 'Sales Accounts'
  | 'Purchase Accounts'
  | 'Direct Expenses'
  | 'Indirect Expenses'
  | 'Indirect Incomes'
  | 'Duties & Taxes'
  | 'Capital Account' | 'Stock-in-Hand' | 'Fixed Assets' | 'Loans and Advances' | 'Loans' | 'Current Liabilities';

export const LEDGER_GROUPS: LedgerGroup[] = [
  'Cash-in-Hand', 'Bank Accounts', 'Sundry Debtors', 'Sundry Creditors', 'Sales Accounts', 'Purchase Accounts',
  'Direct Expenses', 'Indirect Expenses', 'Indirect Incomes', 'Duties & Taxes', 'Capital Account',
  'Stock-in-Hand', 'Fixed Assets', 'Loans and Advances', 'Loans', 'Current Liabilities',
];

/** Groups that make up the "cash position" shown in the Day Book. */
export const CASH_GROUPS: LedgerGroup[] = ['Cash-in-Hand', 'Bank Accounts'];
export const INCOME_GROUPS: LedgerGroup[] = ['Sales Accounts', 'Indirect Incomes'];
export const EXPENSE_GROUPS: LedgerGroup[] = ['Purchase Accounts', 'Direct Expenses', 'Indirect Expenses'];

export interface Ledger {
  /** Server (database) id. */
  id: string;
  /** Stable code of the system ledgers (cash, bank, service income...). */
  code?: string;
  name: string;
  group: LedgerGroup;
  /** Signed: positive = Dr, negative = Cr. */
  openingBalance: number;
  phone?: string;
  gstin?: string;
  address?: string;
  /** System ledgers (cash, sales, GST...) can't be deleted or renamed. */
  system?: boolean;
}

export type VoucherType = 'Sales' | 'Purchase' | 'Receipt' | 'Payment' | 'Contra' | 'Journal' | 'Credit Note' | 'Debit Note';
export const VOUCHER_TYPES: VoucherType[] = ['Sales', 'Purchase', 'Receipt', 'Payment', 'Contra', 'Journal', 'Credit Note', 'Debit Note'];

/** Tally function keys, shown on the voucher type picker. */
export const VOUCHER_KEYS: Record<VoucherType, string> = {
  Contra: 'F4', Payment: 'F5', Receipt: 'F6', Journal: 'F7', Sales: 'F8', Purchase: 'F9', 'Credit Note': 'Ctrl+F8', 'Debit Note': 'Ctrl+F9',
};

export const VOUCHER_PREFIX: Record<VoucherType, string> = {
  Sales: 'SAL', Purchase: 'PUR', Receipt: 'RCT', Payment: 'PMT', Contra: 'CTR', Journal: 'JRN', 'Credit Note': 'CN', 'Debit Note': 'DN',
};

export type PaymentMode = 'Cash' | 'UPI' | 'Card' | 'Bank Transfer' | 'Cheque';
export const PAYMENT_MODES: PaymentMode[] = ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque'];

export interface VoucherEntry {
  ledgerId: string;
  debit: number;
  credit: number;
}

export const VOUCHER_BILL_TYPES = ['Bill / Invoice', 'Receipt', 'Other'] as const;
/** Documents an expense takes. */
export const EXPENSE_BILL_TYPES: readonly VoucherBillType[] = ['Bill / Invoice', 'Receipt'];
export type VoucherBillType = (typeof VOUCHER_BILL_TYPES)[number];

export const TRAVEL_BY = ['Bus', 'Flight', 'Train'] as const;

/** Journey and ticket of a Travel expense line. */
export interface TravelDetails {
  from: string;
  to: string;
  by: string;
  ticketNo: string;
}

export function travelText(t: TravelDetails | undefined): string {
  return t ? `${t.by}: ${t.from} to ${t.to}, ticket ${t.ticketNo}` : '';
}

/** One line of a petty cash / expense voucher; the ledger is the expense type. */
export interface ExpenseLine {
  ledgerId: string;
  description: string;
  qty: number;
  rate: number;
  amount: number;
  travel?: TravelDetails;
}

export interface Voucher {
  /** Petty cash / expense vouchers only. */
  expenseLines?: ExpenseLine[];
  paidTo?: string;
  /** Bill number of an expense (EXP/26-27/0001), given by the server. */
  expenseNo?: string;
  /** Code of the employee an expense was paid to (their name is `paidTo`). */
  employeeCode?: string;
  /** Budget type a payment was taken from. */
  budgetId?: string;
  budgetName?: string;
  /** "Bank · XXXX1234" of a bank payment. */
  bankAccount?: string;
  /** Bills uploaded with the voucher. */
  attachments?: { id: string; type: VoucherBillType; name: string; referenceNo?: string }[];
  id: string;
  voucherNo: string;
  type: VoucherType;
  date: string;
  entries: VoucherEntry[];
  narration: string;
  mode?: PaymentMode;
  /** Bill no / invoice no this voucher belongs to. */
  reference?: string;
  billId?: string;
  branch: string;
  createdBy: string;
  createdAt: string;
  cancelled?: boolean;
  /** Posted by a bill, payment or goods receipt: it cannot be cancelled by hand. */
  isAuto?: boolean;
  /** Set once cancelled. On a closed day the voucher stays and a reverse Journal offsets it. */
  cancelReason?: string;
}

/** The company's own GSTIN, printed on bills, vouchers and registers. */
export const COMPANY_GSTIN = '33AAPCR0671L1Z1';

export type BillKind = 'Proforma' | 'Service';
export type ProformaStatus = 'Draft' | 'Sent' | 'Partially Paid' | 'Converted' | 'Cancelled';
export type ServiceBillStatus = 'Unpaid' | 'Partially Paid' | 'Paid' | 'Cancelled';

export interface BillItem {
  description: string;
  /** Inventory product sold on this line (product bills): its stock leaves the branch once the bill is fully paid. */
  productId?: number;
  /** SAC code for services. */
  sac: string;
  qty: number;
  rate: number;
  discountPercent: number;
  gstPercent: number;
}

export interface Bill {
  id: string;
  billNo: string;
  kind: BillKind;
  date: string;
  /** Proforma: quote valid till. Service: payment due date. */
  dueDate: string | null;
  customerName: string;
  /** Customer / Vendor ID, when the bill's party has a record. */
  customerCode?: string;
  customerPhone: string;
  customerAddress: string;
  customerGstin: string;
  /** Who the bill is for, and their Customer / Vendor record (empty for a typed-in name). */
  partyType?: 'customer' | 'vendor';
  partyId?: number;
  /** Set only when the supply is to another place than the branch (counter sales leave it empty). */
  placeOfSupply?: string;
  /** Decided by the server from the place of supply. */
  taxType?: 'CGST_SGST' | 'IGST';
  partyLedgerId?: string;
  /** On EMI: the partner owes `emiAmount` (already counted in paidAmount); the customer repays the partner. */
  financePartner?: string;
  emiMonths?: number;
  emiLoanNo?: string;
  emiAmount?: number;
  branch: string;
  items: BillItem[];
  notes: string;
  status: ProformaStatus | ServiceBillStatus;
  paidAmount: number;
  /** Value of sales returns, and how much of it was paid back. */
  returnedAmount?: number;
  refundedAmount?: number;
  convertedFromId?: string;
  convertedToId?: string;
  salesVoucherId?: string;
  /** HR employee who sold the treatment - drives employee-wise targets. */
  employeeId?: string;
  createdBy: string;
  createdAt: string;
}

/** Product bill = tax invoice whose every line is a product (HSN code); services carry a SAC starting 99. Mixed bills stay Service bills. */
export function isProductBill(b: Pick<Bill, 'kind' | 'items'>): boolean {
  return b.kind === 'Service' && b.items.length > 0 && b.items.every(i => !(i.sac ?? '').startsWith('99'));
}

export function billLabel(b: Pick<Bill, 'kind' | 'items'>): string {
  return b.kind === 'Proforma' ? 'Proforma bill' : isProductBill(b) ? 'Product bill' : 'Service bill';
}

export interface DayClose {
  id: string;
  date: string;
  opening: number;
  receipts: number;
  payments: number;
  closing: number;
  cashClosing: number;
  bankClosing: number;
  countedCash?: number;
  difference?: number;
  differenceReason?: string;
  closedBy: string;
  closedAt: string;
}

export interface BillTotals {
  gross: number;
  discount: number;
  taxable: number;
  gst: number;
  total: number;
  /** Rounded to the rupee, as printed. */
  roundOff: number;
  grandTotal: number;
}

export function lineAmount(i: BillItem): { gross: number; discount: number; taxable: number; gst: number; total: number } {
  const gross = i.qty * i.rate;
  const discount = (gross * (i.discountPercent || 0)) / 100;
  const taxable = gross - discount;
  const gst = (taxable * (i.gstPercent || 0)) / 100;
  return { gross, discount, taxable, gst, total: taxable + gst };
}

export function billTotals(items: BillItem[]): BillTotals {
  const sum = items.map(lineAmount).reduce(
    (t, l) => ({ gross: t.gross + l.gross, discount: t.discount + l.discount, taxable: t.taxable + l.taxable, gst: t.gst + l.gst, total: t.total + l.total }),
    { gross: 0, discount: 0, taxable: 0, gst: 0, total: 0 },
  );
  const grandTotal = Math.round(sum.total);
  return { ...sum, roundOff: grandTotal - sum.total, grandTotal };
}

/** Tally-style "12,500.00 Dr" / "3,000.00 Cr". */
export function drCr(signed: number): string {
  const abs = Math.abs(signed);
  if (abs < 0.005) return '0.00';
  return `${abs.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${signed >= 0 ? 'Dr' : 'Cr'}`;
}

export function voucherAmount(v: Pick<Voucher, 'entries'>): number {
  return v.entries.reduce((s, e) => s + e.debit, 0);
}

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

/** A GST amount as CGST + SGST or IGST, following what the server saved on the bill. */
export function gstSplit(gst: number, taxType?: 'CGST_SGST' | 'IGST'): { cgst: number; sgst: number; igst: number } {
  return taxType === 'IGST' ? { cgst: 0, sgst: 0, igst: gst } : { cgst: gst / 2, sgst: gst / 2, igst: 0 };
}

/** A proforma still waiting for (the rest of) its payment. */
export function isOpenProforma(b: Pick<Bill, 'kind' | 'status'>): boolean {
  return b.kind === 'Proforma' && b.status !== 'Converted' && b.status !== 'Cancelled';
}

/** What the customer still owes on a bill, after returns and refunds. */
export function billDue(b: Bill): number {
  return billTotals(b.items).grandTotal - (b.returnedAmount ?? 0) + (b.refundedAmount ?? 0) - b.paidAmount;
}

export type ExpenseRequestStatus = 'Pending Approval' | 'Approved' | 'Rejected' | 'Paid' | 'Cancelled';

/** An expense entered and not yet in the books: approved, then paid, which makes its Payment voucher. */
export interface ExpenseRequest {
  id: string;
  expenseNo: string;
  date: string;
  status: ExpenseRequestStatus;
  amount: number;
  branch: string;
  branchType: string;
  branchId: number;
  employeeName: string;
  employeeCode: string;
  lines: ExpenseLine[];
  attachments: { id: string; type: VoucherBillType; name: string; referenceNo?: string }[];
  rejectReason?: string;
  approvedBy?: string;
  voucherId?: string;
  createdBy: string;
  createdAt: string;
}

/** One budget type of a branch / franchise for one month, with the company bank account it is paid from. */
export interface BranchBudget {
  id: string;
  /** Budget type: Travel, Office... */
  name: string;
  branch: string;
  branchType: string;
  branchId: number;
  /** yyyy-mm */
  month: string;
  amount: number;
  spent: number;
  /** The branch's bank account it is paid from. */
  bankAccountId: string;
}

/** A company bank account of a branch / franchise. */
export interface BankAccount {
  id: string;
  branch: string;
  branchType: string;
  branchId: number;
  bankName: string;
  /** The bank ledger its money is posted to. */
  ledgerId: string;
  /** Last four digits only. */
  accountNo: string;
  ifsc: string;
}
