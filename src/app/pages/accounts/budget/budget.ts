import { CommonModule } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { MatDialogModule } from '@angular/material/dialog';
import { AuthService } from '../../../core/auth/auth.service';
import { BranchOptionsService } from '../../../shared/common-services/branch-options.service';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { PageLoader } from '../../../shared/components/page-loader/page-loader';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { BranchBudget } from '../../../shared/models/accounts.model';
import { DetailCardData, ExportFormat, FilterOption, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { inr } from '../../../shared/utils/format.util';
import { AccountsListBase } from '../accounts-list-base';
import { BankAccounts } from './bank-accounts/bank-accounts';
import { BudgetForm } from './budget-form/budget-form';
import { BudgetView } from './budget-view/budget-view';

const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

/** Budgets of each branch / franchise by month and type. The date filter keeps the months its range touches. */
@Component({
  selector: 'app-budget',
  standalone: true,
  imports: [CommonModule, MatDialogModule, PageLoader, AutoModuleTabs, ModuleTabs, CommonDetailCard, CommonFilterCard, CommonTableCard, CanActionDirective],
  templateUrl: './budget.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Budget extends AccountsListBase {
  protected readonly noun = 'budgets';
  private readonly branchOptions = inject(BranchOptionsService);
  private readonly auth = inject(AuthService);

  readonly filterOptions = computed<FilterOption[]>(() => [
    { key: 'branch', label: 'Branch / Franchise', options: this.branchOptions.names(), multiSelect: true },
    { key: 'source', label: 'Budget Type', options: [...new Set(this.acc.budgets().map(b => b.name))].sort() },
    { key: 'date', label: 'Date' },
  ]);

  columns: TableColumn[] = [
    { key: 'month', header: 'Month', width: '9%' },
    { key: 'branch', header: 'Branch / Franchise', type: 'branch', width: '15%' },
    { key: 'source', header: 'Budget Type', width: '14%' },
    { key: 'account', header: 'Paid From', width: '19%' },
    { key: 'amount', header: 'Budget', width: '11%' },
    { key: 'spent', header: 'Spent', width: '10%' },
    { key: 'left', header: 'Left', width: '10%' },
    { key: 'used', header: 'Used', width: '7%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '5%', sortable: false },
  ];

  override sortActive = '';

  constructor() {
    super();
    this.branchOptions.ensure();
  }

  /** Totals of what the filters leave. */
  get stats(): DetailCardData[] {
    const total = (key: string) => this.filteredRows.reduce((s, r) => s + (r[key] as number), 0);
    const amount = total('__amount');
    const spent = total('__spent');
    const trendText = `${this.filteredRows.length} budgets`;
    return [
      { label: 'Total budget', value: inr(amount), icon: 'bi-wallet2', iconVariant: 'blue', trendText },
      { label: 'Spent', value: inr(spent), icon: 'bi-box-arrow-up', iconVariant: 'orange', trendText: amount ? `${Math.round((spent / amount) * 100)}% used` : '-' },
      { label: 'Left', value: inr(amount - spent), icon: 'bi-cash-stack', iconVariant: 'green', trendText },
      { label: 'Branches', value: String(new Set(this.filteredRows.map(r => r['branch'])).size), icon: 'bi-building', iconVariant: 'purple', trendText: 'with a budget' },
    ];
  }

  private row(b: BranchBudget): TableRow {
    const a = this.acc.bankAccounts().find(x => x.id === b.bankAccountId);
    const used = b.amount > 0 ? Math.round((b.spent / b.amount) * 100) : b.spent > 0 ? 100 : 0;
    return {
      id: b.id,
      month: monthName(b.month), __month: b.month,
      branch: b.branch,
      source: b.name,
      account: a ? `${a.bankName} · ${a.accountNo}` : '-',
      amount: inr(b.amount), __amount: b.amount,
      spent: inr(b.spent), __spent: b.spent,
      left: inr(b.amount - b.spent), __left: b.amount - b.spent,
      used: `${used}%`, __used: used,
      actions: [
        { key: 'view', icon: 'bi-eye-fill', label: 'View', variant: 'primary' },
        ...(this.auth.actionDetails('manage-budget') ? [{ key: 'edit', icon: 'bi-pencil', label: 'Edit', variant: 'primary' as const }] : []),
      ],
    };
  }

  protected allRows(): TableRow[] {
    const from = this.filterState.dateFrom?.slice(0, 7);
    const to = this.filterState.dateTo?.slice(0, 7);
    return this.acc.budgets()
      .filter(b => (!from || b.month >= from) && (!to || b.month <= to))
      .sort((a, b) => b.month.localeCompare(a.month) || a.branch.localeCompare(b.branch) || a.name.localeCompare(b.name))
      .map(b => this.row(b));
  }

  export(format: ExportFormat): void {
    this.exportAs(format, 'budgets', 'Budgets');
  }

  addBudget(): void {
    this.openDialog(BudgetForm, { branch: this.filterState.branch.length === 1 ? this.filterState.branch[0] : '' }, '720px');
  }

  bankAccounts(): void {
    this.openDialog(BankAccounts, { branch: this.filterState.branch.length === 1 ? this.filterState.branch[0] : '' }, '720px');
  }

  open(row: TableRow, action: string): void {
    if (action === 'edit') this.openDialog(BudgetForm, { budgetId: row['id'] }, '720px');
    else this.openDialog(BudgetView, { budgetId: row['id'] }, '820px');
  }
}
