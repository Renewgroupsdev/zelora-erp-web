import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AccountsService } from '../../../shared/common-services/accounts.service';
import { BooksPanel } from './books-panel';

describe('BooksPanel', () => {
  it('lists loans with an EMI action only while one is unpaid', async () => {
    TestBed.configureTestingModule({ imports: [BooksPanel], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(BooksPanel);
    fixture.componentRef.setInput('kind', 'loans');
    fixture.detectChanges();
    const loan = { lender: 'HDFC', principal: 1000, annual_rate: 10, emi: 100, paid: 0, tenure_months: 12, outstanding: 1000, next_due: '2027-02-01' };
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('accounts/registers')).flush({ data: { loans: [{ ...loan, id: 1, name: 'Van', status: 'Active' }, { ...loan, id: 2, name: 'Old', status: 'Completed', next_due: null }] } });
    await fixture.whenStable();
    fixture.detectChanges();

    const rows = fixture.componentInstance.rows;
    expect(rows.map(r => [r['name'], r['paid_text'], (r['actions'] as unknown[]).length])).toEqual([['Van', '0 of 12', 1], ['Old', '0 of 12', 0]]);
  });

  it('a save answered with no data is accepted', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const saved = TestBed.inject(AccountsService).write('loans', {});
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('accounts/loans')).flush({ success: true });
    expect(await saved).toBeNull();
  });
});
