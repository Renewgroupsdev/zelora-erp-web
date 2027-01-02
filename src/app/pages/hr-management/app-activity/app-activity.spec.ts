import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { AppActivity, usedTime } from './app-activity';

describe('AppActivity', () => {
  let fixture: ComponentFixture<AppActivity>;
  let http: HttpTestingController;

  const request = (): TestRequest => http.match(r => r.url.includes('hr/app-activity')).at(-1)!;
  const text = (): string => { fixture.detectChanges(); return fixture.nativeElement.textContent; };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppActivity],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AppActivity);
    fixture.detectChanges();
  });

  it('shows the reports, the totals and the iPhone note', () => {
    const row = { platform: 'android', app_status: 'closed', from: '2027-01-02T09:54:07Z', to: '2027-01-02T10:02:07Z', used_seconds: 360 };
    request().flush({
      data: [
        { ...row, id: 1, employee: { id: 1, emp_code: 'E-1', name: 'Asha', designation: null, branch: 'Madurai' }, apps: [{ package_name: 'com.whatsapp', label: 'WhatsApp', seconds: 240, opens: 2 }] },
        { ...row, id: 2, employee: null, platform: 'ios', apps: [] },
      ],
      pagination: { current_page: 1, last_page: 3, total: 60 },
      stats: { reports: 60, employees: 2, used_seconds: 4320, top_apps: [] },
    });
    for (const part of ['Asha', 'WhatsApp · 4m', '1h 12m', 'iPhone does not share app names', 'Former employee', 'Page 1 of 3']) expect(text()).toContain(part);
  });

  it('shows the message of the server when the role is not ticked', () => {
    request().flush({ success: false, message: 'Your role does not have permission for this page.' }, { status: 403, statusText: 'Forbidden' });
    expect(text()).toContain('Your role does not have permission for this page.');
  });

  it('keeps the dates in order and starts again at page 1', () => {
    fixture.componentInstance.page.set(3);
    fixture.componentInstance.setTo('2026-12-01');
    const url = request().request.url;
    expect(url).toContain('from=2026-12-01&to=2026-12-01&page=1');
  });

  it('formats the used time', () => {
    expect([45, 360, 3600, 4320].map(usedTime)).toEqual(['45s', '6m', '1h 00m', '1h 12m']);
  });
});
