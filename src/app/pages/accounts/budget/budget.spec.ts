import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Budget } from './budget';

describe('Budget', () => {
  it('lists the budgets of the months and branches the filters leave, with their totals', () => {
    TestBed.configureTestingModule({ imports: [Budget], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const component = TestBed.createComponent(Budget).componentInstance;
    const budget = (id: string, month: string, branch: string, amount: number) => ({ id, name: 'Office', branch, branchType: 'branch', branchId: 1, month, amount, spent: 10, bankAccountId: '7' });
    (component['acc'] as unknown as { state: { update(fn: (s: any) => any): void } }).state.update(s => ({
      ...s, budgets: [budget('1', '2026-10', 'Main', 100), budget('2', '2026-11', 'Main', 200), budget('3', '2026-11', 'East', 400)],
    }));
    const filters = { status: null, source: null, branch: [] as string[], telecaller: null, dateFrom: null as string | null, dateTo: null as string | null };
    const listed = (change: Partial<typeof filters>) => {
      component.onFiltersChange({ ...filters, ...change });
      return component.rows.map(r => r['id']);
    };

    expect(listed({})).toEqual(['3', '2', '1']);
    expect(listed({ branch: ['Main'] })).toEqual(['2', '1']);
    // A range inside a month still shows that month's budget.
    expect(listed({ dateFrom: '2026-10-15', dateTo: '2026-10-20' })).toEqual(['1']);
    expect(component.stats[2].value).toContain('90');
  });
});
