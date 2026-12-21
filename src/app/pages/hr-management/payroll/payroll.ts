import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { Observable, finalize } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { MonthPicker } from '../../../shared/components/month-picker/month-picker';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { DetailCardData, QuickAction, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { downloadExcel } from '../../../shared/utils/export.util';
import { displayDateTime, inr, monthKey, monthLabel } from '../../../shared/utils/format.util';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { HrListBase } from '../hr-list-base';
import { PayslipView } from './payslip-view/payslip-view';
import { hrSuccess } from '../hr-alert';

@Component({
  selector: 'app-payroll',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, MonthPicker, CanActionDirective],
  templateUrl: './payroll.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Payroll extends HrListBase implements OnInit {
  private readonly authService = inject(AuthService);
  readonly loading = signal(false);
  protected readonly noun = 'payslips';
  readonly month = signal(monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)));
  readonly thisMonth = monthKey();
  /** Step-by-step payroll guide shown above the stats (open until the user hides it). */
  readonly showGuide = signal(true);
  readonly monthLabel = monthLabel;

  override filters = [
    { key: 'status', label: 'Status', options: ['Processed', 'Paid'] },
    { key: 'source', label: 'Department', options: this.hr.departments },
    { key: 'branch', label: 'Branch', options: this.hr.branches, multiSelect: true },
  ];

  columns: TableColumn[] = [
    { key: 'empCode', header: 'Emp Code', width: '7%' },
    { key: 'employee', header: 'Employee', width: '13%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '9%' },
    { key: 'days', header: 'Paid / Working', width: '8%' },
    { key: 'gross', header: 'Gross', width: '9%' },
    { key: 'bonus', header: 'Bonus', width: '7%' },
    { key: 'incentive', header: 'Incentive', width: '7%' },
    { key: 'lop', header: 'LOP', width: '7%' },
    { key: 'fine', header: 'Fine', width: '6%' },
    { key: 'deductions', header: 'Deductions', width: '8%' },
    { key: 'net', header: 'Net Pay', width: '9%' },
    { key: 'status', header: 'Status', type: 'badge', width: '7%' },
    { key: 'createdAt', header: 'Created At', width: '10%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '6%', sortable: false },
  ];

  override sortActive = ''; // API order = updated_at desc: new / edited rows lead

  readonly slips = computed(() => this.hr.payslips().filter(p => p.month === this.month()));
  readonly unpaid = computed(() => this.slips().filter(p => p.status === 'Processed'));

  readonly stats = computed<DetailCardData[]>(() => {
    const list = this.slips();
    const sum = (f: (p: (typeof list)[number]) => number) => list.reduce((s, p) => s + f(p), 0);
    return [
      { label: 'Employees Paid', value: `${list.filter(p => p.status === 'Paid').length} / ${list.length}`, icon: 'bi-people', iconVariant: 'primary' },
      { label: 'Gross Payroll', value: inr(sum(p => p.gross)), icon: 'bi-cash-stack', iconVariant: 'blue' },
      { label: 'Deductions (PF/ESI/PT/LOP)', value: inr(sum(p => p.totalDeductions)), icon: 'bi-dash-circle', iconVariant: 'orange' },
      { label: 'Net Payable', value: inr(sum(p => p.net)), icon: 'bi-wallet2', iconVariant: 'green' },
    ];
  });

  ngOnInit(): void {
    // Row buttons follow Roles & Permissions, which are cached from login: re-read them so a newly ticked action shows without re-login.
    this.authService.refreshMenus();
    this.hr.loadBranches().subscribe(branches => {
      this.filters = this.filters.map(f => (f.key === 'branch' ? { ...f, options: branches.map(b => b.name) } : f));
    });
    this.hr.loadEmployees().subscribe({ error: () => undefined }); // bank details for the transfer sheet
    this.load();
  }

  setMonth(value: string): void {
    if (!value || value === this.month()) return;
    this.month.set(value);
    this.load();
  }

  /** The month's payslips come with their employee (code, name, branch, department), so no employee list is needed. */
  private load(): void {
    this.loading.set(true);
    this.hr.loadPayslips(this.month()).pipe(finalize(() => this.loading.set(false))).subscribe({
      error: err => this.fail(err, 'Could not load payslips'),
    });
  }

  private fail(err: any, title: string): void {
    Swal.fire({ icon: 'error', title, text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' });
  }

  private act(source: Observable<number>, done: (n: number) => string): void {
    this.loading.set(true);
    source.pipe(finalize(() => this.loading.set(false))).subscribe({
      next: n => hrSuccess(done(n)),
      error: err => this.fail(err, 'Payroll action failed'),
    });
  }

  protected allRows(): TableRow[] {
    return this.slips().map(p => {
      const e = p.employee;
      const actions: QuickAction[] = [{ key: 'view', icon: 'bi-file-earmark-pdf-fill', label: 'View payslip', variant: 'primary' }];
      if (p.status === 'Processed') {
        actions.push({ key: 'adjust', icon: 'bi-pencil-square', label: 'Incentive / fine' });
        actions.push({ key: 'paid', icon: 'bi-check2-circle', label: 'Mark paid' });
      }
      return {
        id: p.id,
        empCode: e?.code || '-', __empCode: Number((e?.code ?? '').replace(/\D/g, '') || 0),
        employee: e?.name || '-',
        branch: e?.branch || '-',
        department: e?.department || '-',
        days: `${p.paidDays} / ${p.workingDays}`, __days: p.paidDays,
        gross: inr(p.gross), __gross: p.gross,
        bonus: inr(p.earnings.bonus), __bonus: p.earnings.bonus,
        incentive: p.earnings.incentive ? inr(p.earnings.incentive) : '-', __incentive: p.earnings.incentive,
        fine: p.deductions.fine ? inr(p.deductions.fine) : '-', __fine: p.deductions.fine,
        lop: p.lopDays ? `${inr(p.deductions.lop)} (${p.lopDays}d)` : '-', __lop: p.deductions.lop,
        deductions: inr(p.totalDeductions), __deductions: p.totalDeductions,
        net: inr(p.net), __net: p.net,
        status: p.status,
        createdAt: displayDateTime(p.createdAt), __createdAt: p.createdAt ?? '',
        actions,
      };
    });
  }

  async runPayroll(): Promise<void> {
    const paid = this.slips().filter(p => p.status === 'Paid').length;
    const ok = await Swal.fire({
      icon: 'question',
      title: `Run payroll for ${monthLabel(this.month())}?`,
      text: `Payslips are built from the monthly gross, attendance (absent / half day), approved Loss of Pay leave and released bonus. Incentive and fine you entered are kept.${paid ? ` ${paid} already-paid slip(s) are kept.` : ''}`,
      showCancelButton: true,
      confirmButtonText: 'Run payroll',
      confirmButtonColor: '#6C63FF',
    });
    if (!ok.isConfirmed) return;
    this.act(this.hr.runPayroll(this.month()), n => `${n} payslips processed`);
  }

  async markAllPaid(): Promise<void> {
    const list = this.unpaid();
    const ok = await Swal.fire({ icon: 'question', title: `Mark ${list.length} payslips as paid?`, text: `Net ${inr(list.reduce((s, p) => s + p.net, 0))} transferred to employee bank accounts.`, showCancelButton: true, confirmButtonText: 'Mark paid', confirmButtonColor: '#0f9d58' });
    if (ok.isConfirmed) this.act(this.hr.markPaid(list.map(p => p.id), this.month()), n => `${n} payslip(s) marked as paid`);
  }

  onQuickAction(event: { row: TableRow; action: string }): void {
    const id = String(event.row['id']);
    if (event.action === 'view') this.openDialog(PayslipView, { payslipId: id }, '820px');
    if (event.action === 'adjust') void this.adjust(id);
    if (event.action === 'paid') this.act(this.hr.markPaid([id], this.month()), () => 'Payslip marked as paid');
  }

  /** HR types the month's incentive (added to the salary) and fine (deducted); the slip is recalculated on the server. */
  private async adjust(id: string): Promise<void> {
    const slip = this.slips().find(p => p.id === id);
    if (!slip) return;
    const r = await Swal.fire({
      title: `Incentive / fine - ${slip.employee?.name ?? ''}`,
      html: `<div style="text-align:left;font-size:13px"><label for="adj-inc">Incentive (added to net pay)</label>
        <input id="adj-inc" type="number" min="0" class="swal2-input" style="margin:4px 0 12px;width:100%" value="${slip.earnings.incentive}">
        <label for="adj-fine">Fine (deducted from net pay)</label>
        <input id="adj-fine" type="number" min="0" class="swal2-input" style="margin:4px 0 0;width:100%" value="${slip.deductions.fine}"></div>`,
      showCancelButton: true,
      confirmButtonText: 'Save',
      confirmButtonColor: '#0870b8',
      preConfirm: () => {
        const inc = Number((document.getElementById('adj-inc') as HTMLInputElement).value || 0);
        const fine = Number((document.getElementById('adj-fine') as HTMLInputElement).value || 0);
        if (!(inc >= 0) || !(fine >= 0)) { Swal.showValidationMessage('Enter amounts of 0 or more.'); return false; }
        return { inc, fine };
      },
    });
    if (r.isConfirmed && r.value) this.act(this.hr.adjustPayslip(id, r.value.inc, r.value.fine, this.month()), () => 'Payslip updated');
  }

  /** Payroll register + bank transfer advice, two sheets. */
  exportExcel(): void {
    const slips = this.slips();
    const emp = (id: string) => this.hr.employee(id);
    const register = slips.map(p => ({
      code: p.employee?.code, name: p.employee?.name, branch: p.employee?.branch, department: p.employee?.department,
      working: p.workingDays, paid: p.paidDays, lopDays: p.lopDays, basic: p.earnings.basic, hra: p.earnings.hra, da: p.earnings.da, other: p.earnings.conveyance + p.earnings.special,
      incentive: p.earnings.incentive, bonus: p.earnings.bonus, gross: p.gross, pf: p.deductions.pf, esi: p.deductions.esi, pt: p.deductions.professionalTax,
      lop: p.deductions.lop, fine: p.deductions.fine, deductions: p.totalDeductions, net: p.net, status: p.status,
    }));
    const sum = (k: keyof (typeof register)[number]) => register.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    downloadExcel(`payroll-${this.month()}`, [
      {
        name: `Payroll ${this.month()}`,
        columns: [
          { header: 'Emp Code', key: 'code' }, { header: 'Name', key: 'name' }, { header: 'Branch', key: 'branch' }, { header: 'Department', key: 'department' },
          { header: 'Working Days', key: 'working' }, { header: 'Paid Days', key: 'paid' }, { header: 'LOP Days', key: 'lopDays' }, { header: 'Basic', key: 'basic' },
          { header: 'HRA', key: 'hra' }, { header: 'DA', key: 'da' }, { header: 'Other Allowance', key: 'other' }, { header: 'Incentive', key: 'incentive' }, { header: 'Bonus', key: 'bonus' },
          { header: 'Gross', key: 'gross' }, { header: 'PF', key: 'pf' }, { header: 'ESI', key: 'esi' }, { header: 'Prof. Tax', key: 'pt' }, { header: 'LOP', key: 'lop' }, { header: 'Fine', key: 'fine' },
          { header: 'Total Deductions', key: 'deductions' }, { header: 'Net Pay', key: 'net' }, { header: 'Status', key: 'status' },
        ],
        rows: register,
        totals: { code: 'TOTAL', basic: sum('basic'), hra: sum('hra'), da: sum('da'), other: sum('other'), incentive: sum('incentive'), bonus: sum('bonus'), gross: sum('gross'), pf: sum('pf'), esi: sum('esi'), pt: sum('pt'), lop: sum('lop'), fine: sum('fine'), deductions: sum('deductions'), net: sum('net') },
      },
      {
        name: 'Bank Transfer',
        columns: [{ header: 'Beneficiary', key: 'name' }, { header: 'Bank', key: 'bank' }, { header: 'Account No', key: 'account' }, { header: 'IFSC', key: 'ifsc' }, { header: 'Amount', key: 'net' }, { header: 'Narration', key: 'narration' }],
        rows: slips.map(p => ({ name: emp(p.empId)?.name, bank: emp(p.empId)?.bankName, account: emp(p.empId)?.accountNo, ifsc: emp(p.empId)?.ifsc, net: p.net, narration: `Salary ${monthLabel(p.month)}` })),
        totals: { name: 'TOTAL', net: sum('net') },
      },
    ]);
  }
}
