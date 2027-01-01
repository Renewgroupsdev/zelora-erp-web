import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { Bills } from './bills';
import { serviceSaleBill } from '../sales-register/sales-register.util';

describe('Bills', () => {
  let component: Bills;
  let fixture: ComponentFixture<Bills>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Bills],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(Bills);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('lists vendor purchase bills with the product bills, and treatment bills with the service bills', () => {
    component.purchases.set([{ id: 7, grn_no: 'GRN/1', invoice_no: 'V-9', date: '2026-12-01', due_date: '2026-12-31', vendor_id: 3, vendor: 'Derma Supplies', vendor_gstin: '33ABCDE1234F1Z5', branch: 'Main', net: 1180, debit_notes: 0, paid: 0, balance: 1180, status: 'Unpaid', overdue: false }]);
    component.treatments.set([serviceSaleBill({ voucher_id: 4, date: '2026-12-02', number: 'INV-1', customer: 'Asha', description: 'Treatment invoice', sac: '999722', taxable: 100, cgst: 9, sgst: 9, igst: 0, paid: 50 })]);

    component.setView('Product');
    expect(component.rows.map(r => [r['billNo'], r['source'], r['gstin'], r['flow']])).toEqual([['GRN/1', 'Purchase', '33ABCDE1234F1Z5', 'Debit']]);
    expect((component.rows[0]['actions'] as { key: string }[]).map(a => a.key)).toContain('pay');

    component.overdueOnly.set(true);
    component.refresh();
    expect(component.rows).toEqual([]);

    component.setView('Service');
    expect(component.rows.map(r => [r['billNo'], r['source'], r['__total'], r['flow'], r['status'], r['__balance']])).toEqual([['INV-1', 'Treatment', 118, 'Credit', 'Partially Paid', 68]]);

    component.setView('Proforma');
    expect(component.rows).toEqual([]);
  });

  it('offers the receipts and the tax invoice of a fully paid proforma', () => {
    const acc = (component as unknown as { acc: { state: { update(fn: (s: any) => any): void } } }).acc;
    const bill = { date: '2026-12-01', dueDate: null, customerName: 'Asha', customerPhone: '', customerAddress: '', customerGstin: '', branch: 'Main', notes: '', createdBy: '', createdAt: '2026-12-01', paidAmount: 118, items: [{ description: 'Facial', sac: '999722', qty: 1, rate: 100, discountPercent: 0, gstPercent: 18 }] };
    const receipt = (id: string) => ({ id, voucherNo: `RCT/${id}`, type: 'Receipt', date: '2026-12-01', entries: [], narration: '', billId: '1', branch: 'Main', createdBy: '', createdAt: '' });
    acc.state.update(s => ({ ...s, vouchers: [receipt('10'), receipt('11')], bills: [{ ...bill, id: '1', billNo: 'PF/1', kind: 'Proforma', status: 'Converted', convertedToId: '2' }, { ...bill, id: '2', billNo: 'SB/1', kind: 'Service', status: 'Paid', convertedFromId: '1' }] }));

    const keys = () => (component.rows[0]['actions'] as { key: string }[]).map(a => a.key);
    component.setView('Proforma');
    expect([component.rows[0]['source'], component.rows[0]['invoice']]).toEqual(['Service', 'SB/1']);
    expect(keys()).toEqual(['view', 'receipts', 'invoice']);
    component.setView('Service');
    expect(keys()).toEqual(['view', 'receipts', 'invoice']);
  });
});
