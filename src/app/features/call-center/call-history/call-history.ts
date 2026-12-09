import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Subscription } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { CallLog } from '../../../core/telephony/telephony.models';
import { TelephonyService } from '../../../core/telephony/telephony.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { ToastService } from '../../../shared/common-services/toast.service';
import { CallDetails } from '../call-details/call-details';
import { openCallOutcome } from '../call-disposition/open-call-outcome';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { TablePageChangeEvent, TableRow } from '../../../shared/models/common-components.model';
import { HISTORY_CALL_COLUMNS, historyCallRows } from '../call-table';

/** Full persisted call log - every inbound and outbound leg with its outcome. */
@Component({
  selector: 'app-call-history',
  standalone: true,
  imports: [CommonModule, CallDetails, CommonTableCard],
  templateUrl: './call-history.html',
  styleUrl: './call-history.scss',
})
export class CallHistory implements OnInit, OnDestroy {
  private readonly api = inject(ApiDataService);
  private readonly telephony = inject(TelephonyService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);

  readonly columns = HISTORY_CALL_COLUMNS;
  rows: TableRow[] = [];

  calls: CallLog[] = [];
  readonly pageSizeOptions = [10, 30, 50, 100];
  pageSize = 30;
  currentPage = 1;
  totalRecords = 0;
  loading = false;
  selectedCall: CallLog | null = null;

  private subs = new Subscription();

  ngOnInit(): void {
    this.load();
    this.subs.add(this.telephony.outcomeSaved$.subscribe(() => this.load()));
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  get pageInfoText(): string {
    if (!this.totalRecords) return 'Every telephony event is persisted.';
    const from = (this.currentPage - 1) * this.pageSize + 1;
    return `Showing ${from}-${from + this.calls.length - 1} of ${this.totalRecords} calls`;
  }

  onPageChange(event: TablePageChangeEvent): void {
    // A new page size restarts from the first page.
    this.currentPage = event.pageSize === this.pageSize ? event.page : 1;
    this.pageSize = event.pageSize;
    this.load();
  }

  load(): void {
    this.loading = true;
    this.api.GET(`${ApiRoutesConstants.CALL_LIST}?per_page=${this.pageSize}&page=${this.currentPage}`).subscribe({
      next: (response: any) => {
        this.loading = false;
        if (response?.success) {
          this.calls = response.data?.data ?? [];
          this.totalRecords = Number(response.data?.total ?? this.calls.length);
          this.rows = historyCallRows(this.calls);
        }
      },
      error: (error: any) => {
        this.loading = false;
        this.toast.error(error?.error?.message || 'Unable to load call history.');
      },
    });
  }

  openRow(row: TableRow): void {
    this.selectedCall = this.calls.find(call => call.id === row['id']) ?? null;
  }

  logOutcome(call: CallLog): void {
    this.selectedCall = null;
    openCallOutcome(this.dialog, call);
  }
}
