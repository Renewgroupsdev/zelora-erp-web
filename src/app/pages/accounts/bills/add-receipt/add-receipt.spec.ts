import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { AddReceipt } from './add-receipt';

describe('AddReceipt', () => {
  it('shows the unpaid bills of the looked-up party and will not take more than the balance', async () => {
    TestBed.configureTestingModule({
      imports: [AddReceipt],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: MAT_DIALOG_DATA, useValue: { view: 'Service', purchases: [] } }, { provide: MatDialogRef, useValue: {} }],
    });
    const component = TestBed.createComponent(AddReceipt).componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const bill = (id: string, paidAmount: number) => ({ id, billNo: `SB/${id}`, kind: 'Service', date: '2026-12-01', customerName: 'Asha', customerPhone: '9000000001', branch: 'Main', status: 'Unpaid', paidAmount, items: [{ description: 'PRP', sac: '999722', qty: 1, rate: 100, discountPercent: 0, gstPercent: 0 }] });
    (component.acc as unknown as { state: { update(fn: (s: any) => any): void } }).state.update(s => ({ ...s, bills: [bill('1', 40), bill('2', 100), bill('3', 0)] }));

    component.query = '9000000001';
    const finding = component.find();
    http.expectOne(r => r.url.includes('/accounts/bill-lookup?q=9000000001')).flush({ data: { bill_ids: [1, 2], vendor_ids: [] } });
    await finding;

    // Bill 2 is paid up and bill 3 is someone else's: one left, chosen with its balance filled in.
    expect([component.results()!.map(b => b.key), component.amount]).toEqual([['1'], 60]);
    component.amount = 70;
    await component.save();
    expect(component.error()).toContain('between');
    component.amount = 25;
    expect(component.left()).toBe(35);
  });
});
