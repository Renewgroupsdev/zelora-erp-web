import { CommonModule } from '@angular/common';
import { Component, EventEmitter, HostListener, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CommonFilterState, ExportFormat, FilterOption } from '../../models/common-components.model';

@Component({
  selector: 'app-common-filter-card',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './common-filter-card.html',
  styleUrl: './common-filter-card.scss',
})
export class CommonFilterCard {
  @Input() searchPlaceholder = 'Search...';
  @Input() filters: FilterOption[] = [];
  @Input() showExport = true;
  @Output() searchChange = new EventEmitter<string>();
  @Output() filtersChange = new EventEmitter<CommonFilterState>();
  @Output() filterClick = new EventEmitter<string>();
  /** Emits which file format the caller should ask the backend to generate. */
  @Output() exportClick = new EventEmitter<ExportFormat>();

  /** Formats offered in the Export menu (default: all). A page can narrow it, e.g. [exportFormats]="['xlsx', 'pdf']". */
  @Input() exportFormats: ExportFormat[] = ['csv', 'xlsx', 'pdf'];

  private readonly allExportOptions: { format: ExportFormat; label: string; icon: string }[] = [
    { format: 'csv', label: 'CSV', icon: 'bi-filetype-csv' },
    { format: 'xlsx', label: 'Excel', icon: 'bi-filetype-xlsx' },
    { format: 'pdf', label: 'PDF', icon: 'bi-filetype-pdf' },
  ];

  get exportOptions(): { format: ExportFormat; label: string; icon: string }[] {
    return this.allExportOptions.filter(o => this.exportFormats.includes(o.format));
  }

  /** Today (local yyyy-mm-dd): the latest date the range filter accepts. */
  readonly today = this.toIsoDate(new Date());

  searchValue = '';
  openFilterKey: string | null = null;
  isExportMenuOpen = false;

  filterValues: CommonFilterState = this.emptyState();
  draftValues: CommonFilterState = this.emptyState();

  onSearchInput(): void {
    this.searchChange.emit(this.searchValue);
  }

  toggleFilter(key: string): void {
    if (this.openFilterKey === key) {
      this.openFilterKey = null;
      return;
    }

    this.openFilterKey = key;
    this.draftValues = this.cloneState(this.filterValues);
    this.filterClick.emit(key);
  }

  isOpen(key: string): boolean {
    return this.openFilterKey === key;
  }

  isMultiSelected(branch: string): boolean {
    return this.draftValues.branch.includes(branch);
  }

  selectSingle(key: string, value: string): void {
    if (key === 'status' || key === 'source' || key === 'telecaller' || key === 'type') {
      this.draftValues[key] = value || null;
    }
  }

  toggleBranch(branch: string): void {
    if (this.draftValues.branch.includes(branch)) {
      this.draftValues.branch = this.draftValues.branch.filter((item: string) => item !== branch);
    } else {
      this.draftValues.branch = [...this.draftValues.branch, branch];
    }
  }

  readonly datePresets: { key: string; label: string }[] = [
    { key: 'today', label: 'Today' },
    { key: 'yesterday', label: 'Yesterday' },
    { key: 'last7', label: 'Last 7 days' },
    { key: 'last30', label: 'Last 30 days' },
    { key: 'thisMonth', label: 'This month' },
    { key: 'lastMonth', label: 'Last month' },
  ];

  setDate(type: 'from' | 'to', value: string): void {
    if (type === 'from') {
      this.draftValues.dateFrom = value || null;
    } else {
      this.draftValues.dateTo = value || null;
    }

    // Both ends picked (and a real year, not "0002" while still typing): load the range and close the menu.
    const { dateFrom, dateTo } = this.draftValues;
    if (dateFrom && dateTo && dateFrom >= '1990-01-01' && dateTo >= '1990-01-01') {
      this.applyFilter();
    }
  }

  /** Quick range (Today, This month ...): applies straight away. */
  setDatePreset(key: string): void {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    const ranges: Record<string, [Date, Date]> = {
      today: [now, now],
      yesterday: [new Date(y, m, d - 1), new Date(y, m, d - 1)],
      last7: [new Date(y, m, d - 6), now],
      last30: [new Date(y, m, d - 29), now],
      thisMonth: [new Date(y, m, 1), now],
      lastMonth: [new Date(y, m - 1, 1), new Date(y, m, 0)],
    };
    const [from, to] = ranges[key] ?? [now, now];
    this.draftValues.dateFrom = this.toIsoDate(from);
    this.draftValues.dateTo = this.toIsoDate(to);
    this.applyFilter();
  }

  /** Local yyyy-mm-dd (toISOString would shift the day by the UTC offset). */
  private toIsoDate(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  applyFilter(): void {
    if (this.draftValues.dateFrom && this.draftValues.dateTo && this.draftValues.dateFrom > this.draftValues.dateTo) {
      const from = this.draftValues.dateFrom;
      this.draftValues.dateFrom = this.draftValues.dateTo;
      this.draftValues.dateTo = from;
    }

    this.filterValues = this.cloneState(this.draftValues);
    this.filtersChange.emit(this.cloneState(this.filterValues));
    this.openFilterKey = null;
  }

  clearFilter(): void {
    this.draftValues = this.emptyState();
    this.filterValues = this.emptyState();
    this.filtersChange.emit(this.cloneState(this.filterValues));
    this.openFilterKey = null;
  }

  clearAll(): void {
    this.searchValue = '';
    this.searchChange.emit('');
    this.clearFilter();
  }

  getSelectedText(filter: FilterOption): string {
    if (filter.key === 'branch') {
      const count = this.draftValues.branch.length;
      return count ? `${count} selected` : `All ${filter.label}`;
    }

    if (filter.key === 'date') {
      if (!this.draftValues.dateFrom && !this.draftValues.dateTo) return 'All Dates';
      return `${this.draftValues.dateFrom || 'Start'} - ${this.draftValues.dateTo || 'End'}`;
    }

    const value = this.getSingleValue(filter.key);
    return value || `All ${filter.label}`;
  }

  hasValue(key: string): boolean {
    if (key === 'branch') return this.filterValues.branch.length > 0;
    if (key === 'date') return !!this.filterValues.dateFrom || !!this.filterValues.dateTo;
    return !!this.getSingleValueFromState(this.filterValues, key);
  }

  toggleExportMenu(): void {
    this.isExportMenuOpen = !this.isExportMenuOpen;
  }

  selectExport(format: ExportFormat): void {
    this.isExportMenuOpen = false;
    this.exportClick.emit(format);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    // the shared date calendar lives in <body>, outside this card: clicking a day in it must not close the menu
    if (!target.closest('.filter-card') && !target.closest('.ndp-pop')) {
      this.openFilterKey = null;
    }
    if (!target.closest('.export-wrapper')) {
      this.isExportMenuOpen = false;
    }
  }

  private getSingleValue(key: string): string | null {
    return this.getSingleValueFromState(this.draftValues, key);
  }

  private getSingleValueFromState(state: CommonFilterState, key: string): string | null {
    if (key === 'status') return state.status;
    if (key === 'source') return state.source;
    if (key === 'telecaller') return state.telecaller;
    if (key === 'type') return state.type ?? null;
    return null;
  }

  private emptyState(): CommonFilterState {
    return { status: null, source: null, branch: [], telecaller: null, dateFrom: null, dateTo: null, type: null };
  }

  private cloneState(state: CommonFilterState): CommonFilterState {
    return { ...state, branch: [...state.branch] };
  }
}
