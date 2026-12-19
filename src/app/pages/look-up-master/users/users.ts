import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { BranchOptionsService } from '../../../shared/common-services/branch-options.service';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { Sort, SortDirection } from '@angular/material/sort';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import {
  CommonFilterState,
  FilterOption,
  TableColumn,
  TablePageChangeEvent,
  TableRow,
} from '../../../shared/models/common-components.model';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { ToastService } from '../../../shared/common-services/toast.service';
import { AddUserForm } from './add-user-form/add-user-form';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';
import { liveRefresh } from '../../../shared/common-services/live-refresh';
import { displayDateTime } from '../../../shared/utils/format.util';

@Component({
  selector: 'app-users',
  standalone: true,
  imports: [AutoModuleTabs, CommonModule, MatDialogModule, CommonFilterCard, CommonTableCard, CanActionDirective],
  templateUrl: './users.html',
  styleUrl: './users.scss',
})
export class Users implements OnInit {
  private readonly liveRefresh = liveRefresh(['users'], () => this.loadUsers(true));
  private readonly branchOptions = inject(BranchOptionsService);

  constructor(
    private dialog: MatDialog,
    private apiDataService: ApiDataService,
    private toast: ToastService,
  ) { }

  // The filter card is keyed by fixed names; `source` is reused here for the Role filter.
  filters: FilterOption[] = [
    { key: 'source', label: 'Role', options: [] },
    { key: 'branch', label: 'Branch / Franchise', multiSelect: true, options: [] },
    { key: 'status', label: 'Status', options: ['Active', 'Inactive'] },
  ];

  filterState: CommonFilterState = {
    status: null,
    source: null,
    type: null,
    branch: [],
    telecaller: null,
    dateFrom: null,
    dateTo: null,
  };

  columns: TableColumn[] = [
    { key: 'name', header: 'Name', type: 'text', width: '12%' },
    { key: 'email', header: 'Email', type: 'text', width: '13%' },
    { key: 'phone_no', header: 'Phone', type: 'text', width: '8%' },
    { key: 'extension', header: 'Extension', type: 'text', width: '7%' },
    { key: 'user_type', header: 'Type', type: 'text', width: '8%' },
    { key: 'role', header: 'Role', type: 'text', width: '9%' },
    { key: 'branch', header: 'Branch / Franchise', type: 'text', width: '10%' },
    // users.device_name / device_type: the device of the user's last login (web, or mobile + Android / iOS)
    { key: 'device', header: 'Device', type: 'text', width: '6%' },
    { key: 'status', header: 'Status', type: 'badge', width: '8%' },
    { key: 'created_at', header: 'Created At', type: 'text', width: '10%' },
    { key: 'action', header: 'Action', type: 'rowActions', width: '10%', sortable: false },
  ];

  readonly pageSizeOptions = [10, 30, 50, 100];
  isLoading = false;
  allRows: TableRow[] = [];
  private usersById = new Map<number, any>();

  roles: any[] = [];
  branches: any[] = [];

  rows: TableRow[] = [];
  currentPage = 1;
  pageSize = 10;
  totalRecords = 0;
  sortActive = '';
  sortDirection: SortDirection = 'asc';
  private searchTerm = '';

  ngOnInit(): void {
    this.loadLookups();
    this.loadUsers();
  }

  /** Roles and branches feed both the filters and the add/edit form. */
  private loadLookups(): void {
    forkJoin({
      // management roles only (Settings -> Roles, Type = Management)
      roles: this.apiDataService.GetAllPages(`${ApiRoutesConstants.ROLES_GET_List}?type=management`).pipe(catchError(() => of([]))),
      branches: this.branchOptions.load(),
    }).subscribe(({ roles, branches }: any) => {
      this.roles = roles;
      this.branches = branches;
      this.filters = this.filters.map(f => {
        if (f.key === 'source') return { ...f, options: roles.map((r: any) => r.name) };
        if (f.key === 'branch') return { ...f, options: branches.map((b: any) => b.name) };
        return f;
      });
    });
  }

  loadUsers(quiet = false): void {
    if (!quiet) this.isLoading = true;

    // Management logins only (?user_type=management, filtered by the API). HR employee logins (user_type "staff") are
    // created and kept from the employee form under HR Management, so they are not listed here.
    this.apiDataService.GetAllPages(`${ApiRoutesConstants.USER_LIST}?user_type=management`).subscribe({
      next: (users: any[]) => {
        this.isLoading = false;

        this.usersById.clear();
        users.forEach((user: any) => this.usersById.set(user.id, user));

        this.allRows = users.map((user: any) => this.mapUserToRow(user));
        this.currentPage = 1;
        this.refreshRows();
      },
      error: (err: any) => {
        this.isLoading = false;
        this.toast.error('Failed to load users. Please try again.');
        console.error('Failed to load users:', err);
      },
    });
  }

  private mapUserToRow(user: any): TableRow {
    return {
      name: user.name ?? '',
      email: user.email ?? '',
      phone_no: user.phone_no ?? '-',
      extension: user.telephony_extension?.extension ?? '-',
      user_type: user.user_type === 'management' ? 'Management' : 'Staff',
      role: user.role?.name ?? '',
      // Same display name as the dropdown options (a franchise reads "Name (Franchise)"), so the filter matches.
      branch: this.unitNames(user).join(', ') || '-',
      device: [user.device_name, user.device_type].filter(Boolean).join(' · ') || '-',
      status: this.formatStatus(user.status),
      created_at: displayDateTime(user.created_at),
      // Staff logins belong to an HR employee: view-only here, edited from HR > Employees.
      readOnly: user.user_type === 'staff' ? 1 : 0,
      id: user.id,
    };
  }

  /** Names of every branch / franchise of the login (API unit_names), else its main one. */
  private unitNames(user: any): string[] {
    const names: string[] = user.unit_names ?? [];
    if (names.length) return names;
    return user.branch?.name ? [user.branch_or_franchise_type === 'franchise' ? `${user.branch.name} (Franchise)` : user.branch.name] : [];
  }

  /** users.status is a free-form string ("active", "1", ...) - normalize to the badge labels. */
  private formatStatus(status: unknown): 'Active' | 'Inactive' {
    const value = String(status ?? '').trim().toLowerCase();
    return value === 'inactive' || value === '0' ? 'Inactive' : 'Active';
  }

  onSearch(term: string): void {
    this.searchTerm = term.trim().toLowerCase();
    this.currentPage = 1;
    this.refreshRows();
  }

  onFilterClick(key: string): void {
    console.debug('Filter opened:', key);
  }

  onFiltersChange(filters: CommonFilterState): void {
    this.filterState = { ...filters, branch: [...filters.branch] };
    this.currentPage = 1;
    this.refreshRows();
  }

  get recordCountText(): string {
    return `${this.totalRecords.toLocaleString()} records`;
  }

  get pageInfoText(): string {
    if (!this.totalRecords) {
      return 'Showing 0 users';
    }

    const start = (this.currentPage - 1) * this.pageSize + 1;
    const end = Math.min(this.currentPage * this.pageSize, this.totalRecords);
    return `Showing ${start}-${end} of ${this.totalRecords.toLocaleString()} users`;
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

  onEditUser(row: TableRow): void {
    const id = Number(row['id']);

    this.apiDataService.GET(`${ApiRoutesConstants.USER_ADD}/${id}`).subscribe({
      next: (response: any) => {
        const user = response?.success ? response.data : this.usersById.get(id);
        this.openAddPopup(user ?? null);
      },
      error: (err: any) => {
        this.toast.error('Failed to load user details. Please try again.');
        console.error('Failed to load user details:', err);
      },
    });
  }

  async onDeleteUser(row: TableRow): Promise<void> {
    const confirmed = await this.toast.confirm(
      'Delete this user?',
      `${row['name'] ?? 'This user'} will no longer be able to sign in.`
    );

    if (!confirmed) {
      return;
    }

    this.apiDataService.Delete(`${ApiRoutesConstants.USER_DELETE}/${row['id']}`, {}).subscribe({
      next: (response: any) => {
        if (response && response.success !== false) {
          this.toast.success('User deleted successfully');
          this.loadUsers();
        } else {
          this.toast.error(response?.message || 'Failed to delete user. Please try again.');
        }
      },
      error: (err: any) => {
        this.toast.error(err?.error?.message || 'Failed to delete user. Please try again.');
        console.error('Failed to delete user:', err);
      },
    });
  }

  openAddPopup(user: any = null): void {
    const dialogRef = this.dialog.open(AddUserForm, {
      width: '620px',
      maxWidth: 'calc(100vw - 32px)',
      maxHeight: '92vh',
      autoFocus: false,
      restoreFocus: true,
      disableClose: true,
      data: { user, roles: this.roles, branches: this.branches },
    });

    dialogRef.afterClosed().subscribe((result) => {
      if (!result) return;
      this.loadUsers();
    });
  }

  private refreshRows(): void {
    const sortedRows = this.getSortedRows(this.getFilteredRows());

    this.totalRecords = sortedRows.length;

    const totalPages = Math.max(1, Math.ceil(this.totalRecords / this.pageSize));
    if (this.currentPage > totalPages) {
      this.currentPage = totalPages;
    }

    const startIndex = (this.currentPage - 1) * this.pageSize;
    this.rows = sortedRows.slice(startIndex, startIndex + this.pageSize);
  }

  private getFilteredRows(): TableRow[] {
    return this.allRows.filter((row) => {
      const haystack = [row['name'], row['email'], row['phone_no'], row['extension']].join(' ').toLowerCase();

      if (this.searchTerm && !haystack.includes(this.searchTerm)) return false;
      if (this.filterState.type && row['user_type'] !== this.filterState.type) return false;
      if (this.filterState.source && row['role'] !== this.filterState.source) return false;
      if (this.filterState.branch.length > 0 && !String(row['branch']).split(', ').some(name => this.filterState.branch.includes(name))) return false;
      if (this.filterState.status && row['status'] !== this.filterState.status) return false;

      return true;
    });
  }

  private getSortedRows(rows: TableRow[]): TableRow[] {
    if (!this.sortActive || !this.sortDirection) {
      return rows;
    }

    const direction = this.sortDirection === 'asc' ? 1 : -1;

    return [...rows].sort((left, right) => {
      const leftValue = String(left[this.sortActive] ?? '').toLowerCase();
      const rightValue = String(right[this.sortActive] ?? '').toLowerCase();

      if (leftValue < rightValue) return -1 * direction;
      if (leftValue > rightValue) return 1 * direction;
      return 0;
    });
  }
}
