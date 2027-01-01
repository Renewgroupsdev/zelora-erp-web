import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AuthService } from '../../../core/auth/auth.service';
import { Expenses } from './expenses';

describe('Expenses', () => {
  it('lists unpaid requests and paid expense vouchers, once each', () => {
    TestBed.configureTestingModule({ imports: [Expenses], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    // The role has the Expenses and Budget tabs only.
    spyOn(TestBed.inject(AuthService), 'hasTabAccess').and.callFake(a => a === 'tab-accounts-expenses' || a === 'tab-accounts-budget');
    const fixture = TestBed.createComponent(Expenses);
    const component = fixture.componentInstance;
    const voucher = { type: 'Payment', date: '2026-12-01', narration: '', mode: 'Cash', branch: 'Main', createdBy: 'Asha', createdAt: '2026-12-01', entries: [{ ledgerId: '2', debit: 50, credit: 0 }, { ledgerId: '1', debit: 0, credit: 50 }] };
    (component as unknown as { acc: { state: { update(fn: (s: any) => any): void } } }).acc.state.update(s => ({
      ...s,
      ledgers: [{ id: '2', name: 'Travel', group: 'Indirect Expenses', openingBalance: 0 }],
      vouchers: [
        { ...voucher, id: '8', voucherNo: 'PMT/8' },
        { ...voucher, id: '9', voucherNo: 'PMT/9', expenseNo: 'EXP/1', expenseLines: [{ ledgerId: '2', description: 'Auto', qty: 1, rate: 50, amount: 50 }], attachments: [{ id: '1', type: 'Receipt', name: 'a.pdf', referenceNo: 'R-1' }, { id: '2', type: 'Receipt', name: 'b.pdf' }] },
      ],
      expenseRequests: ['Approved', 'Paid'].map((status, i) => ({ id: `r${i}`, expenseNo: `EXP/${i + 2}`, date: '2026-12-02', status, amount: 70, branch: 'Main', employeeName: 'Asha', employeeCode: 'E1', lines: [{ ledgerId: '2', description: '', qty: 1, rate: 70, amount: 70 }], attachments: [], createdBy: 'Asha', createdAt: '2026-12-02' })),
    }));
    fixture.detectChanges();
    expect(component.rows.map(r => [r['billNo'], r['reference'], r['expense'], r['__amount']])).toEqual([['EXP/2', '-', 'Travel', 70], ['EXP/1', 'R-1', 'Travel', 50]]);
    expect(component.rows.map(r => r['status'])).toEqual(['Approved', 'Paid']);
    expect(component.tabs().map(t => t.label)).toEqual(['Expenses', 'Budget']);
  });
});
