import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiDataService } from '../../../shared/common-services/api-data.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import Swal from 'sweetalert2';
import { Observable, finalize } from 'rxjs';
import { MatDialogModule } from '@angular/material/dialog';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { DetailCardData, FilterOption, QuickAction, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { CANDIDATE_STAGES } from '../../../shared/models/hr.model';
import { downloadExcel, fileStamp } from '../../../shared/utils/export.util';
import { displayDate, inr } from '../../../shared/utils/format.util';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { HrListBase } from '../hr-list-base';
import { CandidateProcess } from './candidate-process/candidate-process';
import { EmployeeForm } from '../employees/employee-form/employee-form';
import { ManpowerForm } from './manpower-form/manpower-form';
import { ManpowerReview } from './manpower-review/manpower-review';
import { downloadOfferLetter } from './offer-letter';
import { downloadResume, exportCandidates } from './resume';
import { VacancyApplyForm } from './vacancy-apply-form/vacancy-apply-form';
import { VacancyDetail } from './vacancy-detail/vacancy-detail';
import { hrSuccess } from '../hr-alert';

type View = 'requests' | 'vacancies' | 'candidates';

const VIEW_COLUMNS: Record<View, TableColumn[]> = {
  requests: [
    { key: 'requestNo', header: 'Request No', width: '10%' },
    { key: 'designation', header: 'Designation', width: '15%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '10%' },
    { key: 'department', header: 'Department', width: '10%' },
    { key: 'positions', header: 'Positions', width: '7%' },
    { key: 'budget', header: 'Budget / month', width: '13%' },
    { key: 'total', header: 'Monthly Total', width: '10%' },
    { key: 'requestedBy', header: 'Requested By', width: '10%' },
    { key: 'status', header: 'Status', type: 'badge', width: '8%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '7%', sortable: false },
  ],
  vacancies: [
    { key: 'requestNo', header: 'Vacancy', width: '10%' },
    { key: 'designation', header: 'Designation', width: '15%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '10%' },
    { key: 'filled', header: 'Hired / Positions', width: '10%' },
    { key: 'applicants', header: 'Applicants', width: '8%' },
    { key: 'portals', header: 'Posted On', width: '16%' },
    { key: 'budget', header: 'Budget / month', width: '13%' },
    { key: 'status', header: 'Status', type: 'badge', width: '8%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '10%', sortable: false },
  ],
  candidates: [
    { key: 'name', header: 'Candidate', width: '14%' },
    { key: 'vacancy', header: 'Applied For', width: '16%' },
    { key: 'source', header: 'Source', width: '8%' },
    { key: 'experience', header: 'Exp', width: '6%' },
    { key: 'expected', header: 'Expected CTC', width: '10%' },
    { key: 'location', header: 'Location', width: '9%' },
    { key: 'appliedAt', header: 'Applied', width: '9%' },
    { key: 'rating', header: 'Rating', width: '7%' },
    { key: 'status', header: 'Stage', type: 'badge', width: '8%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '10%', sortable: false },
  ],
};

@Component({
  selector: 'app-recruitment',
  standalone: true,
  imports: [CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, CanActionDirective],
  templateUrl: './recruitment.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Recruitment extends HrListBase implements OnInit {
  protected readonly noun = 'records';
  readonly loading = signal(false);
  readonly view = signal<View>('requests');

  columns: TableColumn[] = VIEW_COLUMNS.requests;
  override sortActive = ''; // API order = updated_at desc: new / edited rows lead
  override filters = this.filtersFor('requests');

  readonly stats = computed<DetailCardData[]>(() => {
    const vacancies = this.hr.vacancies();
    const open = vacancies.filter(v => v.vacancyStatus === 'Open');
    const budget = open.reduce((s, v) => s + v.budgetMax * (v.positions - v.hired), 0);
    return [
      { label: 'Pending Requests', value: this.hr.pendingManpower(), icon: 'bi-hourglass-split', iconVariant: 'orange' },
      { label: 'Open Positions', value: open.reduce((s, v) => s + v.positions - v.hired, 0), icon: 'bi-briefcase', iconVariant: 'primary' },
      { label: 'Total Applicants', value: this.hr.candidates().length, icon: 'bi-people', iconVariant: 'blue' },
      { label: 'Open Budget / month', value: inr(budget), icon: 'bi-currency-rupee', iconVariant: 'green' },
    ];
  });

  private readonly api = inject(ApiDataService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  /** LinkedIn company-account connection (GET hr/integrations). */
  readonly linkedin = signal<{ connected: boolean; account?: string | null }>({ connected: false });
  readonly linkBusy = signal(false);

  private loadLinkedIn(): void {
    if (!this.hr.canApprove()) return;
    (this.api.GET(ApiRoutesConstants.HR_INTEGRATIONS) as Observable<any>).subscribe({
      next: res => this.linkedin.set({ connected: !!res?.data?.linkedin?.connected, account: res?.data?.linkedin?.account }),
      error: () => undefined,
    });
  }

  /** Asks the server for LinkedIn's sign-in page and goes there; LinkedIn sends the browser back here with ?linkedin=connected|error. */
  connectLinkedIn(): void {
    this.linkBusy.set(true);
    (this.api.GET(`${ApiRoutesConstants.HR_INTEGRATIONS}/linkedin/connect`) as Observable<any>).subscribe({
      next: res => {
        const url = res?.data?.url;
        if (url) window.location.href = url;
        else { this.linkBusy.set(false); this.fail({ error: { message: 'LinkedIn did not return a sign-in address.' } }, 'Could not connect LinkedIn'); }
      },
      error: err => { this.linkBusy.set(false); this.fail(err, 'Could not connect LinkedIn'); },
    });
  }

  async disconnectLinkedIn(): Promise<void> {
    const ask = await Swal.fire({ icon: 'warning', title: 'Disconnect LinkedIn?', text: 'Jobs will no longer be posted to LinkedIn and applicants will stop loading.', showCancelButton: true, confirmButtonText: 'Disconnect', confirmButtonColor: '#d33' });
    if (!ask.isConfirmed) return;
    this.linkBusy.set(true);
    (this.api.Delete(`${ApiRoutesConstants.HR_INTEGRATIONS}/linkedin`, {}) as Observable<any>).pipe(finalize(() => this.linkBusy.set(false))).subscribe({
      next: () => { this.linkedin.set({ connected: false }); void hrSuccess('LinkedIn disconnected'); },
      error: err => this.fail(err, 'Could not disconnect LinkedIn'),
    });
  }

  /** Back from LinkedIn: ?linkedin=connected&account=... or ?linkedin=error&message=... */
  private handleLinkedInReturn(): void {
    const q = this.route.snapshot.queryParamMap;
    const result = q.get('linkedin');
    if (!result) return;
    void this.router.navigate([], { queryParams: { linkedin: null, account: null, message: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (result === 'connected') {
      this.linkedin.set({ connected: true, account: q.get('account') });
      void hrSuccess('LinkedIn connected', q.get('account') ? `Signed in as ${q.get('account')}. Approved vacancies are now posted to LinkedIn.` : 'Approved vacancies are now posted to LinkedIn.');
    } else {
      Swal.fire({ icon: 'error', title: 'LinkedIn was not connected', text: q.get('message') || 'Access was not granted.', confirmButtonColor: '#6C63FF' });
    }
  }

  /** Indeed employer-account connection (GET hr/integrations -> data.indeed). Same OAuth round-trip as LinkedIn. */
  readonly indeed = signal<{ connected: boolean; account?: string | null }>({ connected: false });
  readonly indeedBusy = signal(false);

  private loadIndeed(): void {
    if (!this.hr.canApprove()) return;
    (this.api.GET(ApiRoutesConstants.HR_INTEGRATIONS) as Observable<any>).subscribe({
      next: res => this.indeed.set({ connected: !!res?.data?.indeed?.connected, account: res?.data?.indeed?.account }),
      error: () => undefined,
    });
  }

  /** Asks the server for Indeed's authorization URL and goes there; Indeed sends the browser back here with ?indeed=connected|error. */
  connectIndeed(): void {
    this.indeedBusy.set(true);
    (this.api.GET(`${ApiRoutesConstants.HR_INTEGRATIONS}/indeed/connect`) as Observable<any>).subscribe({
      next: res => {
        const url = res?.data?.url;
        if (url) window.location.href = url;
        else { this.indeedBusy.set(false); this.fail({ error: { message: 'Indeed did not return a sign-in address.' } }, 'Could not connect Indeed'); }
      },
      error: err => { this.indeedBusy.set(false); this.fail(err, 'Could not connect Indeed'); },
    });
  }

  async disconnectIndeed(): Promise<void> {
    const ask = await Swal.fire({ icon: 'warning', title: 'Disconnect Indeed?', text: 'Jobs will no longer be posted to Indeed and applicants will stop loading.', showCancelButton: true, confirmButtonText: 'Disconnect', confirmButtonColor: '#d33' });
    if (!ask.isConfirmed) return;
    this.indeedBusy.set(true);
    (this.api.Delete(`${ApiRoutesConstants.HR_INTEGRATIONS}/indeed`, {}) as Observable<any>).pipe(finalize(() => this.indeedBusy.set(false))).subscribe({
      next: () => { this.indeed.set({ connected: false }); void hrSuccess('Indeed disconnected'); },
      error: err => this.fail(err, 'Could not disconnect Indeed'),
    });
  }

  /** Back from Indeed: ?indeed=connected&account=... or ?indeed=error&message=... */
  private handleIndeedReturn(): void {
    const q = this.route.snapshot.queryParamMap;
    const result = q.get('indeed');
    if (!result) return;
    void this.router.navigate([], { queryParams: { indeed: null, account: null, message: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (result === 'connected') {
      this.indeed.set({ connected: true, account: q.get('account') });
      void hrSuccess('Indeed connected', 'Approved vacancies are now posted to Indeed.');
    } else {
      Swal.fire({ icon: 'error', title: 'Indeed was not connected', text: q.get('message') || 'Access was not granted.', confirmButtonColor: '#6C63FF' });
    }
  }

  ngOnInit(): void {
    this.handleLinkedInReturn();
    this.handleIndeedReturn();
    this.loadLinkedIn();
    this.loadIndeed();
    // Departments / branches feed the filters and the request form; employees are needed to open a hired candidate's record.
    this.hr.loadBranches().subscribe({ next: () => (this.filters = this.filtersFor(this.view())), error: () => undefined });
    this.hr.loadDepartments().subscribe({ next: () => (this.filters = this.filtersFor(this.view())), error: () => undefined });
    this.hr.loadEmployees().subscribe({ error: () => undefined });
    this.loading.set(true);
    this.hr.loadRecruitment().pipe(finalize(() => this.loading.set(false))).subscribe({ next: () => this.openFromLink(), error: err => this.fail(err, 'Could not load recruitment data') });
    // A bell alert's Open button lands here with ?review=<id> (also while this page is already open).
    this.route.queryParamMap.subscribe(() => { if (this.hr.manpower().length) this.openFromLink(); });
  }

  /** Opens the approval dialog of the manpower request a notification points at, then clears the link from the address. */
  private openFromLink(): void {
    const id = this.route.snapshot.queryParamMap.get('review');
    if (!id) return;
    void this.router.navigate([], { queryParams: { review: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.setView('requests');
    this.openDialog(ManpowerReview, { id }, '760px');
  }

  private fail(err: any, title: string): void {
    Swal.fire({ icon: 'error', title, text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' });
  }

  private act(source: Observable<unknown>, message: string | (() => string) = 'Updated successfully'): void {
    source.subscribe({ next: () => { void hrSuccess(typeof message === 'function' ? message() : message); }, error: err => this.fail(err, 'Action failed') });
  }

  private filtersFor(view: View): FilterOption[] {
    if (view === 'candidates') {
      return [
        { key: 'status', label: 'Stage', options: CANDIDATE_STAGES },
        { key: 'source', label: 'Source', options: ['Indeed', 'LinkedIn', 'Naukri', 'Referral', 'Walk-in'] },
      ];
    }
    return [
      { key: 'status', label: 'Status', options: view === 'requests' ? ['Pending', 'Approved', 'Rejected'] : ['Open', 'On Hold', 'Filled', 'Closed'] },
      { key: 'source', label: 'Department', options: this.hr.departments },
      { key: 'branch', label: 'Branch', options: this.hr.branches, multiSelect: true },
    ];
  }

  setView(view: View): void {
    this.view.set(view);
    this.columns = VIEW_COLUMNS[view];
    this.filters = this.filtersFor(view);
    this.filterFields = { status: 'status', source: view === 'candidates' ? 'source' : 'department', branch: ['branch'] };
    this.filterState = { ...this.filterState, status: null, source: null, branch: [] };
    this.sortActive = '';
    this.sortDirection = 'desc';
    this.currentPage = 1;
    this.refresh();
  }

  private vacancyName(id: string): string {
    const v = this.hr.manpower().find(m => m.id === id);
    return v ? `${v.designation} · ${v.branch}` : '-';
  }

  protected allRows(): TableRow[] {
    const view = this.view();
    const canApprove = this.hr.canApprove();

    if (view === 'candidates') {
      return this.hr.candidates().map(c => ({
        id: c.id,
        vacancyId: c.vacancyId,
        name: c.name,
        vacancy: this.vacancyName(c.vacancyId),
        source: c.source,
        experience: `${c.experienceYears} y`, __experience: c.experienceYears,
        expected: inr(c.expectedCtc), __expected: c.expectedCtc,
        location: c.location,
        appliedAt: displayDate(c.appliedAt), __appliedAt: c.appliedAt,
        rating: c.rating ? '★'.repeat(c.rating) : '-', __rating: c.rating,
        status: c.stage,
        // A hired candidate is done: only view (hiring process) and the offer letter stay - no resume, add-employee or open-vacancy.
        actions: c.stage === 'Hired'
          ? [
              { key: 'process', icon: 'bi-person-lines-fill', label: 'View hiring process' },
              ...(c.offer ? [{ key: 'offerLetter', icon: 'bi-download', label: 'Download offer letter' }] : []),
            ]
          : [
              { key: 'process', icon: 'bi-person-lines-fill', label: 'Hiring process' },
              { key: 'resume', icon: 'bi-download', label: 'Download resume' },
              { key: 'open', icon: 'bi-kanban', label: 'Open vacancy' },
            ],
      }));
    }

    const list = view === 'requests' ? this.hr.manpower() : this.hr.vacancies();
    return list.map(m => {
      const applicants = this.hr.candidates().filter(c => c.vacancyId === m.id).length;
      const actions: QuickAction[] = [];
      if (view === 'requests' && m.status === 'Pending' && canApprove) actions.push({ key: 'review', icon: 'bi-check2-square', label: 'Approve / Reject', variant: 'primary' });
      if (m.status === 'Approved') actions.push({ key: 'open', icon: 'bi-kanban', label: 'Candidates & portals', variant: 'primary' });
      if (view === 'vacancies' && m.vacancyStatus === 'Open') actions.push({ key: 'hold', icon: 'bi-pause-circle', label: 'Put on hold' });
      if (view === 'vacancies' && m.vacancyStatus === 'On Hold') actions.push({ key: 'reopen', icon: 'bi-play-circle', label: 'Reopen' });
      return {
        id: m.id,
        requestNo: m.requestNo,
        designation: m.designation,
        branch: m.branch,
        department: m.department,
        positions: String(m.positions), __positions: m.positions,
        filled: `${m.hired} / ${m.positions}`, __filled: m.hired / m.positions,
        applicants: String(applicants), __applicants: applicants,
        portals: m.postedTo.length ? m.postedTo.join(', ') : 'Not posted',
        budget: `${inr(m.budgetMin)} - ${inr(m.budgetMax)}`, __budget: m.budgetMax,
        total: inr(m.budgetMax * m.positions), __total: m.budgetMax * m.positions,
        requestedBy: m.requestedBy,
        __requestedAt: m.requestedAt,
        status: view === 'requests' ? m.status : (m.vacancyStatus ?? 'Open'),
        actions,
      };
    });
  }

  newRequest(): void {
    this.openDialog<ManpowerForm, boolean>(ManpowerForm, null, '860px').afterClosed().subscribe(saved => {
      if (!saved) return;
      this.hr.loadRecruitment().subscribe({ error: () => undefined });
      this.setView('requests');
      Swal.fire({ icon: 'success', title: 'Request submitted', text: 'The manpower request is waiting for HR budget approval.', confirmButtonColor: '#6C63FF' });
    });
  }

  /** Header button: opens the manual applicant (vacancy apply) form with photo + resume upload. */
  newVacancyRequest(): void {
    this.openDialog<VacancyApplyForm, boolean>(VacancyApplyForm, null, '900px').afterClosed().subscribe(saved => {
      if (!saved) return;
      // The record is already saved (and at the top of the candidates list); pull the server's applicant counts / vacancy status and show it.
      this.hr.loadRecruitment().subscribe({ error: () => undefined });
      this.setView('candidates');
      Swal.fire({ icon: 'success', title: 'Application saved', text: 'The applicant was added to the vacancy.', confirmButtonColor: '#6C63FF' });
    });
  }

  async onQuickAction(event: { row: TableRow; action: string }): Promise<void> {
    const id = String(event.row['id']);
    switch (event.action) {
      case 'review': {
        // the full request with its budget, skills and reason; HR approves or rejects from there (the dialog reports the outcome)
        this.openDialog(ManpowerReview, { id }, '760px');
        break;
      }
      case 'open':
        this.openDialog(VacancyDetail, { vacancyId: this.view() === 'candidates' ? event.row['vacancyId'] : id }, '1100px');
        break;
      case 'addEmployee':
        // Already created from this candidate -> open that record; otherwise load the candidate's details into a new employee.
        this.openDialog(EmployeeForm, { employee: this.hr.employeeForCandidate(id) ?? null, candidateId: id }, '900px');
        break;
      case 'process':
        this.openDialog(CandidateProcess, { candidateId: id }, '980px');
        break;
      case 'offerLetter': {
        const c = this.hr.candidates().find(x => x.id === id);
        if (c?.offer) downloadOfferLetter(c, c.offer, this.hr.manpower().find(m => m.id === c.vacancyId));
        break;
      }
      case 'resume': {
        const c = this.hr.candidates().find(x => x.id === id);
        // The file uploaded with the application when there is one; otherwise a resume generated from the candidate's details.
        if (c?.hasOriginalResume) this.hr.downloadOriginalResume(c);
        else if (c) downloadResume(c, this.hr.manpower().find(m => m.id === c.vacancyId));
        break;
      }
      case 'hold':
        this.act(this.hr.setVacancyStatus(id, 'On Hold'));
        break;
      case 'reopen':
        this.act(this.hr.setVacancyStatus(id, 'Open'));
        break;
    }
  }

  exportExcel(): void {
    if (this.view() === 'candidates') {
      const ids = new Set(this.filteredRows.map(r => r['id']));
      exportCandidates(this.hr.candidates().filter(c => ids.has(c.id)), id => this.vacancyName(id));
      return;
    }
    downloadExcel(`${this.view()}-${fileStamp()}`, [this.exportSheet(this.view() === 'requests' ? 'Manpower Requests' : 'Vacancies')]);
  }
}
