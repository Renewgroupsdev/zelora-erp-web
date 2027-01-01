import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { BillForm } from './bill-form';

describe('BillForm', () => {
  let component: BillForm;
  let fixture: ComponentFixture<BillForm>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BillForm],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: MAT_DIALOG_DATA, useValue: {} }, { provide: MatDialogRef, useValue: { close: () => undefined, afterClosed: () => ({ subscribe: () => undefined }) } }],
    }).compileComponents();

    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(BillForm);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('offers retail products to a customer and every product to a vendor', () => {
    const c = component as unknown as { products: { set(v: unknown): void }; purchase: { state: { update(fn: (s: any) => any): void } } };
    spyOn(component.acc, 'branchKey').and.returnValue('branch:1');
    component.branch = 'Main';
    c.products.set([{ code: 'R1', name: 'Sunscreen', product_type: 'Retail' }, { code: 'C1', name: 'Gloves', product_type: 'Consumables' }]);
    c.purchase.state.update(s => ({ ...s, stock: [{ storeKey: 'branch:1', productCode: 'R1', productId: '1', qty: 3 }, { storeKey: 'branch:1', productCode: 'C1', productId: '2', qty: 5 }] }));
    expect(component.stocked().map(s => s.product.name)).toEqual(['Sunscreen']);

    component.customerName = 'Asha';
    expect(component.error()).toBe('Choose a product on every line.');
    component.items = [{ productId: 2, description: 'Gloves', sac: '', qty: 1, rate: 10, discountPercent: 0, gstPercent: 18 }];
    expect(component.error()).toBe('Gloves is not a retail product in stock at Main.');

    component.setParty('vendor');
    expect(component.stocked().map(s => s.product.name)).toEqual(['Sunscreen', 'Gloves']);
    component.customerName = 'Derma Traders';
    component.items = [{ productId: 2, description: 'Gloves', sac: '', qty: 6, rate: 10, discountPercent: 0, gstPercent: 18 }];
    expect(component.error()).toBe('Gloves: only 5 in stock at Main.');
    component.items[0].qty = 5;
    expect(component.error()).toBeNull();
  });

  it('loads the customer and their earlier bills from a full mobile number, and copies the items', fakeAsync(() => {
    const acc = component.acc as unknown as { state: { update(fn: (s: any) => any): void } };
    const bill = { kind: 'Service', dueDate: null, customerName: 'Asha Rao', customerPhone: '9840012345', customerAddress: '', customerGstin: '', branch: 'Main', notes: '', createdBy: '', createdAt: '', partyType: 'customer', items: [{ productId: 9, description: 'Serum', sac: '3304', qty: 2, rate: 100, discountPercent: 0, gstPercent: 18 }] };
    acc.state.update(s => ({ ...s, bills: [
      { ...bill, id: '1', billNo: 'SB/1', date: '2026-12-01', status: 'Partially Paid', paidAmount: 36, partyId: 5 },
      { ...bill, id: '3', kind: 'Proforma', billNo: 'PF/3', date: '2026-11-20', status: 'Draft', paidAmount: 0, partyId: 5 },
      { ...bill, id: '2', billNo: 'SB/2', date: '2026-12-02', status: 'Paid', paidAmount: 236, partyId: 6 },
    ] }));

    component.onSearch('9840012345');
    tick(300);
    http.match(r => r.url.includes('customers?')).forEach(r => r.flush({ data: { data: [{ id: 5, customer_code: 'CUS-5', name: 'Asha Rao', mobile_no: '9840012345', address: 'Chennai' }] } }));

    expect(component.party()?.code).toBe('CUS-5');
    expect([component.customerName, component.customerPhone, component.customerAddress]).toEqual(['Asha Rao', '9840012345', 'Chennai']);
    expect(component.history().map(b => b.billNo)).toEqual(['SB/1', 'PF/3']);
    expect(component.summary()).toEqual({ bills: 1, billed: 236, due: 200, openProformas: 1 });
    expect(component.canCopy(component.history()[0])).toBeTrue();
    component.useItems(component.history()[0]);
    expect(component.items[0].qty).toBe(2);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.past-row').textContent).toContain('Serum × 2');

    component.onNameTyped();
    expect(component.party()).toBeNull();
    discardPeriodicTasks();
  }));
});
