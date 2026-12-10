import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { WfAnalytics, WfDetail, WfError, WfOptions, WfPage, WfSentMessage, WfStatus, WfSubmission, WfSummary, WfVersion } from './flows.models';

type Msg<T> = { success: boolean; message: string | null; data: T };
type Params = Record<string, string | number | boolean | null | undefined>;

const qs = (p: Params): string => {
  const s = Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  return s ? `?${s}` : '';
};

/** WhatsApp Flows through the Laravel API. The browser never talks to Meta and never sees a token or the private key. */
@Injectable({ providedIn: 'root' })
export class WhatsAppFlowsService {
  private readonly api = inject(ApiDataService);
  private readonly base = ApiRoutesConstants.WA_FLOWS;

  list(params: { account_id?: number | null; status?: WfStatus | 'ARCHIVED' | null; category?: string | null; search?: string; page?: number; per_page?: number }): Observable<WfPage<WfSummary> & { counts: Partial<Record<string, number>> }> {
    return (this.api.GET(`${this.base}${qs(params)}`) as Observable<any>).pipe(map(r => ({ data: r?.data ?? [], pagination: r?.meta?.pagination, counts: r?.meta?.counts ?? {} })));
  }

  options(): Observable<WfOptions> {
    return (this.api.GET(`${this.base}/options`) as Observable<any>).pipe(map(r => r.data));
  }

  get(id: number): Observable<WfDetail> {
    return (this.api.GET(`${this.base}/${id}`) as Observable<any>).pipe(map(r => r.data));
  }

  create(body: { account_id: number; flow_name: string; categories: string[]; flow_json: string; create_lead?: boolean }): Observable<Msg<WfDetail>> {
    return this.api.POST(this.base, body) as Observable<any>;
  }

  save(id: number, body: Partial<{ flow_name: string; categories: string[]; flow_json: string; create_lead: boolean; change_summary: string | null }>): Observable<Msg<WfDetail>> {
    return this.api.PUT(`${this.base}/${id}`, body) as Observable<any>;
  }

  validate(flowJson: string): Observable<{ valid: boolean; errors: WfError[] }> {
    return (this.api.POST(`${this.base}/validate`, { flow_json: flowJson }) as Observable<any>).pipe(map(r => r.data));
  }

  upload(id: number): Observable<Msg<WfDetail>> { return this.api.POST(`${this.base}/${id}/upload`, {}) as Observable<any>; }
  refresh(id: number): Observable<Msg<WfDetail>> { return this.api.POST(`${this.base}/${id}/refresh`, {}) as Observable<any>; }
  publish(id: number): Observable<Msg<WfDetail>> { return this.api.POST(`${this.base}/${id}/publish`, {}) as Observable<any>; }
  deprecate(id: number): Observable<Msg<WfDetail>> { return this.api.POST(`${this.base}/${id}/deprecate`, {}) as Observable<any>; }
  duplicate(id: number): Observable<Msg<WfDetail>> { return this.api.POST(`${this.base}/${id}/duplicate`, {}) as Observable<any>; }
  archive(id: number, archived: boolean): Observable<Msg<WfDetail>> { return this.api.PUT(`${this.base}/${id}/archive`, { archived }) as Observable<any>; }
  remove(id: number): Observable<Msg<null>> { return this.api.Delete(`${this.base}/${id}`, {}) as Observable<any>; }
  endpoint(id: number, endpointUri: string | null): Observable<Msg<WfDetail>> { return this.api.PUT(`${this.base}/${id}/endpoint`, { endpoint_uri: endpointUri }) as Observable<any>; }

  preview(id: number): Observable<{ preview_url: string | null; expires_at: string | null }> {
    return (this.api.GET(`${this.base}/${id}/preview`) as Observable<any>).pipe(map(r => r.data));
  }

  syncAccount(accountId: number): Observable<Msg<{ created: number; updated: number }>> {
    return this.api.POST(`${this.base}/accounts/${accountId}/sync`, {}) as Observable<any>;
  }

  versions(id: number): Observable<WfVersion[]> { return (this.api.GET(`${this.base}/${id}/versions`) as Observable<any>).pipe(map(r => r.data ?? [])); }
  restore(id: number, versionId: number): Observable<Msg<WfDetail>> { return this.api.POST(`${this.base}/${id}/versions/${versionId}/restore`, {}) as Observable<any>; }

  analytics(id: number): Observable<WfAnalytics> { return (this.api.GET(`${this.base}/${id}/analytics`) as Observable<any>).pipe(map(r => r.data)); }
  messages(id: number): Observable<WfSentMessage[]> { return (this.api.GET(`${this.base}/${id}/messages`) as Observable<any>).pipe(map(r => r.data ?? [])); }

  submissions(id: number, page = 1): Observable<WfPage<WfSubmission>> {
    return (this.api.GET(`${this.base}/${id}/submissions?page=${page}`) as Observable<any>).pipe(map(r => ({ data: r?.data ?? [], pagination: r?.meta?.pagination })));
  }

  send(id: number, body: { phone_number_id: number; to: string; body: string; cta: string; header?: string | null; footer?: string | null; screen?: string | null; client_uid: string }): Observable<Msg<{ message_id: number; status: string; error: string | null }>> {
    return this.api.POST(`${this.base}/${id}/send`, body) as Observable<any>;
  }

  encryption(phoneNumberId: number): Observable<{ status: string | null; configured: boolean }> {
    return (this.api.GET(`${this.base}/phone-numbers/${phoneNumberId}/encryption`) as Observable<any>).pipe(map(r => r.data));
  }

  uploadKey(phoneNumberId: number): Observable<Msg<{ status: string | null }>> {
    return this.api.POST(`${this.base}/phone-numbers/${phoneNumberId}/encryption`, {}) as Observable<any>;
  }
}

/** The first message of a Laravel error (validation errors included). */
export function flowError(err: any, fallback = 'Something went wrong. Please try again.'): string {
  const errors = err?.error?.errors;
  if (errors && typeof errors === 'object') {
    const first = Object.values(errors).flat()[0];
    if (typeof first === 'string') return first;
  }
  return err?.error?.message || fallback;
}
