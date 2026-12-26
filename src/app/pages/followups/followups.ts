import { CommonModule } from '@angular/common';
import { Component, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { downloadExcel, escapeHtml, fileStamp, printDocument, saveBlob } from '../../shared/utils/export.util';
import { BranchOptionsService } from '../../shared/common-services/branch-options.service';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { Sort, SortDirection } from '@angular/material/sort';
import { CommonDetailCard } from '../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../shared/components/common-table-card/common-table-card';
import {
  CallerAvatar,
  CallerLogEntry,
  DetailCardData,
  ExportFormat,
  FilterOption,
  LeadCell,
  QuickAction,
  TableColumn,
  TablePageChangeEvent,
  TableRow,
  CommonFilterState,
} from '../../shared/models/common-components.model';
import { ToastService } from '../../shared/common-services/toast.service';
import { Router } from '@angular/router';
import { AddLeadForm } from '../lead-management/add-lead-form/add-lead-form';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { debounceTime, filter } from 'rxjs/operators';
import { FlowLead, FollowUpEntry } from '../../shared/common-services/crm-flow.service';
import { LeadProfileDialog, LeadProfileDialogResult } from '../../shared/components/lead-profile-dialog/lead-profile-dialog';
import { TelephonyService } from '../../core/telephony/telephony.service';
import { FollowUpLead, FollowUpSummary, NillCardVisit } from '../../core/telephony/telephony.models';
import { displayDate, displayDateTime, inr, to12Hour } from '../../shared/utils/format.util';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { AuthService } from '../../core/auth/auth.service';
import { AutoModuleTabs } from '../../shared/components/module-tabs/auto-module-tabs';
import { openLeadView } from '../../shared/components/lead-dialogs/lead-view-dialog';
import { openAssignCaller } from '../../shared/components/lead-dialogs/assign-caller-dialog';
import { liveRefresh } from '../../shared/common-services/live-refresh';

/** While the WebSocket is down, the list re-reads this often so call locks still show. */
const FALLBACK_REFRESH_MS = 20_000;

const QUICK_ACTIONS: QuickAction[] = [
  { key: 'call', icon: 'bi-telephone-outbound', label: 'Call Lead', variant: 'primary', permission: 'call-follow-up-lead' },
  { key: 'view', icon: 'bi-eye', label: 'View Lead', variant: 'default', keepOnLock: true },
  // Edit the lead's details in a pop-up (same form as Lead Management); its own Roles & Permissions action in the Follow-up module.
  { key: 'edit', icon: 'bi-pencil-square', label: 'Edit Lead', variant: 'default', permission: 'edit-follow-up-lead', keepOnLock: true },
  { key: 'appointment', icon: 'bi-calendar2-check', label: 'Book Appointment', variant: 'default', permission: 'book-follow-up-appointment' },
  // Hand the lead to another telecaller (e.g. the assigned one is absent today). Super Admin / Admin / Branch Manager by default.
  { key: 'reassign', icon: 'bi-person-gear', label: 'Reassign Caller', variant: 'default', permission: 'reassign-follow-up-caller', keepOnLock: true },
];

@Component({
  selector: 'app-followups',
  standalone: true,
  imports: [AutoModuleTabs, CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard],
  templateUrl: './followups.html',
  styleUrl: './followups.scss',
})
export class Followups implements OnInit, OnDestroy {
  private readonly liveRefresh = liveRefresh(['follow_ups'], () => this.loadFollowUps(true));
  private readonly branchOptions = inject(BranchOptionsService);

  constructor(
    private dialog: MatDialog,
    private toast: ToastService,
    private router: Router,
    private telephony: TelephonyService,
    private apiDataService: ApiDataService,
    private auth: AuthService,
  ) {
    // A call outcome (follow-up / callback / appointment) changes this list, so reload it when one is saved.
    this.telephony.outcomeSaved$.pipe(takeUntilDestroyed()).subscribe(() => this.loadFollowUps());
    // A lead assigned / reassigned to me, one whose outcome moved it here, or a call started / ended on a lead
    // (it greys out for everyone else): reload live, quietly. Without the socket, a slow poll does the same.
    this.telephony.leadChanged$.pipe(debounceTime(600), takeUntilDestroyed()).subscribe(() => this.loadFollowUps(true));
    interval(FALLBACK_REFRESH_MS)
      .pipe(filter(() => !this.telephony.socketLive() && document.visibilityState === 'visible' && !this.loading), takeUntilDestroyed())
      .subscribe(() => this.loadFollowUps(true));
  }


  stats: DetailCardData[] = [
    { label: 'Total Leads', value: 0, trendText: 'In your follow-up queue', trendDirection: 'neutral', icon: 'bi-person-lines-fill', iconVariant: 'primary' },
    { label: 'Total Follow-Ups', value: 0, trendText: 'Across all telecallers', trendDirection: 'neutral', icon: 'bi-arrow-repeat', iconVariant: 'blue' },
    { label: 'Due Today', value: 0, trendText: 'Needs attention', trendDirection: 'neutral', icon: 'bi-alarm', iconVariant: 'orange' },
    { label: 'Completed', value: 0, trendText: 'Converted to customers', trendDirection: 'neutral', icon: 'bi-check-circle', iconVariant: 'green' },
    { label: 'Appointment', value: 0, trendText: 'Appointments booked', trendDirection: 'neutral', icon: 'bi-calendar-check', iconVariant: 'purple' },
  ];

  /** Cards come from the follow-up list response itself (summary), counted by the API - no separate call, no made-up numbers. */
  private updateStats(s: FollowUpSummary | null): void {
    if (!s) return;
    const values = [s.total_leads, s.total_follow_ups, s.due_today, s.completed, s.appointments];
    this.stats = this.stats.map((stat, i) => ({ ...stat, value: values[i] }));
  }

  filters: FilterOption[] = [
    { key: 'status', label: 'Status', options: ['Follow-Ups', 'Cool-Follow-Ups', 'Hot-Leads', 'Schedule', 'Customer'] },
    { key: 'source', label: 'Source', options: [] },
    { key: 'branch', label: 'Branch', multiSelect: true, options: [] },
    { key: 'telecaller', label: 'Telecaller', options: [] },
    { key: 'date', label: 'Date' },
  ];

  filterState: CommonFilterState = {
    status: null,
    source: null,
    branch: [],
    telecaller: null,
    dateFrom: null,
    dateTo: null,
    type: null,
  };

  /** `follow_ups.type` (0/1/2) -> the label shown/filtered on in this table. */
  private readonly FOLLOW_UP_TYPE_LABELS = ['General', 'Cool', 'Hot'];

  /** Tabs above the table, one per Status badge; '' is every lead. */
  readonly statusTabs = [
    { value: '', label: 'All', icon: 'bi-grid' },
    { value: 'General', label: 'General', icon: 'bi-chat-dots' },
    { value: 'Cool', label: 'Cool', icon: 'bi-snow' },
    { value: 'Hot', label: 'Hot', icon: 'bi-fire' },
  ];
  activeTab = '';
  tabCounts: Record<string, number> = { '': 0, General: 0, Cool: 0, Hot: 0 };

  selectTab(tab: string): void {
    this.activeTab = tab;
    this.currentPage = 1;
    this.refreshRows();
  }

  columns: TableColumn[] = [
    { key: 'lead', header: 'Name', type: 'lead', width: '11%' },
    { key: 'contact', header: 'Contact', type: 'text', width: '8%' },
    { key: 'gender', header: 'Gender', type: 'text', width: '5%' },
    { key: 'source', header: 'Source', type: 'text', width: '7%' },
    { key: 'service_category', header: 'Service Category', type: 'text', width: '9%' },
    { key: 'telecaller', header: 'Telecaller Assigned', type: 'avatarGroup', sortable: false, width: '8%' },
    { key: 'service_request', header: 'Service Request', type: 'text', width: '8%' },
    { key: 'followup_count', header: 'Follow-Up Count', type: 'text', width: '5%' },
    { key: 'follow_up_date', header: 'Follow-Up Date', type: 'text', width: '8%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '8%' },
    { key: 'call_notes', header: 'Call Notes', type: 'text', width: '14%', minWidth: 220 },
    { key: 'created_at', header: 'Created At', type: 'text', width: '8%' },
    { key: 'action', header: 'Action', type: 'quickActions', sortable: false, width: '8%' },
  ];

  readonly pageSizeOptions = [10, 30, 50, 100];

  allRows: TableRow[] = [];

  rows: TableRow[] = [];
  loading = false;
  currentPage = 1;
  pageSize = 10;
  totalRecords = 0;
  /** 'priority' is not a column: it puts the calls due soonest first (red, then orange, then the rest by time). */
  sortActive = 'updated_at';
  sortDirection: SortDirection = 'desc';
  private searchTerm = '';

  /** Real lead_status name -> id, so the Status filter can be sent server-side as `status_id`. */
  private statusIdByName = new Map<string, number>();

  /** Source / Branch / Telecaller filter options come from the API instead of a fixed list. */
  private loadFilterOptions(): void {
    const setOptions = (key: string, names: string[]) =>
      (this.filters = this.filters.map(f => (f.key === key ? { ...f, options: [...new Set(names.filter(Boolean))] } : f)));

    this.apiDataService.GET(`${ApiRoutesConstants.Source_List_Options}?per_page=100`).subscribe({
      next: (res: any) => setOptions('source', (res?.data?.data ?? res?.data ?? []).map((s: any) => s?.source_name)),
      error: () => undefined,
    });
    this.branchOptions.load().subscribe(list => setOptions('branch', list.map(b => b.name)));
    this.telephony.telecallers().subscribe({
      next: rows => setOptions('telecaller', rows.map(r => r.name)),
      error: () => undefined,
    });
  }

  ngOnInit(): void {
    // List first: the API serves requests one after another, so the table shouldn't queue
    // behind the filter-option calls.
    this.loadFollowUps();
    this.loadFilterOptions();
    this.loadStatusOptions();

  }

  ngOnDestroy(): void {
    // nothing to release: the call-back reminder is app-wide (FollowUpReminderService)
  }

  /** Used only by the 'priority' sort: urgent = due in 5 minutes or less (or overdue), soon = due within 30 minutes. Rows are not coloured. */
  private urgencyOf(value: unknown): '' | 'soon' | 'urgent' {
    const at = value ? new Date(String(value)).getTime() : NaN;
    if (Number.isNaN(at)) return '';
    const minutes = (at - Date.now()) / 60_000;
    return minutes <= 5 ? 'urgent' : minutes <= 30 ? 'soon' : '';
  }

  /** Loads the real lead_status names (Follow-Ups, Cool-Follow-Ups, Hot-Leads, ...) for the
   *  Status filter, same fix as Lead Management's - the options used to be made up and never
   *  matched a real row. */
  private loadStatusOptions(): void {
    this.apiDataService.GET(`${ApiRoutesConstants.Status_List_Options}?per_page=100`).subscribe({
      next: (res: any) => {
        const list: any[] = res?.data?.data ?? [];
        this.statusIdByName = new Map(list.filter(s => s?.name).map(s => [s.name, Number(s.id)]));
        const names = list.map(s => s?.name).filter((name: unknown): name is string => !!name);

        if (names.length) {
          this.filters = this.filters.map(f => (f.key === 'status' ? { ...f, options: names } : f));
        }
      },
      error: () => undefined,
    });
  }

  /** Loads leads with an open or past follow-up from the backend, scoped there to what the
   *  logged-in user may see (a telecaller only gets their own assigned leads via `assigned_to`).
   *  Search, status and follow-up type are sent as query params so the backend does the
   *  filtering. Each row already carries its recent call history, so the second call onward
   *  shows the previous outcome without another round trip. */
  /** `quiet` (live refresh): keeps the rows on screen instead of showing the loader. */
  private loadFollowUps(quiet = false): void {
    this.loading = !quiet;

    const statusId = this.filterState.status ? this.statusIdByName.get(this.filterState.status) : undefined;

    this.telephony.followupQueue({
      per_page: 200,
      search: this.searchTerm || undefined,
      status_id: statusId,
    }).subscribe({
      next: ({ leads, summary }) => {
        const rows = leads.map((lead) => this.leadToRow(lead));
        this.allRows = rows;
        this.updateStats(summary);
        this.refreshRows();
      },
      error: (err: any) => {
        this.loading = false;
        this.toast.error(err?.error?.message || 'Could not load follow-ups.');
      },
    });
  }

  /** Nill Card visit of each listed lead (by lead id), for the View Lead consultation section. */
  private readonly nillVisits = new Map<number, NillCardVisit>();

  private leadToRow(lead: FollowUpLead): TableRow {
    if (lead.nill_card) this.nillVisits.set(lead.id, lead.nill_card);
    else this.nillVisits.delete(lead.id);
    const callers: CallerAvatar[] = lead.assigned_to_name
      ? [{ name: lead.assigned_to_name, empNo: lead.assigned_to_emp_code ?? '', image: lead.assigned_to_photo ?? undefined }]
      : [];

    const callLog: CallerLogEntry[] = (lead.caller_histories ?? []).map((history) => ({
      telecallerName: history.telecaller?.name ?? lead.assigned_to_name ?? 'Unknown',
      empNo: history.telecaller?.emp_code ?? '',
      dateTime: this.formatDateTime(this.scheduledAt(history.notes) ?? history.created_at),
      notes: history.notes ?? '',
    }));

    return {
      id: lead.id,
      updated_at: lead.updated_at ?? '',
      // A Nill Card person (a walk-in with a Consultation Only visit) is badged here and shows the visit in View Lead.
      lead: { name: lead.name, subtitle: `LD-${String(lead.id).padStart(5, '0')}`, badge: lead.nill_card ? 'Nill Card' : undefined },
      contact: lead.mobile_no,
      gender: lead.gender ?? '',
      source: lead.source_name ?? '',
      service_category: lead.service_category_name ?? '',
      service_request: lead.service_request_name ?? '',
      followup_count: lead.follow_ups_count,
      follow_up_at: lead.next_follow_up_at ?? '',
      follow_up_date: lead.next_follow_up_at
        ? this.formatDateTime(lead.next_follow_up_at)
        : (callLog.length ? callLog[callLog.length - 1].dateTime : ''),
      branch: lead.branch_name ?? '',
      created_at: displayDateTime(lead.created_at),
      __created_at: lead.created_at ?? '',
      telecaller: callers,
      assignedToId: lead.assigned_to ?? 0,
      branchKey: lead.branch_type && lead.branch_id ? `${lead.branch_type}:${lead.branch_id}` : '',
      status: lead.status_name ?? '',
      follow_up_type_label: this.FOLLOW_UP_TYPE_LABELS[lead.follow_up_type ?? 0] ?? '',
      // What happened on the latest call (the API sends the histories newest first).
      call_notes: callLog[0]?.notes || '-',
      action: QUICK_ACTIONS,
      callLogEntries: callLog,
      // Someone else is on a call with this lead (or writing its outcome): greyed out, nobody else may act on it.
      ...this.lockFor(lead),
    };
  }

  private lockFor(lead: FollowUpLead): Record<string, string | number> {
    const lock = lead.on_call;
    if (!lock || lock.user_id === this.auth.currentUser()?.id) return {};
    const who = lock.name || 'Another telecaller';
    return {
      locked: 1,
      lockedBy: who,
      lockedLabel: lock.status === 'wrap_up' ? `${who} is saving the call outcome` : `${who} is on a call with this lead`,
    };
  }

  /**
   * A follow-up / appointment note starts with the slot that was booked ("Next follow-up on 2026-10-20 4:30 PM. ...").
   * The log shows that slot as the entry's date and time, so it matches the note, instead of the moment the note was
   * saved (which was 5:07 PM for a 4:30 PM follow-up). Notes without a slot keep their saved time.
   */
  private scheduledAt(notes: string | null | undefined): string | null {
    const match = /^(?:Next follow-up on|Appointment booked for)\s+(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?/.exec(notes ?? '');
    if (!match) return null;

    let hours = Number(match[2]);
    const suffix = match[4]?.toUpperCase();
    if (suffix === 'PM' && hours < 12) hours += 12;
    if (suffix === 'AM' && hours === 12) hours = 0;
    return `${match[1]}T${String(hours).padStart(2, '0')}:${match[3]}:00`;
  }

  /** Matches the "DD-Mon-YYYY, hh:mm AM/PM" format the mock data used, so sorting/parsing
   *  elsewhere in this component (see toIsoDate) keeps working against real API dates. */
  private formatDateTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';

    const day = String(date.getDate()).padStart(2, '0');
    const month = date.toLocaleString('en-US', { month: 'short' });
    const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    return `${day}-${month}-${date.getFullYear()}, ${time}`;
  }

  onSearch(term: string): void {
    this.searchTerm = term.trim().toLowerCase();
    this.currentPage = 1;
    this.loadFollowUps();
  }

  onFilterClick(key: string): void {
    console.debug('Filter opened:', key);
  }

  onFiltersChange(filters: CommonFilterState): void {
    this.filterState = { ...filters, branch: [...filters.branch] };
    this.currentPage = 1;
    this.loadFollowUps();
  }

  /** Whether the signed-in role is ticked on this action slug. */
  can(slug: string): boolean {
    return this.auth.hasActionAccess(slug);
  }

  exportMenuOpen = false;

  readonly exportOptions: { format: ExportFormat; label: string; icon: string }[] = [
    { format: 'csv', label: 'CSV', icon: 'bi-filetype-csv' },
    { format: 'xlsx', label: 'Excel', icon: 'bi-filetype-xlsx' },
    { format: 'pdf', label: 'PDF', icon: 'bi-filetype-pdf' },
  ];

  @HostListener('document:click')
  closeExportMenu(): void {
    this.exportMenuOpen = false;
  }

  /** Exports every follow-up matching the current search / filters (not just the visible page). */
  onExport(format: ExportFormat): void {
    this.exportMenuOpen = false;
    const rows = this.getSortedRows(this.getFilteredRows());
    if (!rows.length) {
      this.toast.warning('No follow-ups to export.');
      return;
    }

    const columns = this.columns
      .filter(c => c.type !== 'quickActions' && c.type !== 'rowActions' && c.type !== 'action')
      .map(c => ({ header: c.header, key: c.key }));

    const cellText = (row: TableRow, key: string): string | number => {
      const cell = row[key] as unknown;
      if (Array.isArray(cell)) return cell.map((c: { name?: string }) => c?.name ?? '').filter(Boolean).join(', ');
      if (cell && typeof cell === 'object' && 'name' in cell) {
        const lead = cell as { name: string; subtitle?: string };
        return lead.subtitle ? `${lead.name} (${lead.subtitle})` : lead.name;
      }
      return typeof cell === 'number' ? cell : String(cell ?? '');
    };
    const data = rows.map(r => Object.fromEntries(columns.map(c => [c.key, cellText(r, c.key)])));

    const title = 'Follow-Ups';
    const file = `follow-ups-${fileStamp()}`;

    if (format === 'xlsx') {
      downloadExcel(file, [{ name: title, columns, rows: data }]);
    } else if (format === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [columns.map(c => esc(c.header)).join(','), ...data.map(r => columns.map(c => esc(r[c.key])).join(','))];
      saveBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${file}.csv`);
    } else {
      const head = columns.map(c => `<th>${escapeHtml(c.header)}</th>`).join('');
      const body = data.map(r => `<tr>${columns.map(c => `<td>${escapeHtml(r[c.key])}</td>`).join('')}</tr>`).join('');
      printDocument(title, `<div class="doc-head"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(fileStamp())}</p></div><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
    }
  }

  get recordCountText(): string {
    return `${this.totalRecords.toLocaleString()} records`;
  }

  get pageInfoText(): string {
    if (!this.totalRecords) {
      return 'Showing 0 follow-ups';
    }

    const start = (this.currentPage - 1) * this.pageSize + 1;
    const end = Math.min(this.currentPage * this.pageSize, this.totalRecords);
    return `Showing ${start}-${end} of ${this.totalRecords.toLocaleString()} follow-ups`;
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

  onRowAction(row: TableRow): void {
    // Open a row action menu as needed.
  }

  onQuickAction({ row, action }: { row: TableRow; action: string }): void {
    if (action === 'view') this.viewLead(row);
    else if (action === 'reassign') this.reassignCaller(row);
    else if (action === 'edit') this.editLead(row);
    else if (row['locked']) this.toast.warning(String(row['lockedLabel'] ?? 'Another telecaller is on this lead.'));
    else if (action === 'appointment') this.openFollowUpProfile(row);
    else if (action === 'call') this.callLead(row);
  }

  /** Dials over the telephony backend (the number is matched to its CRM lead there). The
   *  telephony dock then shows the live call and asks for the outcome - follow-up,
   *  appointment or conversion - which is saved against the lead on the backend. */
  private callLead(row: TableRow): void {
    const phone = String(row['contact'] ?? '').trim();

    if (!phone) {
      this.toast.error('This lead has no phone number on file.');
      return;
    }
    if (this.telephony.onCall()) {
      this.toast.warning('You are already on a call.');
      return;
    }

    this.telephony.dial({ phone_number: phone }).subscribe({
      error: (err: any) => this.toast.error(err?.error?.message || 'Unable to start the call.'),
    });
  }

  /** Hands the lead to another telecaller. The dialog lists today's attendance and blocks absent telecallers, so a lead whose
   *  telecaller is absent can be moved to one who is in. It then appears in the new telecaller's Follow-ups. */
  private reassignCaller(row: TableRow): void {
    if (row['locked']) {
      this.toast.warning(String(row['lockedLabel'] ?? 'Another telecaller is on this lead.'));
      return;
    }
    const lead = row['lead'] as LeadCell;
    const current = ((row['telecaller'] as CallerAvatar[]) ?? [])[0]?.name ?? null;
    openAssignCaller(this.dialog, {
      leadIds: [Number(row['id'])],
      subject: `${lead?.name ?? 'Lead'} · ${lead?.subtitle ?? ''}`,
      currentId: Number(row['assignedToId']) || null,
      currentName: current,
      branchKey: String(row['branchKey'] ?? '') || null,
    }).afterClosed().subscribe(saved => {
      if (saved) this.loadFollowUps();
    });
  }

  /** Opens the lead's edit form (the Lead Management one) as a pop-up; the list reloads after a save. */
  private editLead(row: TableRow): void {
    if (row['locked']) {
      this.toast.warning(String(row['lockedLabel'] ?? 'Another telecaller is on this lead.'));
      return;
    }
    const id = Number(row['id']);
    this.apiDataService.GET(`${ApiRoutesConstants.LEAD_ADD}/${id}`).subscribe({
      next: (res: any) => {
        if (!res?.success || !res.data) return void this.toast.error('Failed to load lead details. Please try again.');
        this.dialog.open(AddLeadForm, {
          width: '920px',
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: '92vh',
          autoFocus: false,
          restoreFocus: true,
          disableClose: true,
          panelClass: 'add-lead-dialog',
          data: { ...res.data },
        }).afterClosed().subscribe((saved) => { if (saved) this.loadFollowUps(); });
      },
      error: () => this.toast.error('Failed to load lead details. Please try again.'),
    });
  }

  /** Read-only lead details - open even while another telecaller holds the lead. */
  viewLead(row: TableRow): void {
    const lead = row['lead'] as LeadCell;
    const callers = (row['telecaller'] as CallerAvatar[]) ?? [];
    const nill = this.nillVisits.get(Number(row['id'])) ?? null;
    const consultation = this.consultationSection(nill);
    openLeadView(this.dialog, {
      id: Number(row['id']),
      name: lead.name,
      lockedLabel: row['locked'] ? String(row['lockedLabel'] ?? '') : undefined,
      status: String(row['status'] ?? '') || undefined,
      phone: String(row['contact'] ?? '') || undefined,
      stats: [
        { label: 'Follow-ups', value: Number(row['followup_count'] ?? 0), icon: 'bi-arrow-repeat' },
        { label: 'Next call-back', value: String(row['follow_up_date'] ?? ''), icon: 'bi-calendar-event' },
        { label: 'Type', value: String(row['follow_up_type_label'] ?? ''), icon: 'bi-fire' },
      ],
      sections: [
        {
          title: 'Contact & source', icon: 'bi-person-lines-fill', fields: [
            { label: 'Gender', value: String(row['gender'] ?? ''), icon: 'bi-gender-ambiguous' },
            { label: 'Source', value: String(row['source'] ?? ''), icon: 'bi-megaphone' },
            { label: 'Branch', value: String(row['branch'] ?? ''), icon: 'bi-geo-alt' },
            { label: 'Telecaller', value: callers.map(c => c.name).join(', '), icon: 'bi-headset' },
          ],
        },
        {
          title: 'Service interest', icon: 'bi-clipboard2-pulse', fields: [
            { label: 'Service category', value: String(row['service_category'] ?? ''), icon: 'bi-grid' },
            { label: 'Service request', value: String(row['service_request'] ?? ''), icon: 'bi-clipboard' },
          ],
        },
        ...(consultation ? [consultation] : []),
      ],
      fields: [],
      callLog: (row['callLogEntries'] as CallerLogEntry[]) ?? [],
      badge: nill ? 'Nill Card' : undefined,
    });
  }

  /** "Previous consultation" section of View Lead for a Nill Card person: when, where, who, which treatments, what was paid. */
  private consultationSection(nill: NillCardVisit | null): { title: string; icon: string; fields: { label: string; value: string; icon: string }[] } | null {
    if (!nill) return null;
    const when = [nill.date ? displayDate(nill.date) : '', nill.time ? to12Hour(nill.time) ?? '' : ''].filter(Boolean).join(', ');
    return {
      title: 'Previous consultation (Nill Card)', icon: 'bi-card-checklist', fields: [
        { label: 'Consultation', value: when, icon: 'bi-calendar-check' },
        { label: 'Branch', value: nill.branch ?? '', icon: 'bi-geo-alt' },
        { label: 'Doctor', value: nill.doctor ?? '', icon: 'bi-person-badge' },
        { label: 'Treatments suggested', value: nill.treatments.join(' + '), icon: 'bi-clipboard2-pulse' },
        { label: 'Consultation fee', value: nill.is_free ? 'Free consultation' : inr(nill.fee), icon: 'bi-cash-coin' },
        { label: 'Status', value: 'Treatment not taken yet', icon: 'bi-hourglass-split' },
      ],
    };
  }


  /** Opens the lead's follow-up card. The telecaller and branch come from the lead itself (shown, not editable),
   *  and the next call-back / appointment is saved to the database by the dialog. */
  openFollowUpProfile(row: TableRow): void {
    // Another telecaller holds this lead: show it read-only instead.
    if (row['locked']) {
      this.viewLead(row);
      return;
    }
    const flowLead = this.toFlowLead(row);
    const dialogRef = this.dialog.open(LeadProfileDialog, {
      width: '600px', maxWidth: 'calc(100vw - 24px)', maxHeight: '92vh', autoFocus: false,
      panelClass: 'lead-profile-dialog',
      data: {
        lead: flowLead,
        stage: 'followup',
        telecallers: flowLead.telecaller ? [flowLead.telecaller] : [],
        branches: flowLead.branch ? [flowLead.branch] : [],
        callLogEntries: (row['callLogEntries'] as CallerLogEntry[]) ?? [],
      },
    });
    dialogRef.afterClosed().subscribe((result: LeadProfileDialogResult | undefined) => {
      if (result?.saved) this.loadFollowUps();
    });
  }

  private rowId(row: TableRow): string {
    const lead = row['lead'] as LeadCell;
    return String(row['id'] ?? lead.subtitle ?? lead.name);
  }

  private toFlowLead(row: TableRow): FlowLead {
    const lead = row['lead'] as LeadCell;
    const caller = ((row['telecaller'] as CallerAvatar[]) ?? [])[0]?.name ?? '';
    return { id: this.rowId(row), name: lead.name, phone: String(row['contact'] ?? ''), gender: String(row['gender'] ?? ''), source: String(row['source'] ?? ''), category: String(row['service_category'] ?? ''), request: String(row['service_request'] ?? ''), branch: String(row['branch'] ?? ''), telecaller: caller, notes: String(row['notes'] ?? ''), followUpDate: String(row['follow_up_date'] ?? ''), status: 'Follow-Up', history: (row['followUpHistory'] as FollowUpEntry[]) ?? [] };
  }

  private refreshRows(): void {
    this.loading = true;

    const matching = this.getFilteredRows(false);
    this.tabCounts = Object.fromEntries(this.statusTabs.map(({ value }) => [value, matching.filter(row => !value || row['follow_up_type_label'] === value).length]));
    const filteredRows = this.getFilteredRows();
    const sortedRows = this.getSortedRows(filteredRows);

    this.totalRecords = sortedRows.length;

    const totalPages = Math.max(1, Math.ceil(this.totalRecords / this.pageSize));
    if (this.currentPage > totalPages) {
      this.currentPage = totalPages;
    }

    const startIndex = (this.currentPage - 1) * this.pageSize;
    const endIndex = startIndex + this.pageSize;
    this.rows = sortedRows.slice(startIndex, endIndex);

    this.loading = false;
  }

  private getFilteredRows(byTab = true): TableRow[] {
    return this.allRows.filter((row) => {
      const lead = row['lead'] as LeadCell;
      const callers = (row['telecaller'] as CallerAvatar[]) ?? [];
      const followUpDate = this.toIsoDate(String(row['follow_up_date'] ?? ''));

      if (this.searchTerm) {
        const haystack = [
          lead.name,
          lead.subtitle ?? '',
          row['contact'],
          row['branch'],
          row['status'],
          row['source'],
          ...callers.map(c => c.name),
        ].join(' ').toLowerCase();

        if (!haystack.includes(this.searchTerm)) return false;
      }

      if (this.filterState.status && row['status'] !== this.filterState.status) return false;
      if (byTab && this.activeTab && row['follow_up_type_label'] !== this.activeTab) return false;
      if (this.filterState.source && row['source'] !== this.filterState.source) return false;
      if (this.filterState.branch.length > 0 && !this.filterState.branch.includes(String(row['branch']))) return false;
      if (this.filterState.telecaller && !callers.some(c => c.name === this.filterState.telecaller)) return false;
      if (this.filterState.dateFrom && (!followUpDate || followUpDate < this.filterState.dateFrom)) return false;
      if (this.filterState.dateTo && (!followUpDate || followUpDate > this.filterState.dateTo)) return false;

      return true;
    });
  }

  private toIsoDate(value: string): string {
    const match = value.match(/(\d{2})-(\w{3})-(\d{4})/);
    if (!match) return '';

    const months: Record<string, string> = {
      Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
      Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
    };

    const month = months[match[2]];
    return month ? `${match[3]}-${month}-${match[1]}` : '';
  }

  private getSortedRows(rows: TableRow[]): TableRow[] {
    if (!this.sortActive || !this.sortDirection) {
      return rows;
    }

    if (this.sortActive === 'priority') {
      const rank = (row: TableRow) => ({ urgent: 0, soon: 1 } as Record<string, number>)[this.urgencyOf(row['follow_up_at'])] ?? 2;
      const time = (row: TableRow) => (row['follow_up_at'] ? new Date(String(row['follow_up_at'])).getTime() : Infinity);
      return [...rows].sort((a, b) => rank(a) - rank(b) || time(a) - time(b));
    }

    const direction = this.sortDirection === 'asc' ? 1 : -1;

    return [...rows].sort((left, right) => {
      const leftValue = this.getSortableValue(left, this.sortActive);
      const rightValue = this.getSortableValue(right, this.sortActive);

      if (leftValue < rightValue) {
        return -1 * direction;
      }

      if (leftValue > rightValue) {
        return 1 * direction;
      }

      return 0;
    });
  }

  private getSortableValue(row: TableRow, key: string): string | number {
    const value = row[key];

    if (key === 'created_at') {
      const timestamp = row['__created_at'] ? new Date(String(row['__created_at'])).getTime() : NaN;
      return Number.isNaN(timestamp) ? 0 : timestamp;
    }

    if (key === 'updated_at') {
      const timestamp = value ? new Date(String(value)).getTime() : NaN;
      return Number.isNaN(timestamp) ? 0 : timestamp;
    }

    if (key === 'lead') {
      return ((value as LeadCell)?.name ?? '').toLowerCase();
    }

    if (typeof value === 'number') {
      return value;
    }

    return String(value ?? '').toLowerCase();
  }
}
