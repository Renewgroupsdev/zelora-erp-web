import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, debounceTime, filter, firstValueFrom } from 'rxjs';
import { BellRealtimeService } from './bell-realtime.service';
import Swal from 'sweetalert2';
import { ApiDataService } from '../../core/http/api.service';
import { AuthService } from '../../core/auth/auth.service';
import {
  Bill,
  BillItem,
  BranchBudget,
  BankAccount,
  ExpenseRequest,
  CASH_GROUPS,
  ExpenseLine,
  VoucherBillType,
  DayClose,
  EXPENSE_GROUPS,
  INCOME_GROUPS,
  Ledger,
  LedgerGroup,
  PaymentMode,
  Voucher,
  VoucherEntry,
  VoucherType,
  billTotals,
  voucherAmount, billDue } from '../models/accounts.model';
import { addDays, isoDate } from '../utils/format.util';
import { RazorpayOrder } from '../models/appointment-flow.model';
import { RazorpayResult } from './razorpay-checkout.service';
import { NotificationService } from './notification.service';
import { BranchOptionsService } from './branch-options.service';

const BASE = 'accounts';

interface AccountsState {
  ledgers: Ledger[];
  vouchers: Voucher[];
  bills: Bill[];
  dayCloses: DayClose[];
  expenseRequests: ExpenseRequest[];
  budgets: BranchBudget[];
  bankAccounts: BankAccount[];
}

const emptyState = (): AccountsState => ({ ledgers: [], vouchers: [], bills: [], dayCloses: [], expenseRequests: [], budgets: [], bankAccounts: [] });

/**
 * Stable codes of the fixed system ledgers the posting rules rely on (Ledger.code on the server). Ledger ids are
 * server ids, so look a system ledger up with AccountsService.idOf(code) - never use the code as an id.
 */
export const LEDGER = {
  cash: 'L-CASH',
  bank: 'L-HDFC',
  serviceIncome: 'L-SERV',
  productSales: 'L-PROD',
  outputCgst: 'L-CGST',
  outputSgst: 'L-SGST',
  outputIgst: 'L-IGST',
  inputCgst: 'L-ICGST',
  inputSgst: 'L-ISGST',
  inputIgst: 'L-IIGST',
  roundOff: 'L-ROFF',
  purchase: 'L-PURCH',
  capital: 'L-CAP',
  pettyCash: 'L-PETTY',
  travel: 'L-TRAVEL',
  other: 'L-OTHER',
} as const;

export interface DayBookSummary {
  date: string;
  opening: number;
  receipts: number;
  payments: number;
  closing: number;
  cashClosing: number;
  bankClosing: number;
  byMode: Record<string, number>;
  byBranch: Record<string, number>;
  vouchers: Voucher[];
  closed: DayClose | undefined;
}

export interface NewBillInput {
  partyType?: 'customer' | 'vendor';
  partyId?: number;
  placeOfSupply?: string;
  kind: Bill['kind'];
  date: string;
  dueDate: string | null;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerGstin: string;
  branch: string;
  employeeId?: string;
  items: BillItem[];
  notes: string;
}

/** A bank account an employee's expenses are paid into; the number arrives masked. id null = the one on the HR record. */
export interface EmployeeBank {
  id: number | null;
  bank_name: string | null;
  account_no: string | null;
  ifsc: string | null;
  /** Where their expenses go unless another is chosen. Always the first of the list. */
  is_primary: boolean;
}

/** A bill chosen for upload. */
export interface BillUpload {
  type: VoucherBillType;
  /** The supplier's own bill / receipt number, when there is one. */
  referenceNo?: string;
  file: File;
}

/** A new expense, sent for approval. */
export interface NewExpenseInput {
  date: string;
  branch: string;
  employeeId: number;
  bankAccountId: number | null;
  lines: ExpenseLine[];
  bills: BillUpload[];
}

export interface NewVoucherInput {
  /** Who the money of a payment went to; printed on its receipt. */
  paidTo?: string;
  /** Budget a payment to an expense ledger is taken from. */
  budgetId?: string;
  /** The branch's account a bank payment goes out of. */
  bankAccountId?: string;
  /** What a hand-made payment was for, line by line; they add up to its expense debits. */
  lines?: ExpenseLine[];
  bills?: BillUpload[];
  type: VoucherType;
  date: string;
  entries: VoucherEntry[];
  narration: string;
  mode?: PaymentMode;
  reference?: string;
  branch: string;
}

/**
 * Accounts store backed by /api/accounts. The server owns the books (posting rules, numbering, day locks, audit trail):
 * state is loaded from GET /accounts/state when a user is signed in, and every mutation is an API call whose response
 * (the rows it created / changed) is merged into the signals. Read helpers (balances, day book, reports) are computed on
 * the client from the loaded lists. Mutations resolve to the saved record, or to the server's message (a string) when
 * the action is refused.
 */
@Injectable({ providedIn: 'root' })
export class AccountsService {
  private readonly api = inject(ApiDataService);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(BellRealtimeService);
  private readonly notifications = inject(NotificationService);
  private readonly branchList = inject(BranchOptionsService);
  private readonly state = signal<AccountsState>(emptyState());

  /** True once the books were loaded for the signed-in user. */
  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);

  readonly ledgers = computed(() => this.state().ledgers);
  readonly vouchers = computed(() => this.state().vouchers.filter(v => !v.cancelled));
  readonly bills = computed(() => this.state().bills);
  readonly dayCloses = computed(() => this.state().dayCloses);
  readonly expenseRequests = computed(() => this.state().expenseRequests);
  readonly budgets = computed(() => this.state().budgets);
  readonly bankAccounts = computed(() => this.state().bankAccounts);
  /** Branch names from GET /branches/options (live array, see BranchOptionsService). */
  readonly branches = this.branchList.nameList;
  /** Resolves once the branch options are loaded (forms use it to pick a default branch). */
  readonly loadBranches = () => this.branchList.load();

  readonly cashLedgers = computed(() => this.ledgers().filter(l => CASH_GROUPS.includes(l.group)));
  readonly receivables = computed(() => this.bills()
    .filter(b => b.kind === 'Service' && (b.status === 'Unpaid' || b.status === 'Partially Paid'))
    .reduce((s, b) => s + billDue(b), 0));

  constructor() {
    // The books changed elsewhere (another login posted a voucher, a bill status moved...): re-read quietly, the rows update in place.
    const tables = ['ledgers', 'vouchers', 'voucher_entries', 'bills', 'bill_items', 'day_closes', 'expense_requests', 'branch_budgets', 'branch_bank_accounts'];
    this.realtime.record$.pipe(filter(c => c.table === '*' || tables.includes(c.table)), debounceTime(800)).subscribe(() => {
      if (this.loaded() && !this.loading()) void this.load(true);
    });
    // Load for the signed-in user; a sign-out (or another login) never shows the previous user's books.
    effect(() => {
      const user = this.auth.currentUser();
      untracked(() => {
        this.state.set(emptyState());
        this.loaded.set(false);
        if (user) void this.load();
      });
    });
    this.branchList.ensure();
  }

  get userName(): string {
    return this.auth.currentUser()?.name || 'Accountant';
  }

  /** Fetches ledgers, vouchers, bills and day closes. Safe to call again to refresh. */
  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    this.loadError.set(null);
    try {
      const res = await firstValueFrom(this.api.GET(`${BASE}/state`) as Observable<any>);
      const d = res?.data ?? {};
      this.state.set({
        ledgers: (d.ledgers ?? []).map(toLedger),
        vouchers: (d.vouchers ?? []).map(toVoucher),
        bills: (d.bills ?? []).map(toBill),
        dayCloses: (d.day_closes ?? []).map(toDayClose),
        expenseRequests: (d.expense_requests ?? []).map(toExpenseRequest),
        budgets: (d.budgets ?? []).map(toBudget),
        bankAccounts: (d.bank_accounts ?? []).map(toBankAccount),
      });
      this.loaded.set(true);
    } catch (e) {
      this.loadError.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  /** Id of a system ledger by its stable code ('' while the books are not loaded). */
  idOf(code: string): string {
    return this.ledgers().find(l => l.code === code)?.id ?? '';
  }

  ledger(id: string): Ledger | undefined {
    return this.ledgers().find(l => l.id === id);
  }

  ledgerName(id: string): string {
    return this.ledger(id)?.name ?? 'Unknown ledger';
  }

  ledgersIn(groups: LedgerGroup[]): Ledger[] {
    return this.ledgers().filter(l => groups.includes(l.group));
  }

  // ---- Balances ----
  /** Signed balance (+Dr / -Cr) including vouchers dated on/before `upto` (all when omitted). */
  balance(ledgerId: string, upto?: string, before = false): number {
    const l = this.ledger(ledgerId);
    if (!l) return 0;
    return this.vouchers()
      .filter(v => !upto || (before ? v.date < upto : v.date <= upto))
      .reduce((sum, v) => sum + v.entries.filter(e => e.ledgerId === ledgerId).reduce((s, e) => s + e.debit - e.credit, 0), l.openingBalance);
  }

  ledgerTotals(ledgerId: string, from?: string, to?: string): { opening: number; debit: number; credit: number; closing: number } {
    const opening = from ? this.balance(ledgerId, from, true) : (this.ledger(ledgerId)?.openingBalance ?? 0);
    let debit = 0;
    let credit = 0;
    for (const v of this.vouchers()) {
      if ((from && v.date < from) || (to && v.date > to)) continue;
      for (const e of v.entries) if (e.ledgerId === ledgerId) { debit += e.debit; credit += e.credit; }
    }
    return { opening, debit, credit, closing: opening + debit - credit };
  }

  /** Statement lines with running balance. */
  ledgerStatement(ledgerId: string, from: string, to: string) {
    let running = this.balance(ledgerId, from, true);
    const opening = running;
    const lines = this.vouchers()
      .filter(v => v.date >= from && v.date <= to && v.entries.some(e => e.ledgerId === ledgerId))
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
      .map(v => {
        const own = v.entries.filter(e => e.ledgerId === ledgerId);
        const debit = own.reduce((s, e) => s + e.debit, 0);
        const credit = own.reduce((s, e) => s + e.credit, 0);
        running += debit - credit;
        // "Particulars" = the other side of the entry, as Tally shows it.
        const others = v.entries.filter(e => e.ledgerId !== ledgerId && (debit ? e.credit : e.debit));
        return { voucher: v, particulars: others.map(e => this.ledgerName(e.ledgerId)).join(', ') || '-', debit, credit, balance: running };
      });
    return { opening, lines, closing: running };
  }

  // ---- Day Book ----
  dayBook(date: string): DayBookSummary {
    const cashIds = new Set(this.cashLedgers().map(l => l.id));
    const position = (upto: string, before: boolean) => [...cashIds].reduce((s, id) => s + this.balance(id, upto, before), 0);
    // Opening = the frozen closing of the latest closed day before this one, plus any cash movement since that close.
    // With no closed day before it, fall back to the ledger position.
    const lastClose = this.dayCloses().filter(c => c.date < date).sort((a, b) => b.date.localeCompare(a.date))[0];
    const opening = lastClose
      ? round2(lastClose.closing + this.vouchers()
        .filter(v => v.date > lastClose.date && v.date < date)
        .reduce((s, v) => s + v.entries.filter(e => cashIds.has(e.ledgerId)).reduce((x, e) => x + e.debit - e.credit, 0), 0))
      : position(date, true);
    const vouchers = this.vouchers().filter(v => v.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    let receipts = 0;
    let payments = 0;
    const byMode: Record<string, number> = {};
    const byBranch: Record<string, number> = {};
    for (const v of vouchers) {
      if (v.type === 'Contra') continue; // cash <-> bank moves don't change the cash position
      const inflow = v.entries.filter(e => cashIds.has(e.ledgerId)).reduce((s, e) => s + e.debit, 0);
      const outflow = v.entries.filter(e => cashIds.has(e.ledgerId)).reduce((s, e) => s + e.credit, 0);
      receipts += inflow;
      payments += outflow;
      if (inflow) {
        byMode[v.mode ?? 'Cash'] = (byMode[v.mode ?? 'Cash'] ?? 0) + inflow;
        byBranch[v.branch] = (byBranch[v.branch] ?? 0) + inflow;
      }
    }

    const closing = round2(opening + receipts - payments);
    // Petty cash is cash, not bank.
    const bankClosing = this.ledgersIn(['Bank Accounts']).reduce((s, l) => s + this.balance(l.id, date), 0);
    return {
      date, opening, receipts, payments, closing,
      // Cash is the remainder so cash + bank always equals the carried-forward closing.
      cashClosing: round2(closing - bankClosing),
      bankClosing,
      byMode, byBranch, vouchers,
      closed: this.dayCloses().find(d => d.date === date),
    };
  }

  isClosed(date: string): boolean {
    // A day before a closed one is locked too: an entry there would change the closed day's figures.
    return this.dayCloses().some(d => d.date >= date);
  }

  /** Locks the day on the server (it works the figures out itself); its closing balance is the next day's opening. */
  async closeDay(date: string, countedCash: number, differenceReason = ''): Promise<DayClose | null> {
    if (this.isClosed(date) || date > isoDate()) return null;
    const res = await this.send('POST', `${BASE}/day-closes`, { date, counted_cash: countedCash, difference_reason: differenceReason || null });
    if (typeof res === 'string') {
      this.notifyError('Day not closed', res);
      return null;
    }
    this.merge(res.data.changes);
    const close = this.dayCloses().find(d => d.date === date) ?? null;
    if (close) {
      this.notifications.add({ type: 'accounts', title: `Day closed · ${date}`, message: `Collection ₹${close.receipts.toLocaleString('en-IN')} · closing ₹${close.closing.toLocaleString('en-IN')} carried to ${addDays(date, 1)}.`, link: '/app/accounts/day-book' });
    }
    return close;
  }

  async reopenDay(date: string): Promise<boolean> {
    const res = await this.send('DELETE', `${BASE}/day-closes/${date}`);
    if (typeof res === 'string') {
      this.notifyError('Day not reopened', res);
      return false;
    }
    const removed = String(res.data?.removed_day_close_id ?? '');
    this.state.update(s => ({ ...s, dayCloses: s.dayCloses.filter(d => d.id !== removed && d.date !== date) }));
    return true;
  }

  // ---- Ledgers ----
  async addLedger(input: Omit<Ledger, 'id'>): Promise<Ledger | string> {
    if (this.ledgers().some(l => l.name.trim().toLowerCase() === input.name.trim().toLowerCase())) return 'A ledger with this name already exists.';
    const res = await this.send('POST', `${BASE}/ledgers`, {
      name: input.name.trim(), group: input.group, opening_balance: input.openingBalance,
      phone: input.phone || null, gstin: input.gstin || null, address: input.address || null,
    });
    return this.saved(res, s => s.ledgers);
  }

  async updateLedger(id: string, patch: Partial<Ledger>): Promise<Ledger | string> {
    const body: Record<string, unknown> = {};
    if (patch.name !== undefined) body['name'] = patch.name;
    if (patch.group !== undefined) body['group'] = patch.group;
    if (patch.openingBalance !== undefined) body['opening_balance'] = patch.openingBalance;
    if (patch.phone !== undefined) body['phone'] = patch.phone || null;
    if (patch.gstin !== undefined) body['gstin'] = patch.gstin || null;
    if (patch.address !== undefined) body['address'] = patch.address || null;
    const res = await this.send('PUT', `${BASE}/ledgers/${id}`, body);
    if (typeof res !== 'string') this.merge(res.data.changes);
    return typeof res === 'string' ? res : this.ledger(id)!;
  }

  // ---- Vouchers ----
  /** Returns the voucher, or an error message when it can't be posted. */
  async postVoucher(input: NewVoucherInput): Promise<Voucher | string> {
    const error = validateVoucher(input, this.isClosed(input.date));
    if (error) return error;
    const unit = this.unitOf(input.branch);
    if (!unit) return 'Select a branch.';
    const body = {
      type: input.type, date: input.date, narration: input.narration || null, mode: input.mode ?? null, reference: input.reference ?? null,
      ...unit,
      entries: input.entries.filter(e => e.debit || e.credit).map(e => ({ ledger_id: Number(e.ledgerId), debit: e.debit, credit: e.credit })),
      paid_to: input.paidTo || null,
      budget_id: input.budgetId ? Number(input.budgetId) : null,
      bank_account_id: input.bankAccountId ? Number(input.bankAccountId) : null,
      ...(input.lines ? { lines: input.lines.map(l => ({ ledger_id: Number(l.ledgerId), description: l.description || null, amount: l.amount })) } : {}),
    };
    const res = await this.send('POST', `${BASE}/vouchers`, input.bills?.length ? this.withBills(body, input.bills) : body);
    return this.saved(res, s => s.vouchers);
  }

  // ---- Expense requests and budgets ----
  /** Sends an expense for approval. Resolves to the message when refused. */
  async createExpense(input: NewExpenseInput): Promise<ExpenseRequest | string> {
    const unit = this.unitOf(input.branch);
    if (!unit) return 'Select a branch.';
    const body = {
      date: input.date, ...unit, employee_id: input.employeeId, employee_bank_account_id: input.bankAccountId,
      expense_lines: input.lines.map(l => ({ ledger_id: Number(l.ledgerId), description: l.description || null, qty: l.qty, rate: l.rate,
        ...(l.travel ? { travel_from: l.travel.from, travel_to: l.travel.to, travel_by: l.travel.by, ticket_no: l.travel.ticketNo } : {}) })),
    };
    const res = await this.send('POST', `${BASE}/expense-requests`, input.bills.length ? this.withBills(body, input.bills) : body);
    if (typeof res === 'string') return res;
    await this.load(true);
    const id = String(res.data.result_id);
    return this.expenseRequests().find(r => r.id === id) ?? 'Saved. Reload the page to see it.';
  }

  /** approve | reject | pay. The books are re-read afterwards. Resolves to the new record's id, or the message when refused. */
  async expenseAction(id: string, action: 'approve' | 'reject' | 'pay', body: Record<string, unknown> = {}): Promise<{ resultId: string } | string> {
    const res = await this.send('POST', `${BASE}/expense-requests/${id}/${action}`, body);
    if (typeof res === 'string') return res;
    await this.load(true);
    return { resultId: String(res.data.result_id) };
  }

  async saveBudget(input: { id?: string; name: string; branchType: string; branchId: number; month: string; amount: number; bankAccountId: string }): Promise<string | null> {
    return this.reloaded(await this.send('PUT', `${BASE}/budgets`, {
      id: input.id ? Number(input.id) : null, name: input.name, branch_type: input.branchType, branch_id: input.branchId, month: input.month, amount: input.amount,
      bank_account_id: Number(input.bankAccountId),
    }));
  }

  async addBankAccount(input: { branchType: string; branchId: number; bankName: string; accountNo: string; ifsc: string }): Promise<string | null> {
    return this.reloaded(await this.send('POST', `${BASE}/bank-accounts`, { branch_type: input.branchType, branch_id: input.branchId, bank_name: input.bankName, account_no: input.accountNo, ifsc: input.ifsc }));
  }

  async removeBankAccount(id: string): Promise<string | null> {
    return this.reloaded(await this.send('DELETE', `${BASE}/bank-accounts/${id}`));
  }

  private async reloaded(res: any | string): Promise<string | null> {
    if (typeof res === 'string') return res;
    await this.load(true);
    return null;
  }

  /** One more bank account for an employee: the new one's id and the whole list, or the message when refused. */
  async addEmployeeBank(employeeId: number, bank: { bankName: string; accountNo: string; ifsc: string; primary: boolean }): Promise<{ result_id: number; banks: EmployeeBank[] } | string> {
    const res = await this.send('POST', `${BASE}/expenses/employee/${employeeId}/banks`, { bank_name: bank.bankName, account_no: bank.accountNo, ifsc: bank.ifsc, is_primary: bank.primary });
    return typeof res === 'string' ? res : res.data;
  }

  /** Makes this account the employee's primary one for expenses (null = the HR record's). Resolves to the re-ordered list. */
  async setPrimaryBank(employeeId: number, bankId: number | null): Promise<EmployeeBank[] | string> {
    const res = await this.send('PUT', `${BASE}/expenses/employee/${employeeId}/primary-bank`, { bank_account_id: bankId });
    return typeof res === 'string' ? res : res.data.banks;
  }

  /** Bills added to a voucher that is already posted. */
  async addVoucherBills(voucherId: string, bills: BillUpload[]): Promise<Voucher | string> {
    return this.saved(await this.send('POST', `${BASE}/vouchers/${voucherId}/attachments`, this.withBills({}, bills)), s => s.vouchers);
  }

  /** The body as multipart form data with the files. Empty values are left out: the server reads them as not given. */
  private withBills(body: Record<string, unknown>, bills: BillUpload[]): FormData {
    const form = new FormData();
    const add = (key: string, value: unknown): void => {
      if (value === null || value === undefined) return;
      if (Array.isArray(value)) value.forEach((v, i) => add(`${key}[${i}]`, v));
      else if (typeof value === 'object') Object.entries(value).forEach(([k, v]) => add(`${key}[${k}]`, v));
      else form.append(key, String(value));
    };
    Object.entries(body).forEach(([key, value]) => add(key, value));
    bills.forEach((b, i) => {
      form.append(`attachments[${i}][type]`, b.type);
      if (b.referenceNo?.trim()) form.append(`attachments[${i}][reference_no]`, b.referenceNo.trim());
      form.append(`attachments[${i}][file]`, b.file);
    });
    return form;
  }

  /** Manual vouchers only. Returns an error message when refused. */
  async cancelVoucher(id: string, reason: string): Promise<string | null> {
    const res = await this.send('POST', `${BASE}/vouchers/${id}/cancel`, { reason });
    if (typeof res === 'string') return res;
    this.merge(res.data.changes);
    // A reversal is a new voucher and arrives in the same changes; re-read so both show as the server has them.
    await this.load(true);
    return null;
  }

  // ---- Bills ----
  /** Internet Banking: a Razorpay order for the amount (POST accounts/bills/razorpay-order), to open Checkout with. */
  async razorpayOrder(amount: number, customerName: string, customerPhone: string): Promise<RazorpayOrder | string> {
    const res = await this.send('POST', `${BASE}/bills/razorpay-order`, { amount, customer_name: customerName, customer_phone: customerPhone || null });
    return typeof res === 'string' ? res : (res.data as RazorpayOrder);
  }

  /** `collect.razorpay` = the Checkout result; the server verifies it with Razorpay before booking the receipt. */
  async createBill(input: NewBillInput, collect: { amount: number; mode: PaymentMode; reference?: string; razorpay?: RazorpayResult } | null): Promise<Bill | string> {
    if (input.kind === 'Service' && this.isClosed(input.date)) return `${input.date} is closed in the Day Book - reopen it or bill today.`;
    const unit = this.unitOf(input.branch);
    if (!unit) return 'Select a branch.';
    const employee = Number(input.employeeId);
    const res = await this.send('POST', `${BASE}/bills`, {
      kind: input.kind, date: input.date, due_date: input.dueDate || null,
      party_type: input.partyType ?? null, party_id: input.partyId ?? null,
      customer_name: input.customerName, customer_phone: input.customerPhone || null, customer_address: input.customerAddress || null,
      customer_gstin: input.customerGstin || null, place_of_supply: input.placeOfSupply || null, notes: input.notes || null,
      // HR employee ids are server ids; anything else (an unsaved / legacy id) is sent as "no seller".
      employee_id: Number.isInteger(employee) && employee > 0 ? employee : null,
      ...unit,
      items: input.items.map(i => ({ product_id: i.productId ?? null, description: i.description, sac: i.sac || null, qty: i.qty, rate: i.rate, discount_percent: i.discountPercent, gst_percent: i.gstPercent })),
      collect: input.kind === 'Service' && collect?.amount ? { amount: collect.amount, mode: collect.mode, reference: collect.reference || null, ...collect.razorpay } : null,
    });
    return this.saved(res, s => s.bills);
  }

  async markProformaSent(id: string): Promise<void> {
    const res = await this.send('POST', `${BASE}/bills/${id}/send`, {});
    if (typeof res === 'string') this.notifyError('Not updated', res);
    else this.merge(res.data.changes);
  }

  async collectPayment(billId: string, amount: number, mode: PaymentMode, date = isoDate(), reference = ''): Promise<Voucher | string> {
    const bill = this.bills().find(b => b.id === billId);
    if (!bill || bill.status === 'Cancelled' || bill.status === 'Converted') return 'Bill not found.';
    const due = billDue(bill);
    if (amount <= 0 || amount > due + 0.01) return `Amount must be between ₹1 and ₹${due.toLocaleString('en-IN')}.`;
    if (this.isClosed(date)) return `${date} is closed in the Day Book.`;
    const res = await this.send('POST', `${BASE}/bills/${billId}/payments`, { amount, mode, date, reference: reference || null });
    return this.saved(res, s => s.vouchers);
  }

  /** Down payment now (may be 0), the rest financed by an EMI partner. Returns the receipt, or the journal when nothing was paid down. */
  async collectOnEmi(billId: string, down: number, mode: PaymentMode, date: string, reference: string, emi: { partner: string; months: number; loan_no: string }): Promise<Voucher | string> {
    if (this.isClosed(date)) return `${date} is closed in the Day Book.`;
    const res = await this.send('POST', `${BASE}/bills/${billId}/payments`, { amount: down, mode, date, reference: reference || null, emi });
    return this.saved(res, s => s.vouchers);
  }

  /** Proforma: just cancelled. Unpaid service bill: reversed with a Credit Note (sales return). */
  async cancelBill(id: string, reason: string): Promise<Voucher | string | null> {
    const bill = this.bills().find(b => b.id === id);
    if (!bill) return 'Bill not found.';
    if (bill.kind === 'Proforma' && bill.paidAmount > 0) return 'This proforma has receipts and cannot be cancelled.';
    if (bill.kind === 'Service' && bill.paidAmount > 0) return 'This bill has collections - refund them with a Payment voucher first.';
    const date = isoDate();
    if (bill.kind === 'Service' && this.isClosed(date)) return `${date} is closed in the Day Book.`;
    const res = await this.send('POST', `${BASE}/bills/${id}/cancel`, { reason, date });
    if (typeof res === 'string') return res;
    this.merge(res.data.changes);
    const note = this.state().vouchers.find(v => v.billId === id && v.type === 'Credit Note');
    return bill.kind === 'Proforma' ? null : note ?? null;
  }

  // ---- Reports ----
  trialBalance(upto = isoDate()) {
    return this.ledgers()
      .map(l => ({ ledger: l, balance: this.balance(l.id, upto) }))
      .filter(r => Math.abs(r.balance) > 0.004);
  }

  profitAndLoss(from: string, to: string) {
    const sumGroups = (groups: LedgerGroup[], sign: 1 | -1) => this.ledgersIn(groups)
      .map(l => {
        const t = this.ledgerTotals(l.id, from, to);
        return { ledger: l, amount: sign * (t.debit - t.credit) };
      })
      .filter(r => Math.abs(r.amount) > 0.004);
    const income = sumGroups(INCOME_GROUPS, -1);
    const expenses = sumGroups(EXPENSE_GROUPS, 1);
    const totalIncome = income.reduce((s, r) => s + r.amount, 0);
    const totalExpense = expenses.reduce((s, r) => s + r.amount, 0);
    return { income, expenses, totalIncome, totalExpense, net: totalIncome - totalExpense };
  }

  voucherAmount = voucherAmount;

  // ---- API plumbing ----

  /** Branch / franchise picked by name -> the type + id pair the API stores. */
  /** "branch:9" / "franchise:7" - how stock rows and list filters name a branch. */
  branchKey(name: string): string {
    const unit = this.unitOf(name);
    return unit ? `${unit.branch_type}:${unit.branch_id}` : '';
  }

  private unitOf(name: string): { branch_type: string; branch_id: number } | null {
    const option = this.branchList.byName(name);
    return option ? { branch_type: option.type, branch_id: option.id } : null;
  }

  /** The call's response, or the server's message when it was refused. */
  private async send(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<any | string> {
    try {
      const call = method === 'POST' ? this.api.POST(path, body) : method === 'PUT' ? this.api.PUT(path, body) : this.api.Delete(path, {});
      return await firstValueFrom(call as Observable<any>);
    } catch (e) {
      return errorMessage(e);
    }
  }

  /** A server-computed list or report under /accounts; the message when refused. */
  async read(path: string): Promise<any | string> {
    try {
      return await firstValueFrom(this.api.GET(`${BASE}/${path}`) as Observable<any>);
    } catch (e) {
      return errorMessage(e);
    }
  }

  /** A write under /accounts whose changed rows are merged in; resolves to the server's message when refused. */
  async write(path: string, body: unknown): Promise<string | null> {
    const res = await this.send('POST', `${BASE}/${path}`, body);
    if (typeof res === 'string') return res;
    this.merge(res.data?.changes); // register writes answer with no data
    return null;
  }

  /** Merges the response's changed rows and returns the record named by `result_id` from the matching list. */
  private saved<T extends { id: string }>(res: any | string, list: (s: AccountsState) => T[]): T | string {
    if (typeof res === 'string') return res;
    this.merge(res.data.changes);
    const id = String(res.data.result_id);
    return list(this.state()).find(r => r.id === id) as T;
  }

  /** Upserts the rows the server created / changed (every list by id). */
  private merge(changes: { ledgers?: any[]; vouchers?: any[]; bills?: any[]; day_closes?: any[] } | undefined): void {
    if (!changes) return;
    // Ledgers / vouchers / bills: changed rows lead (the lists arrive updated_at desc); day closes keep their order.
    const upsertFront = <T extends { id: string }>(list: T[], rows: T[]) => [...rows.filter((r, i, a) => a.findIndex(x => x.id === r.id) === i), ...list.filter(x => !rows.some(r => r.id === x.id))];
    const upsert = <T extends { id: string }>(list: T[], rows: T[]) => {
      const next = [...list];
      for (const row of rows) {
        const at = next.findIndex(x => x.id === row.id);
        if (at >= 0) next[at] = row;
        else next.push(row);
      }
      return next;
    };
    this.state.update(s => ({
      ...s,
      ledgers: upsertFront(s.ledgers, (changes.ledgers ?? []).map(toLedger)),
      vouchers: upsertFront(s.vouchers, (changes.vouchers ?? []).map(toVoucher)),
      bills: upsertFront(s.bills, (changes.bills ?? []).map(toBill)),
      // A re-closed day replaces the earlier (reopened) close of the same date.
      dayCloses: (changes.day_closes ?? []).map(toDayClose).reduce((acc, row) => upsert(acc.filter(d => d.date !== row.date || d.id === row.id), [row]), s.dayCloses),
    }));
  }

  private notifyError(title: string, message: string): void {
    Swal.fire({ icon: 'error', title, text: message, confirmButtonColor: '#6C63FF' });
  }
}

// ---------------------------------------------------------------------------
// API -> model mappers and helpers
// ---------------------------------------------------------------------------

const num = (v: unknown) => Number(v) || 0;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

function errorMessage(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const body = e.error ?? {};
    const details = body.errors && typeof body.errors === 'object' && !Array.isArray(body.errors)
      ? Object.values(body.errors as Record<string, string[]>).flat().filter(m => typeof m === 'string')
      : [];
    return (details.length ? details.slice(0, 4).join(' ') : body.message || e.message || 'Something went wrong.');
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

function toLedger(r: any): Ledger {
  return {
    id: String(r.id), code: r.code ?? undefined, name: r.name, group: r.group, openingBalance: num(r.opening_balance),
    phone: r.phone ?? undefined, gstin: r.gstin ?? undefined, address: r.address ?? undefined, system: !!r.system,
  };
}

function toExpenseRequest(r: any): ExpenseRequest {
  return {
    id: String(r.id), expenseNo: r.expense_no, date: r.date, status: r.status, amount: num(r.amount),
    branch: str(r.branch), branchType: r.branch_type, branchId: r.branch_id, employeeName: str(r.employee_name), employeeCode: str(r.employee_code),
    lines: ((r.lines ?? []) as any[]).map(l => ({ ledgerId: String(l.ledger_id), description: str(l.description), qty: num(l.qty), rate: num(l.rate), amount: num(l.amount),
      travel: l.travel_by ? { from: str(l.travel_from), to: str(l.travel_to), by: l.travel_by, ticketNo: str(l.ticket_no) } : undefined })),
    attachments: ((r.attachments ?? []) as any[]).map(a => ({ id: String(a.id), type: a.type, name: a.name, referenceNo: a.reference_no || undefined })),
    rejectReason: r.reject_reason || undefined, approvedBy: r.approved_by || undefined, voucherId: r.voucher_id ? String(r.voucher_id) : undefined,
    createdBy: str(r.created_by), createdAt: str(r.created_at),
  };
}

function toBudget(r: any): BranchBudget {
  return {
    id: String(r.id), name: str(r.name), branch: str(r.branch), branchType: r.branch_type, branchId: r.branch_id, month: r.month, amount: num(r.amount), spent: num(r.spent),
    bankAccountId: r.bank_account_id ? String(r.bank_account_id) : '',
  };
}

function toBankAccount(r: any): BankAccount {
  return { id: String(r.id), branch: str(r.branch), branchType: r.branch_type, branchId: r.branch_id, bankName: str(r.bank_name), ledgerId: String(r.ledger_id), accountNo: str(r.account_no), ifsc: str(r.ifsc) };
}

function toVoucher(r: any): Voucher {
  return {
    id: String(r.id), voucherNo: r.voucher_no, type: r.type, date: r.date, narration: str(r.narration),
    mode: r.mode ?? undefined, reference: r.reference ?? undefined, billId: r.bill_id ? String(r.bill_id) : undefined,
    branch: str(r.branch), createdBy: str(r.created_by), createdAt: str(r.created_at), cancelled: !!r.cancelled, isAuto: !!r.is_auto || !!r.bill_id, cancelReason: r.cancel_reason || undefined, paidTo: r.paid_to || undefined, expenseNo: r.expense_no || undefined, employeeCode: r.employee_code || undefined, budgetId: r.budget_id ? String(r.budget_id) : undefined, budgetName: r.budget_name || undefined, bankAccount: r.bank_account || undefined,
    expenseLines: ((r.expense_lines ?? []) as any[]).map(l => ({ ledgerId: String(l.ledger_id), description: str(l.description), qty: num(l.qty), rate: num(l.rate), amount: num(l.amount),
      travel: l.travel_by ? { from: str(l.travel_from), to: str(l.travel_to), by: l.travel_by, ticketNo: str(l.ticket_no) } : undefined })),
    attachments: ((r.attachments ?? []) as any[]).map(a => ({ id: String(a.id), type: a.type, name: a.name, referenceNo: a.reference_no || undefined })),
    entries: ((r.entries ?? []) as any[]).map(e => ({ ledgerId: String(e.ledger_id), debit: num(e.debit), credit: num(e.credit) })),
  };
}

function toBill(r: any): Bill {
  return {
    id: String(r.id), billNo: r.bill_no, kind: r.kind, date: r.date, dueDate: r.due_date ?? null,
    customerName: r.customer_name, customerCode: r.customer_code || undefined, customerPhone: str(r.customer_phone), customerAddress: str(r.customer_address), customerGstin: str(r.customer_gstin), placeOfSupply: str(r.place_of_supply), taxType: r.tax_type,
    partyType: r.party_type === 'vendor' ? 'vendor' : 'customer', partyId: r.party_id ? Number(r.party_id) : undefined,
    partyLedgerId: r.party_ledger_id ? String(r.party_ledger_id) : undefined, branch: str(r.branch),
    items: ((r.items ?? []) as any[]).map(i => ({ productId: i.product_id ? Number(i.product_id) : undefined, description: i.description, sac: str(i.sac), qty: num(i.qty), rate: num(i.rate), discountPercent: num(i.discount_percent), gstPercent: num(i.gst_percent) })),
    notes: str(r.notes), status: r.status, paidAmount: num(r.paid_amount), returnedAmount: num(r.returned_amount), refundedAmount: num(r.refunded_amount),
    financePartner: r.finance_partner || undefined, emiMonths: r.emi_months ? Number(r.emi_months) : undefined, emiLoanNo: r.emi_loan_no || undefined, emiAmount: num(r.emi_amount),
    convertedFromId: r.converted_from_id ? String(r.converted_from_id) : undefined,
    convertedToId: r.converted_to_id ? String(r.converted_to_id) : undefined,
    salesVoucherId: r.sales_voucher_id ? String(r.sales_voucher_id) : undefined,
    employeeId: r.employee_id ? String(r.employee_id) : undefined,
    createdBy: str(r.created_by), createdAt: str(r.created_at),
  };
}

function toDayClose(r: any): DayClose {
  return {
    id: String(r.id), date: r.date, opening: num(r.opening), receipts: num(r.receipts), payments: num(r.payments), closing: num(r.closing),
    cashClosing: num(r.cash_closing), bankClosing: num(r.bank_closing), countedCash: r.counted_cash == null ? undefined : num(r.counted_cash), difference: num(r.difference), differenceReason: r.difference_reason || undefined,
    closedBy: str(r.closed_by), closedAt: str(r.closed_at),
  };
}

export function validateVoucher(input: NewVoucherInput, dayClosed: boolean): string | null {
  if (dayClosed) return `${input.date} is closed in the Day Book - reopen the day to post into it.`;
  const lines = input.entries.filter(e => e.debit || e.credit);
  if (lines.length < 2) return 'A voucher needs at least one debit and one credit line.';
  if (lines.some(e => !e.ledgerId)) return 'Select a ledger on every line.';
  if (lines.some(e => e.debit < 0 || e.credit < 0)) return 'Amounts cannot be negative.';
  const dr = round2(lines.reduce((s, e) => s + e.debit, 0));
  const cr = round2(lines.reduce((s, e) => s + e.credit, 0));
  if (!dr) return 'Enter an amount.';
  if (dr !== cr) return `Debit (₹${dr.toLocaleString('en-IN')}) and credit (₹${cr.toLocaleString('en-IN')}) must match.`;
  return null;
}
