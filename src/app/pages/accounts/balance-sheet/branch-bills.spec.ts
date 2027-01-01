import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { BranchBills } from './branch-bills';

describe('BranchBills', () => {
  it('lists the bills and filters them by status and customer', () => {
    TestBed.configureTestingModule({ imports: [BranchBills], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(BranchBills);
    const bill = { date: '2026-12-10', sales: 100, gst: 18, total: 118, received: 0, due: 118 };
    fixture.componentRef.setInput('branch', 'Main');
    fixture.componentRef.setInput('bills', [{ ...bill, id: '1', billNo: 'SB/1', customer: 'Asha', status: 'Unpaid' }, { ...bill, id: '2', billNo: 'SB/2', customer: 'Bala', status: 'Paid' }]);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const shown = () => component.rows.map(r => r['billNo']);

    expect(shown()).toEqual(['SB/1', 'SB/2']);
    component.onFiltersChange({ status: 'Paid', source: null, branch: [], telecaller: null, dateFrom: null, dateTo: null });
    expect(shown()).toEqual(['SB/2']);
    component.onSearch('asha');
    expect(shown()).toEqual([]);
  });
});
