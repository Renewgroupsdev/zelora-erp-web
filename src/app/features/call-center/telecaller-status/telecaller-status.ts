import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { Subscription, interval, startWith, switchMap } from 'rxjs';
import {
  AGENT_STATUS_LABELS,
  TelecallerRow,
  customerNumber,
} from '../../../core/telephony/telephony.models';
import { TelephonyService } from '../../../core/telephony/telephony.service';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { TableColumn, TablePageChangeEvent, TableRow } from '../../../shared/models/common-components.model';

/** Live presence board: who is available, who is on a call, how many leads each one holds. */
@Component({
  selector: 'app-telecaller-status',
  standalone: true,
  imports: [CommonModule, CommonTableCard],
  templateUrl: './telecaller-status.html',
  styleUrl: './telecaller-status.scss',
})
export class TelecallerStatus implements OnInit, OnDestroy {
  private readonly telephony = inject(TelephonyService);

  readonly columns: TableColumn[] = [
    { key: 'telecaller', header: 'Telecaller', type: 'lead', width: '28%', minWidth: 180 },
    { key: 'branch', header: 'Branch', type: 'branch', width: '24%', minWidth: 140 },
    { key: 'status', header: 'Status', type: 'badge', width: '16%', minWidth: 110 },
    { key: 'currentCall', header: 'Current call', width: '16%', minWidth: 120 },
    { key: 'leads', header: 'Assigned leads', width: '16%', minWidth: 110 },
  ];

  agents: TelecallerRow[] = [];
  rows: TableRow[] = [];
  readonly pageSizeOptions = [10, 30, 50, 100];
  pageSize = 10;
  currentPage = 1;
  loading = true;

  private poll?: Subscription;

  ngOnInit(): void {
    this.poll = interval(10000).pipe(
      startWith(0),
      switchMap(() => this.telephony.telecallers())
    ).subscribe({
      next: rows => {
        this.loading = false;
        this.agents = rows;
        this.buildRows();
      },
      error: () => (this.loading = false),
    });
  }

  get pageInfoText(): string {
    if (!this.agents.length) return 'Live presence and current calls · refreshes every 10 seconds';
    const from = (this.currentPage - 1) * this.pageSize + 1;
    return `Showing ${from}-${from + this.rows.length - 1} of ${this.agents.length} telecallers`;
  }

  onPageChange(event: TablePageChangeEvent): void {
    this.currentPage = event.pageSize === this.pageSize ? event.page : 1;
    this.pageSize = event.pageSize;
    this.buildRows();
  }

  /** The API returns every telecaller, so the page is cut here; the 10-second refresh keeps the page you are on. */
  private buildRows(): void {
    const lastPage = Math.max(1, Math.ceil(this.agents.length / this.pageSize));
    this.currentPage = Math.min(this.currentPage, lastPage);
    const start = (this.currentPage - 1) * this.pageSize;
    this.rows = this.agents.slice(start, start + this.pageSize).map(agent => ({
          id: agent.id,
          telecaller: { name: agent.name, subtitle: agent.phone_no ?? '' },
          branch: agent.branch?.name ?? '',
          status: AGENT_STATUS_LABELS[agent.status] ?? String(agent.status),
          currentCall: agent.current_call ? customerNumber(agent.current_call) : '',
          leads: agent.assigned_leads_count ?? 0,
    }));
  }

  ngOnDestroy(): void {
    this.poll?.unsubscribe();
  }
}
