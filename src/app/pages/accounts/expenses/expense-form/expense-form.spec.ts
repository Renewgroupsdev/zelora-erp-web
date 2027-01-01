import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';

import { BranchContextService } from '../../../../shared/common-services/branch-context.service';
import { BranchOptionsService } from '../../../../shared/common-services/branch-options.service';
import { ExpenseForm } from './expense-form';

describe('ExpenseForm', () => {
  let component: ExpenseForm;
  let fixture: ComponentFixture<ExpenseForm>;
  let http: HttpTestingController;
  const canSwitch = signal(false);

  beforeEach(async () => {
    canSwitch.set(false);
    await TestBed.configureTestingModule({
      imports: [ExpenseForm],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        { provide: BranchContextService, useValue: { canSwitch, ownUnit: signal({ type: 'branch', id: 4, name: 'Madurai' }), selection: signal({ type: 'branch', id: 4 }) } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ExpenseForm);
    component = fixture.componentInstance;
    const ledgers = [['1', 'L-HDFC', 'HDFC Bank', 'Bank Accounts'], ['2', 'L-MAT', 'Materials', 'Indirect Expenses'], ['3', 'L-TRAVEL', 'Travel', 'Indirect Expenses']]
      .map(([id, code, name, group]) => ({ id, code, name, group, openingBalance: 100 }));
    (component.acc as unknown as { state: { update(fn: (s: any) => any): void } }).state.update(s => ({ ...s, ledgers }));
    (TestBed.inject(BranchOptionsService) as unknown as { apply(rows: unknown[]): void }).apply([{ id: 4, type: 'branch', key: 'branch:4', name: 'Madurai', shortName: 'Madurai', code: '' }, { id: 5, type: 'branch', key: 'branch:5', name: 'Salem', shortName: 'Salem', code: '' }]);
    fixture.detectChanges();
  });

  it("fills in the employee's own branch and locks it, unless the login may switch", () => {
    expect([component.branch(), component.branchLocked()]).toEqual(['Madurai', true]);
    expect(fixture.nativeElement.querySelector('#ef-branch').tagName).toBe('INPUT');
    canSwitch.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#ef-branch').tagName).toBe('SELECT');
  });

  it('shows the next bill number, and no quantity or voucher type tabs', async () => {
    http.expectOne(r => r.url.includes('accounts/expenses/next-no')).flush({ data: { expense_no: 'EXP/26-27/0005' } });
    await fixture.whenStable();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector<HTMLInputElement>('#ef-no')!.value).toBe('EXP/26-27/0005');
    expect(el.textContent).not.toContain('Paid from');
    expect(el.querySelector('.type-bar')).toBeNull();
    expect(el.textContent).not.toContain('Qty');
    expect(Array.from(el.querySelectorAll('app-bill-uploads option')).map(o => o.textContent)).toEqual(['Bill / Invoice', 'Receipt']);
  });

  const asha = { id: 9, code: 'EMP-9', name: 'Asha', branch_type: 'branch', branch_id: 4, banks: [{ id: null as number | null, bank_name: 'HDFC', account_no: 'XXXX9012', ifsc: 'HDFC0001234', is_primary: true }] };
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); await fixture.whenStable(); };
  const value = (id: string) => (fixture.nativeElement.querySelector(id) as HTMLInputElement).value;

  const list = (own_id: number | null) => http.expectOne(r => r.url.endsWith('accounts/expenses/employees')).flush({ data: { own_id, employees: own_id ? [{ id: 9, code: 'EMP-9', name: 'Asha' }] : [{ id: 9, code: 'EMP-9', name: 'Asha' }, { id: 1, code: 'EMP-1', name: 'Ravi' }] } });
  const trigger = (): HTMLButtonElement => fixture.nativeElement.querySelector('#ef-employee');

  it('searches the employees by name or code when the login is not an employee, and shows their bank details in step 2', async () => {
    list(null);
    await settle();
    component.next();
    expect(component.error()).toContain('Choose the employee');
    expect(trigger().disabled).toBe(false);
    trigger().click();
    fixture.detectChanges();
    const options = () => Array.from(fixture.nativeElement.querySelectorAll('.ss-opt-label') as NodeListOf<HTMLElement>).map(o => o.textContent);
    expect(options()).toEqual(['Asha - EMP-9', 'Ravi - EMP-1']);
    const search: HTMLInputElement = fixture.nativeElement.querySelector('.ss-search input');
    search.value = 'emp-9';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(options()).toEqual(['Asha - EMP-9']);
    fixture.nativeElement.querySelector('.ss-opt').click();
    http.expectOne(r => r.url.endsWith('accounts/expenses/employee/9')).flush({ data: asha });
    await settle();
    expect(trigger().textContent).toContain('Asha - EMP-9');

    Object.assign(component.lines[0], { ledgerId: '2', amount: 10 });
    component.next();
    await settle();
    expect(['#ef-bank', '#ef-acno', '#ef-ifsc'].map(value)).toEqual(['HDFC', 'XXXX9012', 'HDFC0001234']);
    expect(fixture.nativeElement.querySelector('#ef-choose').textContent).toContain('HDFC · XXXX9012 - Primary');

    // A new account is checked, saved, and chosen.
    component.addingBank.set(true);
    component.newBank = { bankName: 'SBI', accountNo: '12', ifsc: 'sbin0001234', primary: false };
    void component.addBank();
    expect(component.bankError()).toContain('6-20 digits');
    void component.save();
    expect(component.error()).toContain('Save the new bank details first');
    component.newBank.accountNo = '5555 6666 777';
    void component.addBank();
    const post = http.expectOne(r => r.url.endsWith('accounts/expenses/employee/9/banks'));
    expect(post.request.body).toEqual({ bank_name: 'SBI', account_no: '55556666777', ifsc: 'SBIN0001234', is_primary: false });
    const sbi = { id: 3, bank_name: 'SBI', account_no: 'XXXXXXX6777', ifsc: 'SBIN0001234', is_primary: false };
    post.flush({ data: { result_id: 3, banks: [...asha.banks, sbi] } });
    await settle();
    expect([value('#ef-acno'), component.bank()?.id, component.addingBank()]).toEqual(['XXXXXXX6777', 3, false]);

    // Made primary, it moves to the front and stays chosen.
    Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(b => b.textContent!.includes('Set as primary'))!.click();
    const put = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('accounts/expenses/employee/9/primary-bank'));
    expect(put.request.body).toEqual({ bank_account_id: 3 });
    put.flush({ data: { banks: [{ ...sbi, is_primary: true }, { ...asha.banks[0], is_primary: false }] } });
    await settle();
    expect([component.bankIndex(), value('#ef-acno'), component.bank()?.is_primary]).toEqual([0, 'XXXXXXX6777', true]);

    component.back();
    void component.chooseEmployee(1);
    http.expectOne(r => r.url.endsWith('accounts/expenses/employee/1')).flush({ message: 'Not allowed' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect([component.employee(), component.employeeError()]).toEqual([null, 'Not allowed']);
  });

  it('sends the expense with a reference bill no only on the document that has one', async () => {
    // A signed-in employee is set by itself and cannot be changed.
    list(9);
    await new Promise(done => setTimeout(done));
    http.expectOne(r => r.url.endsWith('accounts/expenses/employee/9')).flush({ data: asha });
    await settle();
    fixture.detectChanges(); // ngModel hands its value and disabled state over one tick later
    expect([trigger().textContent!.includes('Asha - EMP-9'), trigger().disabled]).toEqual([true, true]);
    void component.save();
    expect(component.error()).toContain('at least one expense');
    component.lines[0].description = 'Cotton';
    void component.save();
    expect(component.error()).toContain('expense type');

    component.lines[0].ledgerId = '2';
    component.lines[0].amount = 150;
    expect(component.total()).toBe(150);
    const pdf = (name: string) => new File(['x'], name, { type: 'application/pdf' });
    component.bills.set([{ type: 'Receipt', referenceNo: ' SHOP-7 ', file: pdf('a.pdf') }, { type: 'Bill / Invoice', file: pdf('b.pdf') }]);
    void component.save();

    const body = http.expectOne(r => r.method === 'POST' && r.url.endsWith('accounts/expense-requests')).request.body as FormData;
    expect(['branch_type', 'branch_id', 'employee_id', 'expense_lines[0][ledger_id]', 'expense_lines[0][qty]', 'expense_lines[0][rate]', 'attachments[0][type]', 'attachments[0][reference_no]'].map(k => body.get(k)))
      .toEqual(['branch', '4', '9', '2', '1', '150', 'Receipt', 'SHOP-7']);
    expect([body.has('paid_from'), body.has('attachments[1][reference_no]'), body.has('employee_bank_account_id')]).toEqual([false, false, false]);
  });

  it('saves without any bill uploaded', async () => {
    list(9);
    await new Promise(done => setTimeout(done));
    http.expectOne(r => r.url.endsWith('accounts/expenses/employee/9')).flush({ data: asha });
    await settle();
    expect(fixture.nativeElement.querySelector('app-bill-uploads').textContent).toContain('(optional)');
    Object.assign(component.lines[0], { ledgerId: '2', amount: 40 });
    component.next();
    expect([component.error(), component.step()]).toEqual([null, 2]);
    void component.save();
    const body = http.expectOne(r => r.method === 'POST' && r.url.endsWith('accounts/expense-requests')).request.body;
    expect([component.error(), body.employee_id, 'attachments' in body]).toEqual([null, 9, false]);
  });

  it('asks for the journey, the ticket and its upload only on a Travel expense', async () => {
    list(9);
    await new Promise(done => setTimeout(done));
    http.expectOne(r => r.url.endsWith('accounts/expenses/employee/9')).flush({ data: asha });
    await settle();
    const travel = () => fixture.nativeElement.querySelector('.travel');
    Object.assign(component.lines[0], { ledgerId: '2', amount: 40 });
    fixture.detectChanges();
    expect(travel()).toBeNull();

    component.lines[0].ledgerId = '3';
    fixture.detectChanges();
    expect(Array.from(travel().querySelectorAll('option') as NodeListOf<HTMLElement>).map(o => o.textContent)).toEqual(['Choose', 'Bus', 'Flight', 'Train']);
    expect(fixture.nativeElement.querySelector('app-bill-uploads').textContent).toContain('required');
    const t = component.lines[0].travel;
    const next = () => { component.next(); return component.error(); };
    expect(next()).toContain('From');
    t.from = 'Chennai';
    expect(next()).toContain('To');
    t.to = 'chennai ';
    t.by = 'Train';
    expect(next()).toContain('ticket no');
    t.ticketNo = 'PNR-1';
    expect(next()).toContain('same place');
    t.to = 'Madurai';
    expect(next()).toContain('Upload the ticket');
    component.bills.set([{ type: 'Receipt', file: new File(['x'], 't.pdf', { type: 'application/pdf' }) }]);
    expect([next(), component.step()]).toEqual([null, 2]);
    void component.save();
    const body = http.expectOne(r => r.method === 'POST' && r.url.endsWith('accounts/expense-requests')).request.body as FormData;
    expect(['travel_from', 'travel_to', 'travel_by', 'ticket_no'].map(k => body.get(`expense_lines[0][${k}]`))).toEqual(['Chennai', 'Madurai', 'Train', 'PNR-1']);
  });
});
