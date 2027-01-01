import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';

import { VoucherForm } from './voucher-form';

describe('VoucherForm', () => {
  it('looks up every expense by bill no, and pays an "Other" from a name and expense lines', async () => {
    TestBed.configureTestingModule({
      imports: [VoucherForm],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: MatDialogRef, useValue: { close: () => undefined } }],
    });
    const fixture = TestBed.createComponent(VoucherForm);
    const component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const request = (id: string, status: string) => ({ id, expenseNo: `EXP/${id}`, status, amount: 70, employeeName: 'Asha', lines: [], attachments: [] });
    (component.acc as unknown as { state: { update(fn: (s: any) => any): void } }).state.update(s => ({
      ...s,
      ledgers: [{ id: '1', code: 'L-CASH', name: 'Cash', group: 'Cash-in-Hand' }, { id: '9', code: 'L-OTHER', name: 'Other Payments', group: 'Indirect Expenses' }],
      expenseRequests: [request('2', 'Pending Approval'), request('3', 'Paid'), request('4', 'Rejected')],
      vouchers: [{ id: '8', voucherNo: 'PMT/8', expenseNo: 'EXP/1', paidTo: 'Ravi', entries: [] }],
    }));
    fixture.detectChanges();
    expect(component.expenses().map(o => [o.value, o.hint])).toEqual([['2', 'Pending'], ['3', 'Paid'], ['4', 'Rejected'], ['voucher:8', 'Paid']]);

    component.setType('Other');
    fixture.detectChanges();
    http.expectOne(r => r.url.includes('vouchers/next-payment-no')).flush({ data: { voucher_no: 'PMT/26-27/0004' } });
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    const ref = fixture.nativeElement.querySelector('#vf-ref') as HTMLInputElement;
    expect([ref.value, ref.disabled]).toEqual(['PMT/26-27/0004', true]);

    component.branch = '';
    void component.save();
    expect(component.error()).toContain('name');
    component.paidTo = 'Kumar';
    void component.save();
    expect(component.error()).toContain('at least one payment line');
    component.lines[0].description = 'Cab';
    void component.save();
    expect(component.error()).toContain('Select the details');
    const post = spyOn(component.acc, 'postVoucher').and.resolveTo('refused');
    Object.assign(component.lines[0], { ledgerId: '9', amount: 250 });
    await component.save();
    expect(post.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ type: 'Payment', mode: 'Cash', paidTo: 'Kumar', entries: [{ ledgerId: '9', debit: 250, credit: 0 }, { ledgerId: '1', debit: 0, credit: 250 }] }));
  });
});
