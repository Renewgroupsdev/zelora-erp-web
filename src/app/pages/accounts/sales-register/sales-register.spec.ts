import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { SalesRegister } from './sales-register';

describe('SalesRegister filters', () => {
  it('filters by date, payment status, tax type and GSTIN', () => {
    TestBed.configureTestingModule({ imports: [SalesRegister], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const component = TestBed.createComponent(SalesRegister).componentInstance;
    const bill = { kind: 'Service', date: '2026-12-10', customerName: 'Asha', customerPhone: '9', customerGstin: '', branch: 'Main', status: 'Unpaid', paidAmount: 0, taxType: 'CGST_SGST', items: [{ description: 'PRP', sac: '999722', qty: 1, rate: 100, discountPercent: 0, gstPercent: 18 }] };
    (component as unknown as { acc: { state: { update(fn: (s: any) => any): void } } }).acc.state.update(s => ({
      ...s,
      bills: [{ ...bill, id: '1', billNo: 'A' }, { ...bill, id: '2', billNo: 'B', status: 'Paid', taxType: 'IGST', customerGstin: '33ABCDE1234F1Z5' }],
    }));
    const base = { status: null, source: null, branch: [], telecaller: null, dateFrom: '2026-12-01', dateTo: '2026-12-31', type: null };
    const shown = (f: object) => { component.onFilters({ ...base, ...f }); return component.lines().map(l => l.bill.billNo); };

    expect(shown({})).toEqual(['A', 'B']);
    expect(shown({ status: 'Paid' })).toEqual(['B']);
    expect(shown({ type: 'CGST + SGST' })).toEqual(['A']);
    expect(shown({ type: 'IGST' })).toEqual(['B']);
    expect(shown({ telecaller: 'Without GSTIN' })).toEqual(['A']);
    expect(shown({ dateFrom: '2026-12-11' })).toEqual([]);
  });
});
