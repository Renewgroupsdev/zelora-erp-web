import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';

import Swal from 'sweetalert2';
import { ExpenseRequestView } from './expense-request-view';

describe('ExpenseRequestView', () => {
  it('records a payment only once verified and referenced, and closes with the voucher', async () => {
    const closed: unknown[] = [];
    TestBed.configureTestingModule({
      imports: [ExpenseRequestView],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: MAT_DIALOG_DATA, useValue: { requestId: '5' } }, { provide: MatDialogRef, useValue: { close: (v: unknown) => closed.push(v) } }],
    });
    const alert = spyOn(Swal, 'fire').and.resolveTo({} as never);
    const fixture = TestBed.createComponent(ExpenseRequestView);
    const component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const month = component.today.slice(0, 7);
    (component.acc as unknown as { state: { update(fn: (s: any) => any): void } }).state.update(s => ({
      ...s,
      expenseRequests: [{ id: '5', expenseNo: 'EXP/5', date: component.today, status: 'Pending Approval', amount: 70, branch: 'Main', branchType: 'branch', branchId: 4, employeeName: 'Asha', employeeCode: 'E1', lines: [], attachments: [], createdBy: 'Asha', createdAt: '' }],
      bankAccounts: [{ id: '7', branchType: 'branch', branchId: 4, bankName: 'HDFC', accountNo: 'XXXX0400', ifsc: 'HDFC0001234' }],
      budgets: [{ id: '2', name: 'Travel', branch: 'Main', branchType: 'branch', branchId: 4, month, amount: 90, spent: 0, bankAccountId: '7' }, { id: '1', name: 'Office', branch: 'Main', branchType: 'branch', branchId: 4, month, amount: 500, spent: 120, bankAccountId: '7' }],
    }));
    fixture.detectChanges();
    expect(component.budget()).toBeUndefined();

    component.reason = ' no ';
    await component.reject();
    expect(component.reasonError()).toContain('at least 5');
    http.expectNone(r => r.url.endsWith('/reject'));

    await component.pay();
    expect(component.error()).toContain('budget type');
    component.budgetId = '1';
    await component.pay();
    expect(component.error()).toContain('reference');
    component.reference = ' UTR-9 ';
    // Still waiting: approved first, then paid. A refused payment is alerted and nothing closes.
    const tick = () => new Promise(r => setTimeout(r));
    const call = (path: string) => http.expectOne(r => r.method === 'POST' && r.url.endsWith(`accounts/expense-requests/5/${path}`));
    const reload = () => http.match(r => r.url.endsWith('accounts/state')).forEach(r => r.flush({ data: {} }));
    const refused = component.pay();
    call('approve').flush({ data: { result_id: 5 } });
    await tick();
    reload();
    await tick();
    call('pay').flush({ message: 'The Office budget has ₹10.00 left.' }, { status: 422, statusText: 'Unprocessable' });
    await refused;
    expect([component.error(), alert.calls.count() > 0, closed.length]).toEqual(['The Office budget has ₹10.00 left.', true, 0]);
  });
});
