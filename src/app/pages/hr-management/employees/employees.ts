import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { MatDialogModule } from '@angular/material/dialog';
import { ToastService } from '../../../shared/common-services/toast.service';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { DetailCardData, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { salaryBreakup } from '../../../shared/models/hr.model';
import { downloadExcel, fileStamp } from '../../../shared/utils/export.util';
import { displayDate, displayDateTime, inr } from '../../../shared/utils/format.util';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { HrListBase } from '../hr-list-base';
import { EmployeeForm } from './employee-form/employee-form';
import { EmployeeProfile } from './employee-profile/employee-profile';

@Component({
  selector: 'app-employees',
  standalone: true,
  imports: [CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, CanActionDirective],
  templateUrl: './employees.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Employees extends HrListBase implements OnInit {
  private readonly toast = inject(ToastService);
  protected readonly noun = 'employees';

  override filters = [
    { key: 'status', label: 'Status', options: ['Active', 'Onboarding', 'On Notice', 'Exited'] },
    { key: 'source', label: 'Department', options: this.hr.departments },
    { key: 'branch', label: 'Branch', options: [] as string[], multiSelect: true },
  ];

  columns: TableColumn[] = [
    { key: 'empCode', header: 'Emp Code', width: '7%' },
    { key: 'name', header: 'Employee', type: 'lead', width: '13%' },
    { key: 'department', header: 'Department', width: '9%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '9%' },
    { key: 'phone', header: 'Mobile', width: '9%' },
    { key: 'joinDate', header: 'Joined', width: '8%' },
    { key: 'gross', header: 'Monthly Gross', width: '9%' },
    { key: 'ctc', header: 'Annual CTC', width: '9%' },
    { key: 'status', header: 'Status', type: 'badge', width: '7%' },
    { key: 'createdAt', header: 'Created At', width: '12%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '6%', sortable: false },
  ];

  override sortActive = ''; // API order = updated_at desc: new / edited rows lead

  readonly stats = computed<DetailCardData[]>(() => {
    const s = this.hr.employeeSummary();
    return [
      { label: 'Active Employees', value: s.active, icon: 'bi-people-fill', iconVariant: 'primary' },
      { label: 'Onboarding', value: s.onboarding, icon: 'bi-person-plus', iconVariant: 'blue' },
      { label: 'On Notice', value: s.on_notice, icon: 'bi-door-open', iconVariant: 'orange' },
      { label: 'Monthly Payroll', value: inr(s.monthly_payroll), icon: 'bi-currency-rupee', iconVariant: 'green' },
    ];
  });

  protected allRows(): TableRow[] {
    return this.hr.employees().map(e => {
      const b = salaryBreakup(e.salary);
      return {
        id: e.id,
        empCode: e.empCode,
        __empCode: Number(e.empCode.replace(/\D/g, '')),
        name: { name: e.name, subtitle: e.designation, photo: e.photo || undefined },
        __name: e.name,
        searchText: `${e.name} ${e.designation} ${e.email}`,
        department: e.department,
        branch: e.branch,
        phone: e.phone,
        joinDate: displayDate(e.joinDate),
        __joinDate: e.joinDate,
        createdAt: displayDateTime(e.createdAt), __createdAt: e.createdAt ?? '',
        gross: inr(b.gross), __gross: b.gross,
        ctc: inr(b.annualCtc), __ctc: b.annualCtc,
        status: e.status,
        actions: [
          // Onboarding rows only; the table shows it to roles ticked on "Mark Employee Active" (Roles & Permissions, HR by default).
          ...(e.status === 'Onboarding'
            ? [{ key: 'activate', icon: 'bi-person-check-fill', label: 'Mark Active', variant: 'primary' as const, permission: 'activate-employee' }]
            : []),
          { key: 'view', icon: 'bi-person-vcard-fill', label: 'Full details', variant: 'primary' },
          { key: 'edit', icon: 'bi-pencil-fill', label: 'Edit' },
          { key: 'delete', icon: 'bi-trash-fill', label: 'Delete', variant: 'danger' },
        ],
      };
    });
  }

  addEmployee(): void {
    this.openDialog(EmployeeForm, { employee: null }, '900px');
  }

  openProfile(row: TableRow): void {
    this.openDialog(EmployeeProfile, { empId: row['id'] }, '920px');
  }

  /** Table heartbeat loader while employees are fetched from the API. */
  readonly loading = signal(false);

  ngOnInit(): void {
    this.hr.loadBranches().subscribe(branches => {
      this.filters = this.filters.map(f => (f.key === 'branch' ? { ...f, options: branches.map(b => b.name) } : f));
    });
    this.loading.set(true);
    this.hr.loadEmployees().pipe(finalize(() => this.loading.set(false))).subscribe({
      error: (err: any) => this.toast.error(err?.error?.message || 'Failed to load employees. Please try again.'),
    });
  }

  onQuickAction(event: { row: TableRow; action: string }): void {
    if (event.action === 'view') this.openProfile(event.row);
    if (event.action === 'activate') void this.activateEmployee(event.row);
    if (event.action === 'edit') this.editEmployee(event.row);
    if (event.action === 'delete') void this.deleteEmployee(event.row);
  }

  private async activateEmployee(row: TableRow): Promise<void> {
    const name = (row['__name'] as string) || 'This employee';
    const esc = (v: unknown) => this.toast.escapeHtml(v);
    const details = `
      <div style="text-align:left;margin:4px auto 0;max-width:340px;font-size:14px;line-height:1.5">
        <div style="padding:10px 12px;border:1px solid #e2e8e5;border-radius:10px;background:#f8fafb;margin-bottom:12px">
          <div style="font-weight:600;color:#163b35">${esc(name)}</div>
          <div style="color:#64748b;font-size:12.5px">${esc(row['empCode'])} · ${esc(row['department'])} · ${esc(row['branch'])}</div>
        </div>
        <div style="color:#475569;margin-bottom:4px">Marking Active will:</div>
        <ul style="margin:0;padding-left:18px;color:#475569">
          <li>complete the onboarding checklist</li>
          <li>change the status from <b>Onboarding</b> to <b>Active</b></li>
          <li>include them in attendance, leave and payroll</li>
        </ul>
      </div>`;
    if (!(await this.toast.confirmAction('Activate this employee?', details, 'Yes, mark Active'))) return;

    this.hr.activateEmployee(String(row['id'])).subscribe({
      next: () => this.toast.success(`${name} is now Active`),
      error: (err: any) => this.toast.error(err?.error?.message || 'Failed to change status. Please try again.'),
    });
  }

  private editEmployee(row: TableRow): void {
    this.openDialog(EmployeeForm, { employee: this.hr.employee(String(row['id'])) }, '900px');
  }

  private async deleteEmployee(row: TableRow): Promise<void> {
    const name = (row['__name'] as string) || 'This employee';
    if (!(await this.toast.confirm('Delete this employee?', `${name} will be removed from HR records.`))) return;

    this.hr.deleteEmployee(String(row['id'])).subscribe({
      next: () => this.toast.success('Employee deleted successfully'),
      error: (err: any) => this.toast.error(err?.error?.message || 'Failed to delete employee. Please try again.'),
    });
  }

  exportExcel(): void {
    const rows = this.filteredRows.map(r => this.hr.employee(String(r['id']))!).map(e => {
      const b = salaryBreakup(e.salary);
      return {
        code: e.empCode, name: e.name, designation: e.designation, department: e.department, branch: e.branch, phone: e.phone, email: e.email,
        joinDate: e.joinDate, type: e.employmentType, pan: e.pan, uan: e.uan, bank: e.bankName, account: e.accountNo, ifsc: e.ifsc,
        basic: e.salary.basic, hra: e.salary.hra, conveyance: e.salary.conveyance, special: e.salary.special, gross: b.gross, net: b.net, ctc: b.annualCtc, status: e.status,
      };
    });
    downloadExcel(`employees-${fileStamp()}`, [{
      name: 'Employees',
      columns: [
        { header: 'Emp Code', key: 'code' }, { header: 'Name', key: 'name' }, { header: 'Designation', key: 'designation' }, { header: 'Department', key: 'department' },
        { header: 'Branch', key: 'branch' }, { header: 'Mobile', key: 'phone' }, { header: 'Email', key: 'email' }, { header: 'Joining Date', key: 'joinDate' },
        { header: 'Type', key: 'type' }, { header: 'PAN', key: 'pan' }, { header: 'UAN', key: 'uan' }, { header: 'Bank', key: 'bank' }, { header: 'Account No', key: 'account' },
        { header: 'IFSC', key: 'ifsc' }, { header: 'Basic', key: 'basic' }, { header: 'HRA', key: 'hra' }, { header: 'Conveyance', key: 'conveyance' },
        { header: 'Special', key: 'special' }, { header: 'Gross', key: 'gross' }, { header: 'Net', key: 'net' }, { header: 'Annual CTC', key: 'ctc' }, { header: 'Status', key: 'status' },
      ],
      rows,
    }]);
  }
}
