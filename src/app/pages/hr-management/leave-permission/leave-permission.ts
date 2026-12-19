import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import Swal from 'sweetalert2';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { MatDialogModule } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { DetailCardData, QuickAction, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { LEAVE_QUOTA, LeaveType } from '../../../shared/models/hr.model';
import { displayDate, displayDateTime } from '../../../shared/utils/format.util';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { HrListBase } from '../hr-list-base';
import { LeaveForm } from './leave-form/leave-form';
import { LeaveReview } from './leave-review/leave-review';
import { NoticeForm } from './notice-form/notice-form';
import { NoticeReview } from './notice-review/notice-review';
import { hrSuccess } from '../hr-alert';

type View = 'Leave' | 'Permission' | 'Notice' | 'Balance';

const REQUEST_COLUMNS: TableColumn[] = [
  { key: 'requestNo', header: 'Request No', width: '9%' },
  { key: 'employee', header: 'Employee', width: '13%' },
  { key: 'branch', header: 'Branch', type: 'branch', width: '9%' },
  { key: 'type', header: 'Type', width: '10%' },
  { key: 'from', header: 'From', width: '8%' },
  { key: 'to', header: 'To', width: '8%' },
  { key: 'duration', header: 'Duration', width: '7%' },
  { key: 'reason', header: 'Reason', width: '12%' },
  { key: 'status', header: 'Status', type: 'badge', width: '7%' },
    { key: 'createdAt', header: 'Created At', width: '10%' },
  { key: 'actions', header: 'Action', type: 'quickActions', width: '7%', sortable: false },
];

const NOTICE_COLUMNS: TableColumn[] = [
  { key: 'requestNo', header: 'Request No', width: '8%' },
  { key: 'employee', header: 'Employee', width: '13%' },
  { key: 'branch', header: 'Branch', type: 'branch', width: '9%' },
  { key: 'type', header: 'Type', width: '8%' },
  { key: 'from', header: 'Notice Date', width: '9%' },
  { key: 'to', header: 'Last Working Day', width: '10%' },
  { key: 'duration', header: 'Notice Period', width: '7%' },
  { key: 'reason', header: 'Reason', width: '12%' },
  { key: 'status', header: 'Status', type: 'badge', width: '7%' },
    { key: 'createdAt', header: 'Created At', width: '10%' },
  { key: 'actions', header: 'Action', type: 'quickActions', width: '6%', sortable: false },
];

const BALANCE_COLUMNS: TableColumn[] = [
  { key: 'empCode', header: 'Emp Code', width: '9%' },
  { key: 'employee', header: 'Employee', width: '18%' },
  { key: 'branch', header: 'Branch', type: 'branch', width: '12%' },
  ...(Object.keys(LEAVE_QUOTA) as LeaveType[]).map(t => ({ key: t, header: t === 'Loss of Pay' ? 'LOP Used' : `${t} (bal / quota)`, width: '12%' })),
];

@Component({
  selector: 'app-leave-permission',
  standalone: true,
  imports: [CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, CanActionDirective],
  templateUrl: './leave-permission.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class LeavePermission extends HrListBase implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly noun = 'requests';
  readonly view = signal<View>('Leave');
  /** True while the leave requests / balances load: the table shows the logo loader. */
  readonly loading = signal(false);

  override filters = [
    { key: 'status', label: 'Status', options: ['Pending', 'Approved', 'Rejected'] },
    { key: 'source', label: 'Department', options: this.hr.departments },
    { key: 'branch', label: 'Branch', options: this.hr.branches, multiSelect: true },
  ];

  columns: TableColumn[] = REQUEST_COLUMNS;
  override sortActive = ''; // API order = updated_at desc: new / edited requests lead

  readonly stats = computed<DetailCardData[]>(() => {
    const list = this.hr.leaves();
    const notices = this.hr.resignations().filter(r => r.status === 'Pending').length;
    const today = new Date().toISOString().slice(0, 10);
    return [
      { label: 'Pending Approval', value: list.filter(l => l.status === 'Pending').length + notices, icon: 'bi-hourglass-split', iconVariant: 'orange' },
      { label: 'On Leave Today', value: list.filter(l => l.status === 'Approved' && l.kind === 'Leave' && l.fromDate <= today && l.toDate >= today).length, icon: 'bi-calendar2-x', iconVariant: 'blue' },
      { label: 'Permissions This Month', value: list.filter(l => l.kind === 'Permission' && l.status === 'Approved' && l.fromDate.startsWith(today.slice(0, 7))).length, icon: 'bi-clock', iconVariant: 'purple' },
      { label: 'Approved This Year', value: list.filter(l => l.status === 'Approved' && l.fromDate.startsWith(today.slice(0, 4))).length, icon: 'bi-check2-circle', iconVariant: 'green' },
    ];
  });

  ngOnInit(): void {
    // Row buttons follow Roles & Permissions, which are cached from login: re-read them so a newly ticked action shows without re-login.
    this.authService.refreshMenus();
    this.hr.loadBranches().subscribe(branches => {
      this.filters = this.filters.map(f => (f.key === 'branch' ? { ...f, options: branches.map(b => b.name) } : f));
    });
    this.hr.loadEmployees().subscribe({ error: () => undefined }); // the Apply form's employee list
    this.loading.set(true);
    forkJoin([
      this.hr.loadLeaves().pipe(catchError(err => { this.fail(err, 'Could not load leave requests'); return of(null); })),
      this.hr.loadLeaveBalances().pipe(catchError(() => of(null))),
      this.hr.loadResignations().pipe(catchError(() => of(null))),
    ]).pipe(finalize(() => this.loading.set(false))).subscribe(() => this.openFromLink());
    // A bell alert's Open button lands here with ?leave=<id> / ?notice=<id> (also while this page is already open).
    this.route.queryParamMap.subscribe(() => { if (this.hr.leaves().length || this.hr.resignations().length) this.openFromLink(); });
  }

  /** Opens the approve / reject dialog of the request a notification points at, then clears the link from the address. */
  private openFromLink(): void {
    const q = this.route.snapshot.queryParamMap;
    const leaveId = q.get('leave');
    const noticeId = q.get('notice');
    if (!leaveId && !noticeId) return;
    void this.router.navigate([], { queryParams: { leave: null, notice: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (noticeId) {
      this.setView('Notice');
      this.openDialog(NoticeReview, { id: noticeId }, '720px');
      return;
    }
    const leave = this.hr.leaves().find(l => l.id === leaveId);
    if (!leave) return;
    this.setView(leave.kind === 'Permission' ? 'Permission' : 'Leave');
    this.openDialog(LeaveReview, { id: leaveId! }, '720px');
  }

  private fail(err: any, title: string): void {
    Swal.fire({ icon: 'error', title, text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' });
  }

  setView(view: View): void {
    this.view.set(view);
    this.columns = view === 'Balance' ? BALANCE_COLUMNS : view === 'Notice' ? NOTICE_COLUMNS : REQUEST_COLUMNS;
    this.sortActive = view === 'Balance' ? 'empCode' : '';
    this.sortDirection = view === 'Balance' ? 'asc' : 'desc';
    this.currentPage = 1;
    this.refresh();
  }

  protected allRows(): TableRow[] {
    if (this.view() === 'Balance') {
      return this.hr.leaveBalanceRows().map(e => {
        const row: TableRow = { id: e.empId, empCode: e.empCode, employee: e.name, branch: e.branch, department: e.department, status: '' };
        for (const b of e.balances) {
          row[b.type] = b.quota ? `${b.balance} / ${b.quota}` : String(b.used);
          row[`__${b.type}`] = b.quota ? b.balance : b.used;
        }
        return row;
      });
    }

    if (this.view() === 'Notice') return this.noticeRows();

    const canApprove = this.hr.canApprove();
    return this.hr.leaves().filter(l => l.kind === this.view()).map(l => {
      const e = l.employee;
      const actions: QuickAction[] = [];
      const canReview = l.status === 'Pending' && canApprove;
      if (canReview) actions.push({ key: 'review', icon: 'bi-check2-square', label: 'Approve / Reject', variant: 'primary' });
      // read-only details for every other row (a row that can be reviewed opens the same dialog from the review button)
      else actions.push({ key: 'view', icon: 'bi-eye', label: 'View full details' });
      if (l.status === 'Pending') actions.push({ key: 'withdraw', icon: 'bi-trash3', label: 'Withdraw request', variant: 'danger' });
      const days = this.hr.leaveDays(l);
      return {
        id: l.id,
        requestNo: l.requestNo,
        employee: e?.name || '-',
        branch: e?.branch || '-',
        department: e?.department || '-',
        type: l.kind === 'Leave' ? `${l.leaveType}${l.halfDay ? ' (½)' : ''}` : 'Permission',
        from: l.kind === 'Leave' ? displayDate(l.fromDate) : `${displayDate(l.fromDate)} ${l.fromTime}`,
        __from: l.fromDate,
        to: l.kind === 'Leave' ? displayDate(l.toDate) : l.toTime ?? '-',
        __to: l.toDate,
        duration: l.kind === 'Leave' ? `${days} day${days === 1 ? '' : 's'}` : this.permissionHours(l.fromTime, l.toTime),
        __duration: days,
        reason: l.reviewRemarks ? `${l.reason} · HR: ${l.reviewRemarks}` : l.reason,
        status: l.status,
        createdAt: displayDateTime(l.appliedAt),
        __appliedAt: l.appliedAt,
        __createdAt: l.appliedAt,
        actions,
      };
    });
  }

  /** Notice (resignation) requests: approved by admin / super admin / HR, which puts the employee On Notice. */
  private noticeRows(): TableRow[] {
    const canReview = this.can('approve-notice');
    return this.hr.resignations().map(r => {
      const e = r.employee;
      const actions: QuickAction[] = [];
      // same buttons as leave: approve / reject opens the review dialog, everyone else reads the details; pending ones can be withdrawn
      // each button follows its own Roles & Permissions action: approve-notice, view-notice, withdraw-notice
      if (r.status === 'Pending' && canReview) actions.push({ key: 'review', icon: 'bi-check2-square', label: 'Approve / Reject', variant: 'primary', permission: 'approve-notice' });
      else actions.push({ key: 'view', icon: 'bi-eye', label: 'View full details', permission: 'view-notice' });
      if (r.status === 'Pending') actions.push({ key: 'withdraw', icon: 'bi-trash3', label: 'Withdraw request', variant: 'danger', permission: 'withdraw-notice' });
      const days = Math.max(0, Math.round((Date.parse(r.lastWorkingDay) - Date.parse(r.resignationDate)) / 86400000));
      return {
        id: r.id,
        requestNo: r.requestNo,
        employee: e?.name || '-',
        branch: e?.branch || '-',
        department: e?.department || '-',
        type: 'Notice',
        from: displayDate(r.resignationDate),
        __from: r.resignationDate,
        to: displayDate(r.lastWorkingDay),
        __to: r.lastWorkingDay,
        duration: `${days} day${days === 1 ? '' : 's'}`,
        __duration: days,
        reason: r.reviewRemarks ? `${r.reason} · ${r.reviewRemarks}` : r.reason,
        status: r.status,
        createdAt: displayDateTime(r.appliedAt), __createdAt: r.appliedAt ?? '',
        actions,
      };
    });
  }

  private permissionHours(from: string | null, to: string | null): string {
    if (!from || !to) return '-';
    const [fh, fm] = from.split(':').map(Number);
    const [th, tm] = to.split(':').map(Number);
    return `${((th * 60 + tm - fh * 60 - fm) / 60).toFixed(1)} h`;
  }

  apply(): void {
    if (this.view() === 'Notice') {
      this.openDialog(NoticeForm, {}, '560px');
      return;
    }
    this.openDialog(LeaveForm, { kind: this.view() === 'Permission' ? 'Permission' : 'Leave' }, '620px');
  }

  async onQuickAction(event: { row: TableRow; action: string }): Promise<void> {
    if (this.view() === 'Notice') {
      const id = String(event.row['id']);
      if (event.action === 'withdraw') {
        const ask = await Swal.fire({ icon: 'warning', title: `Withdraw ${event.row['requestNo']}?`, text: 'The notice is removed and cannot be reviewed any more.', showCancelButton: true, confirmButtonText: 'Withdraw', confirmButtonColor: '#d33' });
        if (!ask.isConfirmed) return;
        this.hr.withdrawResignation(id).subscribe({
          next: () => hrSuccess('Notice withdrawn'),
          error: err => this.fail(err, 'Could not withdraw the notice'),
        });
        return;
      }
      // review and view both open the full request: the decision buttons there follow the role
      this.openDialog(NoticeReview, { id }, '720px');
      return;
    }
    if (event.action === 'withdraw') {
      const ask = await Swal.fire({ icon: 'warning', title: `Withdraw ${event.row['requestNo']}?`, text: 'The request is removed and cannot be reviewed any more.', showCancelButton: true, confirmButtonText: 'Withdraw', confirmButtonColor: '#d33' });
      if (!ask.isConfirmed) return;
      this.hr.withdrawLeave(String(event.row['id'])).subscribe({
        next: () => hrSuccess('Request withdrawn'),
        error: err => this.fail(err, 'Could not withdraw the request'),
      });
      return;
    }
    // review and view both open the full request: the decision buttons there follow the role
    this.openDialog(LeaveReview, { id: String(event.row['id']) }, '720px');
  }
}
