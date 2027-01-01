import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { AccountsService } from '../../../shared/common-services/accounts.service';
import { BranchContextService } from '../../../shared/common-services/branch-context.service';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';
import { ModuleTab, ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { PageLoader } from '../../../shared/components/page-loader/page-loader';
import { downloadExcel, escapeHtml, printDocument } from '../../../shared/utils/export.util';
import { displayDate, inr, isoDate } from '../../../shared/utils/format.util';
import { accountsMay, accountsTabs } from '../accounts-list-base';
import { LedgerStatement } from '../ledgers/ledger-statement/ledger-statement';
import { BooksKind, BooksPanel } from './books-panel';
import { BranchProfit } from './branch-profit';

type View = 'sheet' | 'branch' | BooksKind;

type Section = 'current_assets' | 'non_current_assets' | 'current_liabilities' | 'non_current_liabilities' | 'equity';
interface LedgerAmount { id: number; name: string; amount: number; }
interface GroupAmount { group: string; section: Section; amount: number; ledgers: LedgerAmount[]; }
interface Sheet {
  as_at: string;
  year_start: string;
  assets: GroupAmount[];
  liabilities: GroupAmount[];
  retained_earnings: number;
  current_year_profit: number;
  total_assets: number;
  total_liabilities: number;
  total_external_liabilities: number;
  total_equity: number;
  difference: number;
  tallies: boolean;
}

interface Line { name: string; amount: number; ledgers: LedgerAmount[]; }
/** A group's slice of its side's composition bar. */
export interface Share { name: string; amount: number; percent: number; color: string; }
interface Part { title: string; lines: Line[]; total: number; }
interface Side { title: string; parts: Part[]; total: number; }

/** One fixed colour per group, so a group keeps its colour whatever its size. Validated categorical order. */
const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'];
const COLOR_ORDER: Record<string, number> = {
  'Stock-in-Hand': 0, 'Bank Accounts': 1, 'Cash-in-Hand': 2, 'Sundry Debtors': 3, 'Supplier Advances': 4, 'GST Input Credit': 5, 'Loans and Advances': 6, 'Fixed Assets': 7,
  'Current year profit': 0, 'Current year loss': 0, 'Capital Account': 1, 'Duties & Taxes': 2, 'Sundry Creditors': 3, 'Customer Advances': 4, Loans: 5, 'Retained earnings (previous years)': 6,
};
const colorOf = (name: string): string => SERIES[COLOR_ORDER[name] ?? 7];

/** Liabilities and capital against assets as on a date. The server works out the totals; ledgers open under their group. */
@Component({
  selector: 'app-balance-sheet',
  standalone: true,
  imports: [FormsModule, RouterLink, MatDialogModule, AutoModuleTabs, ModuleTabs, PageLoader, BranchProfit, BooksPanel],
  templateUrl: './balance-sheet.html',
  styleUrls: ['../../../shared/styles/erp-page.scss', './balance-sheet.scss'],
})
export class BalanceSheet {
  protected readonly acc = inject(AccountsService);
  private readonly auth = inject(AuthService);
  private readonly scope = inject(BranchContextService);
  private readonly dialog = inject(MatDialog);

  /** Opening balances are for the whole business, so one branch / franchise has no balance sheet of its own. */
  readonly branchView = computed(() => this.scope.selection().type !== 'all' || (this.scope.canSwitch() && !this.scope.allAccess()));
  readonly tabs = computed<ModuleTab[]>(() => accountsTabs(this.acc, a => accountsMay(this.auth, a)));

  readonly today = isoDate();
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap);
  /** The branch opened in Branch Profit & Loss, from `?branch=`. */
  readonly branch = computed(() => this.params()?.get('branch') ?? null);
  readonly view = signal<View>(this.route.snapshot.queryParamMap.has('branch') ? 'branch' : 'sheet');
  /** Branch profit / loss runs from here to the "As on" date: the financial year's 1 April until changed. */
  private readonly pickedFrom = signal<string | null>(null);
  readonly from = computed(() => {
    const to = this.asOn();
    const picked = this.pickedFrom();
    return picked && picked <= to ? picked : `${Number(to.slice(0, 4)) - (Number(to.slice(5, 7)) < 4 ? 1 : 0)}-04-01`;
  });
  private readonly branchProfit = viewChild(BranchProfit);
  readonly asOn = signal(this.today);
  readonly sheet = signal<Sheet | null>(null);
  readonly error = signal<string | null>(null);
  readonly open = signal<string[]>([]);
  readonly inr = inr;
  readonly displayDate = displayDate;

  readonly sides = computed<Side[]>(() => {
    const s = this.sheet();
    if (!s) return [];
    const part = (title: string, rows: GroupAmount[], section: Section, extra: Line[] = []): Part => {
      const lines: Line[] = [...rows.filter(r => r.section === section).map(r => ({ name: r.group, amount: r.amount, ledgers: r.ledgers })), ...extra];
      return { title, lines, total: Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100 };
    };
    const earnings: Line[] = [
      ...(s.retained_earnings ? [{ name: 'Retained earnings (previous years)', amount: s.retained_earnings, ledgers: [] }] : []),
      { name: s.current_year_profit < 0 ? 'Current year loss' : 'Current year profit', amount: s.current_year_profit, ledgers: [] },
    ];
    return [
      {
        title: 'Liabilities & Equity',
        parts: [
          part('Current liabilities', s.liabilities, 'current_liabilities'),
          part('Long-term liabilities', s.liabilities, 'non_current_liabilities'),
          part('Equity', s.liabilities, 'equity', earnings),
        ].filter(p => p.lines.length),
        total: s.total_liabilities,
      },
      {
        title: 'Assets',
        parts: [part('Current assets', s.assets, 'current_assets'), part('Fixed assets', s.assets, 'non_current_assets')].filter(p => p.lines.length),
        total: s.total_assets,
      },
    ];
  });

  /** What each side is made of. A negative figure (a loss) has no slice; it still shows in the list. */
  readonly shares = computed(() => new Map(this.sides().map(side => {
    const lines = side.parts.flatMap(p => p.lines).filter(l => l.amount > 0);
    const total = lines.reduce((sum, l) => sum + l.amount, 0);
    return [side.title, lines.map((l): Share => ({ name: l.name, amount: l.amount, percent: (l.amount / total) * 100, color: colorOf(l.name) }))];
  })));
  readonly colorOf = colorOf;

  percentOf(side: string, name: string): number {
    return this.shares().get(side)?.find(s => s.name === name)?.percent ?? 0;
  }

  /** The ledger's vouchers of the financial year, up to the sheet's date; each voucher opens from there. */
  openLedger(id: number): void {
    const s = this.sheet();
    if (s) this.dialog.open(LedgerStatement, { data: { ledgerId: String(id), from: s.year_start, to: s.as_at }, width: '920px', maxWidth: '96vw' });
  }

  constructor() {
    void this.load();
  }

  may(action: string): boolean {
    return accountsMay(this.auth, action);
  }

  readonly books: { key: BooksKind; label: string }[] = [
    { key: 'assets', label: 'Fixed Assets' }, { key: 'loans', label: 'Loans' }, { key: 'packages', label: 'Packages' }, { key: 'years', label: 'Year Close' },
  ];
  readonly booksKind = computed(() => this.books.find(b => b.key === this.view())?.key ?? null);

  /** The same date a year earlier, shown beside each group when asked. */
  readonly compare = signal(false);
  readonly previous = signal<Sheet | null>(null);
  readonly previousDate = computed(() => {
    const [y, m, day] = this.asOn().split('-').map(Number);
    // 29 February has no twin in the year before.
    return `${y - 1}-${String(m).padStart(2, '0')}-${String(m === 2 && day === 29 ? 28 : day).padStart(2, '0')}`;
  });
  private readonly previousAmounts = computed(() => {
    const p = this.previous();
    if (!p) return new Map<string, number>();
    const earnings: [string, number][] = [['Retained earnings (previous years)', p.retained_earnings], [p.current_year_profit < 0 ? 'Current year loss' : 'Current year profit', p.current_year_profit]];
    return new Map<string, number>([...[...p.assets, ...p.liabilities].map(g => [g.group, g.amount] as [string, number]), ...earnings]);
  });

  previousOf(name: string): number {
    return this.previousAmounts().get(name) ?? 0;
  }

  /** The chosen account group; '' shows every group. Totals stay the whole sheet's. */
  readonly group = signal('');
  readonly groupNames = computed(() => this.sides().flatMap(s => s.parts.flatMap(p => p.lines.map(l => l.name))));

  /** Financial years to jump to, newest first. */
  readonly years = Array.from({ length: 5 }, (_, i) => Number(this.today.slice(0, 4)) - (Number(this.today.slice(5, 7)) < 4 ? 1 : 0) - i);
  readonly year = computed(() => Number(this.asOn().slice(0, 4)) - (Number(this.asOn().slice(5, 7)) < 4 ? 1 : 0));

  pickYear(year: number): void {
    const end = `${year + 1}-03-31`;
    this.setDate(end < this.today ? end : this.today);
  }

  setCompare(on: boolean): void {
    this.compare.set(on);
    void this.load();
  }

  refresh(): void {
    void this.load();
  }

  show(view: View): void {
    this.view.set(view);
    // Entries made in the registers change the sheet.
    if (view === 'sheet') void this.load();
    if (this.branch()) void this.router.navigate([], { relativeTo: this.route, queryParams: {} });
  }

  setDate(value: string): void {
    if (!value || value > this.today) return;
    this.asOn.set(value);
    void this.load();
  }

  setFrom(value: string): void {
    if (value && value <= this.asOn()) this.pickedFrom.set(value);
  }

  toggle(name: string): void {
    this.open.update(list => list.includes(name) ? list.filter(n => n !== name) : [...list, name]);
  }

  private async load(): Promise<void> {
    if (this.branchView()) return;
    const date = this.asOn();
    this.error.set(null);
    this.sheet.set(null);
    this.previous.set(null);
    const res = await this.acc.read(`reports/balance-sheet?to=${date}`);
    if (date !== this.asOn()) return; // an older date answering late
    if (typeof res === 'string') this.error.set(res);
    else this.sheet.set(res.data);
    if (!this.compare()) return;
    const earlier = await this.acc.read(`reports/balance-sheet?to=${this.previousDate()}`);
    if (date === this.asOn() && typeof earlier !== 'string') this.previous.set(earlier.data);
  }

  /** Every group with its ledgers, both sides, then the totals. */
  private rows(): { side: string; particulars: string; amount: number; previous?: number }[] {
    const compared = this.previous() !== null;
    return this.sides().flatMap(side => [
      ...side.parts.flatMap(p => [
        ...p.lines.flatMap(l => [
          { side: side.title, particulars: l.name, amount: l.amount, ...(compared ? { previous: this.previousOf(l.name) } : {}) },
          ...l.ledgers.map(x => ({ side: side.title, particulars: `    ${x.name}`, amount: x.amount })),
        ]),
        { side: side.title, particulars: `Total ${p.title.toLowerCase()}`, amount: p.total },
      ]),
      { side: side.title, particulars: `Total ${side.title}`, amount: side.total },
    ]);
  }

  exportExcel(): void {
    if (this.view() === 'branch') return this.branchProfit()?.exportExcel();
    downloadExcel(`balance-sheet-${this.asOn()}`, [{
      name: 'Balance Sheet',
      titleRows: ['Renew Plus Hair and Skin Care Pvt Ltd', `Balance Sheet as on ${displayDate(this.asOn())}`],
      columns: [{ header: 'Side', key: 'side', width: 24 }, { header: 'Particulars', key: 'particulars', width: 40 }, { header: 'Amount', key: 'amount', width: 18 }, ...(this.previous() ? [{ header: `As on ${displayDate(this.previousDate())}`, key: 'previous', width: 22 }] : [])],
      rows: this.rows(),
    }]);
  }

  exportPdf(): void {
    if (this.view() === 'branch') return this.branchProfit()?.exportPdf();
    const body = this.rows().map(r => `<tr><td>${escapeHtml(r.side)}</td><td style="white-space: pre">${escapeHtml(r.particulars)}</td><td class="num">${escapeHtml(inr(r.amount))}</td></tr>`).join('');
    printDocument('Balance Sheet', `<div class="doc-head"><h1>Balance Sheet</h1><p>As on ${displayDate(this.asOn())}</p></div><table><thead><tr><th>Side</th><th>Particulars</th><th class="num">Amount</th></tr></thead><tbody>${body}</tbody></table>`);
  }
}
