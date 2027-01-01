import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { AccountsService, BillUpload, EmployeeBank, LEDGER } from '../../../../shared/common-services/accounts.service';
import { BranchContextService } from '../../../../shared/common-services/branch-context.service';
import { BranchOptionsService } from '../../../../shared/common-services/branch-options.service';
import { SearchSelect, SelectOption } from '../../../../shared/components/search-select/search-select';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { EXPENSE_BILL_TYPES, ExpenseLine, TRAVEL_BY, TravelDetails, ExpenseRequest } from '../../../../shared/models/accounts.model';
import { isoDate } from '../../../../shared/utils/format.util';
import { BillUploads } from '../../vouchers/bill-uploads/bill-uploads';

interface ExpenseRow {
  ledgerId: string;
  description: string;
  amount: number | null;
  /** Used only while the type is Travel. */
  travel: TravelDetails;
}

const newRow = (ledgerId = ''): ExpenseRow => ({ ledgerId, description: '', amount: null, travel: { from: '', to: '', by: '', ticketNo: '' } });

/** The employee paid, as GET accounts/expenses/employee/{id} answers. */
interface ExpenseEmployee {
  id: number;
  code: string;
  name: string;
  branch_type: string | null;
  branch_id: number | null;
  banks: EmployeeBank[];
}

/**
 * New expense in two steps: the bill, then the bank account of the employee to be paid. It is sent for approval with its own
 * bill number; the Payment voucher is made when it is paid.
 */
@Component({
  selector: 'app-expense-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, CanActionDirective, BillUploads, SearchSelect],
  templateUrl: './expense-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../../vouchers/voucher-form/voucher-form.scss', './expense-form.scss'],
})
export class ExpenseForm {
  private readonly dialogRef = inject(MatDialogRef<ExpenseForm, ExpenseRequest>);
  private readonly context = inject(BranchContextService);
  private readonly branchOptions = inject(BranchOptionsService);
  readonly acc = inject(AccountsService);

  readonly billTypes = EXPENSE_BILL_TYPES;
  readonly travelBy = TRAVEL_BY;
  readonly today = isoDate();
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly bills = signal<BillUpload[]>([]);
  readonly expenseTypes = computed(() => this.acc.ledgersIn(['Direct Expenses', 'Indirect Expenses']));

  /** A login held to its own branch / franchise cannot choose another one. */
  readonly branchLocked = computed(() => !this.context.canSwitch() && !!this.context.ownUnit());
  readonly branch = signal('');

  /** The number this expense will get; the server gives the final one on save. */
  readonly billNo = signal('');
  readonly step = signal<1 | 2>(1);
  readonly employee = signal<ExpenseEmployee | null>(null);
  readonly employeeError = signal('');
  readonly findingEmployee = signal(false);
  readonly employeeOptions = signal<SelectOption[]>([]);
  readonly employeeId = signal<number | null>(null);
  /** The login is an employee: the expense is their own. */
  readonly employeeLocked = signal(false);
  /** Position of the chosen account in the employee's list; -1 = none yet. */
  readonly bankIndex = signal(-1);
  readonly bank = computed(() => this.employee()?.banks[this.bankIndex()] ?? null);
  readonly addingBank = signal(false);
  readonly savingBank = signal(false);
  readonly bankError = signal('');
  newBank = { bankName: '', accountNo: '', ifsc: '', primary: false };
  date = this.today;
  lines: ExpenseRow[] = [newRow()];

  constructor() {
    // The signed-in employee's own branch; without one, the branch picked in the header.
    effect(() => {
      const own = this.context.ownUnit();
      const picked = this.context.selection();
      const name = this.branchOptions.options().length
        ? (own && this.branchOptions.nameOf(own.type, own.id)) || this.branchOptions.nameOf(picked.type, picked.id)
        : '';
      untracked(() => { if (!this.branch() && name) this.branch.set(name); });
    });
    void this.loadBillNo();
    void this.loadEmployees();
  }

  /** The choices; a signed-in employee is set and cannot be changed. */
  async loadEmployees(): Promise<void> {
    this.findingEmployee.set(true);
    const res = await this.acc.read('expenses/employees');
    this.findingEmployee.set(false);
    if (typeof res === 'string') { this.employeeError.set(res); return; }
    this.employeeOptions.set((res.data.employees as { id: number; code: string; name: string }[]).map(e => ({ value: e.id, label: `${e.name} - ${e.code}` })));
    if (!res.data.own_id) return;
    this.employeeLocked.set(true);
    await this.chooseEmployee(res.data.own_id);
  }

  async chooseEmployee(id: number): Promise<void> {
    this.employeeId.set(id);
    this.employee.set(null);
    this.employeeError.set('');
    this.findingEmployee.set(true);
    const res = await this.acc.read(`expenses/employee/${id}`);
    if (id !== this.employeeId()) return; // another one was chosen meanwhile
    this.findingEmployee.set(false);
    if (typeof res === 'string') { this.employeeError.set(res); return; }
    const found = res.data as ExpenseEmployee;
    this.employee.set(found);
    this.bankIndex.set(found.banks.length ? 0 : -1);
    this.newBank = { bankName: '', accountNo: '', ifsc: '', primary: false };
    this.bankError.set('');
    // Nothing to choose from: go straight to adding one.
    this.addingBank.set(!found.banks.length);
    const branch = this.branchOptions.nameOf(found.branch_type, found.branch_id);
    if (!this.branchLocked() && !this.branch() && branch) this.branch.set(branch);
  }

  async addBank(): Promise<void> {
    const employee = this.employee();
    if (!employee || this.savingBank()) return;
    const bank = { bankName: this.newBank.bankName.trim(), accountNo: this.newBank.accountNo.replace(/\s/g, ''), ifsc: this.newBank.ifsc.trim().toUpperCase(), primary: this.newBank.primary };
    this.bankError.set(
      !bank.bankName ? 'Enter the bank name.'
        : !/^\d{6,20}$/.test(bank.accountNo) ? 'Account number must be 6-20 digits (numbers only, no letters).'
          : !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifsc) ? 'Enter a valid IFSC (e.g. HDFC0001234).' : '');
    if (this.bankError()) return;
    this.savingBank.set(true);
    const res = await this.acc.addEmployeeBank(employee.id, bank);
    this.savingBank.set(false);
    if (typeof res === 'string') { this.bankError.set(res); return; }
    this.employee.set({ ...employee, banks: res.banks });
    this.bankIndex.set(res.banks.findIndex(b => b.id === res.result_id));
    this.newBank = { bankName: '', accountNo: '', ifsc: '', primary: false };
    this.addingBank.set(false);
    this.error.set(null);
  }

  /** The chosen account becomes the employee's primary one; it stays chosen. */
  async makePrimary(): Promise<void> {
    const employee = this.employee();
    const bank = this.bank();
    if (!employee || !bank || bank.is_primary || this.savingBank()) return;
    this.bankError.set('');
    this.savingBank.set(true);
    const res = await this.acc.setPrimaryBank(employee.id, bank.id);
    this.savingBank.set(false);
    if (typeof res === 'string') { this.bankError.set(res); return; }
    this.employee.set({ ...employee, banks: res });
    this.bankIndex.set(res.findIndex(b => b.id === bank.id));
  }

  async loadBillNo(): Promise<void> {
    const date = this.date;
    this.billNo.set('');
    if (!date) return;
    const res = await this.acc.read(`expenses/next-no?date=${date}`);
    if (date === this.date && typeof res !== 'string') this.billNo.set(res.data.expense_no);
  }

  /** The Travel expense type: by its code, or by name when the ledger was made by hand. */
  isTravel(row: ExpenseRow): boolean {
    const ledger = this.acc.ledger(row.ledgerId);
    return !!ledger && (ledger.code === LEDGER.travel || ledger.name.trim().toLowerCase() === 'travel');
  }

  /** A Travel expense needs its ticket or bill uploaded; for the others an upload is optional. */
  ticketRequired(): boolean {
    return this.lines.some(l => this.isTravel(l));
  }

  total(): number {
    return Math.round(this.lines.reduce((s, l) => s + (Number(l.amount) || 0), 0) * 100) / 100;
  }

  addLine(): void {
    this.lines = [...this.lines, newRow()];
  }

  removeLine(i: number): void {
    if (this.lines.length > 1) this.lines = this.lines.filter((_, x) => x !== i);
  }

  /** A new expense type is a ledger under Indirect Expenses; it goes on the first line without a type. */
  async newExpenseType(): Promise<void> {
    const answer = await Swal.fire({
      title: 'New expense type', input: 'text', inputPlaceholder: 'e.g. Courier', inputAttributes: { maxlength: '60' },
      showCancelButton: true, confirmButtonText: 'Add', inputValidator: v => (v.trim().length < 2 ? 'Enter the name.' : null),
    });
    if (!answer.isConfirmed) return;
    const ledger = await this.acc.addLedger({ name: String(answer.value).trim(), group: 'Indirect Expenses', openingBalance: 0 });
    if (typeof ledger === 'string') { this.error.set(ledger); return; }
    const empty = this.lines.find(l => !l.ledgerId);
    if (empty) empty.ledgerId = ledger.id;
    else this.lines = [...this.lines, newRow(ledger.id)];
  }

  /** The expense lines in use, or what is wrong with step 1. */
  private checkBill(): ExpenseLine[] | string {
    if (!this.date) return 'Choose the bill date.';
    if (!this.branch()) return 'Select a branch.';
    if (this.findingEmployee()) return 'Loading the employee. Try again in a moment.';
    if (!this.employee()) return this.employeeError() || 'Choose the employee.';
    // A line left completely empty is not used; a half-filled one is a mistake.
    const used = this.lines.filter(l => l.ledgerId || l.description.trim() || Number(l.amount));
    if (!used.length) return 'Enter at least one expense.';
    if (used.some(l => !l.ledgerId)) return 'Choose the expense type on every line.';
    for (const { travel: t } of used.filter(l => this.isTravel(l))) {
      const missing = !t.from.trim() ? 'where the journey started (From)' : !t.to.trim() ? 'the destination (To)' : !t.by ? 'Bus, Flight or Train (Travel by)' : !t.ticketNo.trim() ? 'the ticket no' : '';
      if (missing) return `Travel: enter ${missing}.`;
      if (t.from.trim().toLowerCase() === t.to.trim().toLowerCase()) return 'Travel: From and To cannot be the same place.';
    }
    const travelOf = (l: ExpenseRow) => (this.isTravel(l) ? { travel: { from: l.travel.from.trim(), to: l.travel.to.trim(), by: l.travel.by, ticketNo: l.travel.ticketNo.trim() } } : {});
    const lines = used.map(l => ({ ...travelOf(l), ledgerId: l.ledgerId, description: l.description.trim(), qty: 1, rate: Number(l.amount) || 0, amount: Number(l.amount) || 0 }));
    if (lines.some(l => l.amount <= 0)) return 'Enter the amount on every line.';
    return this.ticketRequired() && !this.bills().length ? 'Upload the ticket or bill for the Travel expense.' : lines;
  }

  next(): void {
    const lines = this.checkBill();
    this.error.set(typeof lines === 'string' ? lines : null);
    if (typeof lines !== 'string') this.step.set(2);
  }

  back(): void {
    this.error.set(null);
    this.step.set(1);
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    this.error.set(null);
    const lines = this.checkBill();
    const employee = this.employee();
    if (typeof lines === 'string' || !employee) { this.error.set(String(lines)); return; }
    const bank = this.bank();
    if (this.addingBank() && (bank === null || this.newBank.accountNo.trim())) { this.error.set('Save the new bank details first, or cancel them.'); return; }
    if (!bank) { this.error.set('Choose the bank details, or add them.'); return; }
    this.saving.set(true);
    const result = await this.acc.createExpense({ employeeId: employee.id, bankAccountId: bank.id, lines, bills: this.bills(), date: this.date, branch: this.branch() });
    this.saving.set(false);
    if (typeof result === 'string') this.error.set(result);
    else this.dialogRef.close(result);
  }

  close(): void {
    this.dialogRef.close();
  }
}
