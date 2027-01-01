import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { AuthService } from '../../../../core/auth/auth.service';
import { BillView } from './bill-view';

describe('BillView', () => {
  let component: BillView;
  let fixture: ComponentFixture<BillView>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BillView],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: MAT_DIALOG_DATA, useValue: {} }, { provide: MatDialogRef, useValue: { close: () => undefined, afterClosed: () => ({ subscribe: () => undefined }) } }],
    }).compileComponents();

    fixture = TestBed.createComponent(BillView);
    component = fixture.componentInstance;
    // Rendered by its opener with real data (dialog data / inputs), so only creation is checked here.
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('previews a receipt in the window, goes back to the invoice, and has no audit log button', () => {
    spyOn(TestBed.inject(AuthService), 'hasActionAccess').and.returnValue(true);
    const acc = component.acc as unknown as { state: { update(fn: (s: any) => any): void } };
    acc.state.update(s => ({
      ...s,
      bills: [{ id: '1', billNo: 'SB/1', kind: 'Service', status: 'Paid', date: '2026-12-01', dueDate: null, customerName: 'Asha', customerPhone: '', customerAddress: '', customerGstin: '', branch: 'Main', notes: '', createdBy: '', createdAt: '2026-12-01', paidAmount: 118, items: [{ description: 'Facial', sac: '999722', qty: 1, rate: 100, discountPercent: 0, gstPercent: 18 }] }],
      vouchers: [{ id: '10', voucherNo: 'RCT/10', type: 'Receipt', date: '2026-12-01', entries: [], narration: '', billId: '1', branch: 'Main', createdBy: '', createdAt: '' }],
    }));
    component.billId.set('1');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const http = TestBed.inject(HttpTestingController);
    const tabs = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.doc-tabs button'));

    expect(tabs().length).toBe(2);
    expect(el.querySelector('app-record-history')).toBeNull();
    expect(el.querySelector('iframe')).toBeNull();

    tabs()[1].click();
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('accounts/vouchers/10/receipt')).flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    fixture.detectChanges();
    expect(el.querySelector('iframe')).not.toBeNull();
    expect(el.querySelector('.modal-footer-custom')!.textContent).toContain('Download Receipt PDF');

    tabs()[0].click();
    fixture.detectChanges();
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.querySelector<HTMLElement>('.doc-sheet')!.style.display).toBe('');
  });
});
