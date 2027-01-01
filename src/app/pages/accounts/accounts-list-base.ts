import { Directive, computed, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { AccountsService } from '../../shared/common-services/accounts.service';
import { LocalListBase } from '../../shared/components/local-list-base';
import { ModuleTab } from '../../shared/components/module-tabs/module-tabs';
import { isoDate } from '../../shared/utils/format.util';

/** Tab slugs (`tab-...`) are module tabs on Roles & Permissions, everything else is an action. */
export const accountsMay = (auth: AuthService, slug: string): boolean =>
  slug.startsWith('tab-') ? auth.hasTabAccess(slug) : auth.hasActionAccess(slug);

/** The Accounts pages and the Roles & Permissions tab that shows each one. */
export const ACCOUNTS_PAGES = [
  { action: 'tab-accounts-day-book', label: 'Day Book', icon: 'bi-journal-bookmark-fill', path: '/app/accounts/day-book' },
  { action: 'tab-accounts-bills', label: 'Bills', icon: 'bi-receipt', path: '/app/accounts/bills' },
  { action: 'tab-accounts-vouchers', label: 'Vouchers', icon: 'bi-arrow-left-right', path: '/app/accounts/vouchers' },
  { action: 'tab-accounts-expenses', label: 'Expenses', icon: 'bi-wallet2', path: '/app/accounts/expenses' },
  { action: 'tab-accounts-budget', label: 'Budget', icon: 'bi-piggy-bank', path: '/app/accounts/budget' },
  { action: 'tab-accounts-balance-sheet', label: 'Balance Sheet', icon: 'bi-clipboard-data', path: '/app/accounts/balance-sheet' },
  { action: 'tab-accounts-ledgers', label: 'Ledgers', icon: 'bi-journal-text', path: '/app/accounts/ledgers' },
];

/** The Day Book page is also where Cash Book and Sales Register live, so any of the three opens it. */
const DAY_BOOK_ACTIONS = ['tab-accounts-day-book', 'tab-accounts-cash-book', 'tab-accounts-sales-register'];

export const mayOpenAccountsPage = (action: string, may: (action: string) => boolean): boolean =>
  (action === DAY_BOOK_ACTIONS[0] ? DAY_BOOK_ACTIONS : [action]).some(may);

export function accountsTabs(acc: AccountsService, may: (action: string) => boolean): ModuleTab[] {
  // Past days with entries that were never closed - they hold up the next day's opening balance.
  const today = isoDate();
  const openDays = new Set(acc.vouchers().filter(v => v.date < today && !acc.isClosed(v.date)).map(v => v.date)).size;
  const extra: Record<string, Partial<ModuleTab>> = {
    'Day Book': { badge: openDays },
    Bills: { badge: acc.bills().filter(b => b.kind === 'Service' && (b.status === 'Unpaid' || b.status === 'Partially Paid')).length, warn: true },
    Expenses: { badge: acc.expenseRequests().filter(r => r.status === 'Pending Approval').length, warn: true },
  };
  return ACCOUNTS_PAGES.filter(p => mayOpenAccountsPage(p.action, may)).map(({ action, ...tab }) => ({ ...tab, ...extra[tab.label] }));
}

/** Accounts list pages: `source` filter = voucher type / bill kind, `branch` = branch. */
@Directive()
export abstract class AccountsListBase extends LocalListBase {
  protected readonly acc = inject(AccountsService);
  protected override filterFields = { status: 'status', source: 'source', branch: ['branch'] };

  private readonly access = inject(AuthService);
  /** Whether the role holds a tab or action, e.g. to offer the filter bar's Export. */
  may(action: string): boolean {
    return accountsMay(this.access, action);
  }

  readonly tabs = computed<ModuleTab[]>(() => accountsTabs(this.acc, a => this.may(a)));

  constructor() {
    super();
    // Purchases, invoices and payments post vouchers from other modules: re-read on entry in case a live update was missed.
    if (this.acc.loaded() && !this.acc.loading()) void this.acc.load(true);
  }
}
