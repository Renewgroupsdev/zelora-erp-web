import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { BalanceSheet } from './balance-sheet';

describe('BalanceSheet', () => {
  it('puts the profit under equity and totals each part', async () => {
    TestBed.configureTestingModule({ imports: [BalanceSheet], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(BalanceSheet);
    TestBed.inject(HttpTestingController).expectOne(r => r.url.includes('reports/balance-sheet')).flush({
      data: {
        as_at: '2026-12-31', year_start: '2026-04-01',
        assets: [{ group: 'Cash-in-Hand', section: 'current_assets', amount: 150, ledgers: [] }],
        liabilities: [{ group: 'Capital Account', section: 'equity', amount: 100, ledgers: [] }],
        retained_earnings: 0, current_year_profit: 50, total_assets: 150, total_liabilities: 150, total_external_liabilities: 0, total_equity: 150, difference: 0, tallies: true,
      },
    });
    await fixture.whenStable();

    expect(fixture.componentInstance.sides().map(s => [s.title, s.parts.map(p => [p.title, p.lines.map(l => l.name), p.total]), s.total])).toEqual([
      ['Liabilities & Equity', [['Equity', ['Capital Account', 'Current year profit'], 150]], 150],
      ['Assets', [['Current assets', ['Cash-in-Hand'], 150]], 150],
    ]);
  });

  it('opens the branch named in the address', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'bs', component: BalanceSheet }])] });
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/bs?branch=Main', BalanceSheet);

    expect([component.view(), component.branch()]).toEqual(['branch', 'Main']);
    component.show('sheet');
    await harness.fixture.whenStable();
    expect([component.view(), component.branch()]).toEqual(['sheet', null]);
  });
});
