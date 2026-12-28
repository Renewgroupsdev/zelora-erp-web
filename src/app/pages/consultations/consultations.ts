import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { Sort, SortDirection } from '@angular/material/sort';
import { CommonDetailCard } from '../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../shared/components/common-table-card/common-table-card';
import { AutoModuleTabs } from '../../shared/components/module-tabs/auto-module-tabs';
import {
  CommonFilterState,
  DetailCardData,
  FilterOption,
  QuickAction,
  TableColumn,
  TablePageChangeEvent,
  TableRow,
} from '../../shared/models/common-components.model';
import { BranchOptionsService } from '../../shared/common-services/branch-options.service';
import { ToastService } from '../../shared/common-services/toast.service';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { AuthService } from '../../core/auth/auth.service';
import { TelephonyService } from '../../core/telephony/telephony.service';
import { FlowAppointmentRecord, inr, statusLabel, visitDoneLabel, treatmentNames } from '../../shared/models/appointment-flow.model';
import { AppointmentWizard } from '../appointment-page/appointment-wizard/appointment-wizard';
import { NillCardView } from './nill-card-view/nill-card-view';
import { displayDateTime } from '../../shared/utils/format.util';
import { liveRefresh } from '../../shared/common-services/live-refresh';

/** The customer did not take the treatment: only a paid (or free) consultation happened. */
const CONSULTATION_ONLY = 'Consultation Only';
const LISTED_STATUSES: string[] = [CONSULTATION_ONLY];

/**
 * Lead Management -> Nill Card. Lists only the Consultation Only appointments: the consultation fee was paid, or the
 * consultation was free, and no treatment was taken. Each row can be viewed (last visit, fee, treatment suggested);
 * when the customer comes back for the treatment, "Start treatment" reopens the consultation at its Payment step, and
 * the usual payment -> terms -> invoice -> customer conversion takes it from there.
 */
@Component({
  selector: 'app-consultations',
  standalone: true,
  imports: [AutoModuleTabs, CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard],
  templateUrl: './consultations.html',
  styleUrl: './consultations.scss',
})
export class Consultations implements OnInit {
  private readonly liveRefresh = liveRefresh(['appointments'], () => this.loadConsultations(true));
  private readonly branchOptions = inject(BranchOptionsService);
  private readonly auth = inject(AuthService);
  private readonly telephony = inject(TelephonyService);
  constructor(private dialog: MatDialog, private toast: ToastService, private api: ApiDataService) { }

  filters: FilterOption[] = [
    { key: 'branch', label: 'Branch', multiSelect: true, options: [] },
    { key: 'date', label: 'Date' },
  ];
  filterState: CommonFilterState = { status: null, source: null, branch: [], telecaller: null, dateFrom: null, dateTo: null };

  columns: TableColumn[] = [
    { key: 'lead', header: 'Customer', type: 'lead' },
    { key: 'contact', header: 'Contact', type: 'text' },
    { key: 'source', header: 'Source', type: 'text' },
    { key: 'service', header: 'Treatment', type: 'text' },
    { key: 'branch', header: 'Branch', type: 'branch' },
    { key: 'schedule', header: 'Last visit', type: 'text' },
    { key: 'status', header: 'Status', type: 'badge' },
    { key: 'total', header: 'Amount', type: 'text', width: '100px' },
    { key: 'paymentStatus', header: 'Payment', type: 'badge', width: '90px' },
    { key: 'created_at', header: 'Created At', type: 'text', width: '10%' },
    { key: 'actions', header: 'Actions', type: 'quickActions', sortable: false, width: '170px' },
  ];

  readonly pageSizeOptions = [10, 30, 50, 100];

  appointments: FlowAppointmentRecord[] = [];
  rows: TableRow[] = [];
  loading = false;
  currentPage = 1;
  pageSize = 10;
  totalRecords = 0;
  sortActive = '';
  sortDirection: SortDirection = 'asc';
  private searchTerm = '';

  ngOnInit(): void {
    this.branchOptions.load().subscribe(list => {
      const names = list.map(b => b.name);
      this.filters = this.filters.map(f => (f.key === 'branch' ? { ...f, options: names } : f));
    });
    this.loadConsultations();
  }

  can(action: string): boolean {
    return this.auth.hasActionAccess(action);
  }

  /** Asks the API for the listed statuses only; date and search are filtered by the API, branch and status here. */
  loadConsultations(quiet = false): void {
    if (!quiet) this.loading = true;
    const params = new URLSearchParams({ per_page: '500' });
    LISTED_STATUSES.forEach(s => params.append('status[]', s));
    if (this.filterState.dateFrom) params.set('date_from', this.filterState.dateFrom);
    if (this.filterState.dateTo) params.set('date_to', this.filterState.dateTo);
    if (this.searchTerm) params.set('search', this.searchTerm);

    this.api.GET(`${ApiRoutesConstants.APPOINTMENT_FLOW}?${params}`).subscribe({
      next: (res: any) => {
        const list: FlowAppointmentRecord[] = res?.data?.data ?? [];
        this.appointments = list.filter(a => LISTED_STATUSES.includes(a.status));
        this.loading = false;
        this.refreshRows();
      },
      error: (err: any) => {
        this.loading = false;
        this.toast.error(err?.error?.message || 'Could not load consultations.');
      },
    });
  }

  // ---------------------------------------------------------------- stats

  get stats(): DetailCardData[] {
    const today = this.toIso(new Date());
    const free = this.appointments.filter(a => this.isFree(a));
    const paid = this.appointments.filter(a => !this.isFree(a));
    const fees = paid.reduce((sum, a) => sum + Number(a.consultation_fee || 0), 0);
    return [
      { label: 'Consultation Only', value: this.appointments.length, trendText: 'Treatment not taken', trendDirection: 'neutral', icon: 'bi-person-check', iconVariant: 'primary' },
      { label: 'Paid Consultations', value: paid.length, trendText: 'Fee collected', trendDirection: 'neutral', icon: 'bi-cash-coin', iconVariant: 'green' },
      { label: 'Free Consultations', value: free.length, trendText: 'No fee', trendDirection: 'neutral', icon: 'bi-gift', iconVariant: 'orange' },
      { label: 'Consultation Fees', value: inr(fees), trendText: 'Collected', trendDirection: 'neutral', icon: 'bi-wallet2', iconVariant: 'blue' },
      { label: "Today's Visits", value: this.appointments.filter(a => a.appointment_date === today).length, trendText: 'On this list', trendDirection: 'neutral', icon: 'bi-calendar-check', iconVariant: 'primary' },
    ];
  }

  // ---------------------------------------------------------------- table

  onSearch(term: string): void {
    this.searchTerm = term.trim();
    this.currentPage = 1;
    this.loadConsultations();
  }

  onFilterClick(_key: string): void { }

  onFiltersChange(filters: CommonFilterState): void {
    this.filterState = { ...filters, branch: [...filters.branch] };
    this.currentPage = 1;
    this.loadConsultations();
  }

  get recordCountText(): string {
    return `${this.totalRecords.toLocaleString()} records`;
  }

  get pageInfoText(): string {
    if (!this.totalRecords) return 'Showing 0 consultations';
    const start = (this.currentPage - 1) * this.pageSize + 1;
    const end = Math.min(this.currentPage * this.pageSize, this.totalRecords);
    return `Showing ${start}-${end} of ${this.totalRecords.toLocaleString()} consultations`;
  }

  onPageChange(event: TablePageChangeEvent): void {
    this.currentPage = event.page;
    this.pageSize = event.pageSize;
    this.refreshRows();
  }

  onSortChange(sort: Sort): void {
    this.sortActive = sort.active;
    this.sortDirection = sort.direction || 'asc';
    this.currentPage = 1;
    this.refreshRows();
  }

  onQuickAction({ row, action }: { row: TableRow; action: string }): void {
    const appt = this.appointments.find(a => a.id === Number(row['id']));
    if (!appt) return;
    if (action === 'wizard') this.openWizard(appt);
    if (action === 'view') this.openView(appt);
    if (action === 'call') this.callCustomer(appt);
  }

  /** Dials over the telephony backend (same flow as Follow-Ups): the dock shows the live call, then asks for the outcome. */
  private callCustomer(appt: FlowAppointmentRecord): void {
    const phone = String(appt.mobile_no ?? '').trim();
    if (!phone) {
      this.toast.error('This customer has no phone number on file.');
      return;
    }
    if (this.telephony.onCall()) {
      this.toast.warning('You are already on a call.');
      return;
    }
    // appointment_id: the API turns this walk-in into a lead, so the call shows their history and can book follow-ups.
    this.telephony.dial({ phone_number: phone, appointment_id: appt.id }).subscribe({
      error: (err: any) => this.toast.error(err?.error?.message || 'Unable to start the call.'),
    });
  }

  /** Free consultation: nothing was charged (fee 0). */
  private isFree(a: FlowAppointmentRecord): boolean {
    return a.status === CONSULTATION_ONLY && Number(a.consultation_fee || 0) === 0;
  }

  /** Consultation Only: read-only view (last visit, fee paid, basic details, the treatment suggested). */
  openView(appt: FlowAppointmentRecord): void {
    this.dialog.open(NillCardView, {
      width: '760px', maxWidth: 'calc(100vw - 24px)', maxHeight: '94vh', autoFocus: false,
      panelClass: 'appointment-wizard-dialog', data: { appointmentId: appt.id },
    });
  }

  /** Reopens the consultation form where the user left off (payment step). */
  openWizard(appt: FlowAppointmentRecord): void {
    if (!this.can('continue-consultation-form')) return void this.toast.warning('Your role cannot open the consultation form.');
    this.dialog.open(AppointmentWizard, {
      width: '880px', maxWidth: 'calc(100vw - 24px)', maxHeight: '94vh', autoFocus: false, disableClose: true,
      panelClass: 'appointment-wizard-dialog', data: { appointmentId: appt.id },
    }).afterClosed().subscribe((changed: boolean) => {
      if (changed) this.loadConsultations(); // payment saved -> it leaves this list
    });
  }

  private toIso(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private displayDate(iso: string): string {
    const date = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(date.getTime())) return iso;
    return `${String(date.getDate()).padStart(2, '0')}-${date.toLocaleString('en-US', { month: 'short' })}-${date.getFullYear()}`;
  }

  private displayTime(time: string | null | undefined): string {
    if (!time) return '';
    const [hh, mm] = time.split(':').map(Number);
    if (Number.isNaN(hh)) return time;
    return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`;
  }

  private mapRow(a: FlowAppointmentRecord): TableRow {
    const feeOnly = a.status === CONSULTATION_ONLY;
    const free = this.isFree(a);
    const actions: QuickAction[] = feeOnly
      ? [
          { key: 'call', icon: 'bi-telephone-outbound', label: 'Call Customer', variant: 'primary', permission: 'call-nill-card-lead' },
          { key: 'view', icon: 'bi-eye', label: 'View', variant: 'default' },
        ]
      : this.can('continue-consultation-form')
        ? [{ key: 'wizard', icon: 'bi-clipboard2-pulse', label: 'Consultation form', variant: 'primary' }]
        : [];
    return {
      id: a.id,
      lead: { name: a.name, subtitle: a.customer?.customer_code ?? `AP-${String(a.id).padStart(5, '0')}` },
      contact: a.mobile_no,
      source: a.source_name || '-',
      service: treatmentNames(a) ?? (a.category ? `${a.category} consultation` : 'Consultation'),
      branch: a.branch_name ?? a.branch?.name ?? '',
      schedule: `${this.displayDate(a.appointment_date)}, ${this.displayTime(a.appointment_time)}`,
      scheduleSort: `${a.appointment_date} ${a.appointment_time ?? ''}`,
      status: feeOnly ? visitDoneLabel(a.type) : statusLabel(a.status),
      // Consultation Only: the fee collected (the treatment quoted is in the view).
      total: free ? 'Free' : feeOnly ? inr(a.consultation_fee) : Number(a.total_amount) ? inr(a.total_amount) : '-',
      totalSort: feeOnly ? Number(a.consultation_fee) : Number(a.total_amount),
      paymentStatus: free ? 'Free consultation' : feeOnly ? 'Consultation fee' : a.payment_status ?? 'Pending',
      created_at: displayDateTime(a.created_at),
      createdSort: a.created_at ?? '',
      actions,
    };
  }

  private refreshRows(): void {
    const branches = this.filterState.branch;
    const filtered = this.appointments.filter(a => !branches.length || branches.includes(a.branch_name ?? a.branch?.name ?? ''));
    const dir = this.sortDirection === 'desc' ? -1 : 1;
    const key = this.sortActive === 'schedule' ? 'scheduleSort' : this.sortActive === 'total' ? 'totalSort' : this.sortActive === 'created_at' ? 'createdSort' : this.sortActive;
    const value = (row: TableRow) => {
      const v = row[key];
      if (key === 'lead') return String((v as any)?.name ?? '').toLowerCase();
      return typeof v === 'number' ? v : String(v ?? '').toLowerCase();
    };
    const mapped = filtered.map(a => this.mapRow(a));
    const sorted = !this.sortActive ? mapped : mapped.sort((l, r) => (value(l) < value(r) ? -dir : value(l) > value(r) ? dir : 0));

    this.totalRecords = sorted.length;
    const totalPages = Math.max(1, Math.ceil(this.totalRecords / this.pageSize));
    if (this.currentPage > totalPages) this.currentPage = totalPages;
    const start = (this.currentPage - 1) * this.pageSize;
    this.rows = sorted.slice(start, start + this.pageSize);
  }
}
