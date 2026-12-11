import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WaLanguage, WaPage, WaTemplate } from '../whatsapp.models';
import {
  CbConnection, CbExecution, CbExecutionDetail, CbFlowDetail, CbFlowStatus, CbFlowSummary, CbPage, CbPreview, CbSavePayload, CbSession, CbStats,
} from './chatbot.models';

type Msg<T> = { success?: boolean; message: string; data: T };
type Params = Record<string, string | number | boolean | null | undefined>;

/**
 * WhatsApp templates for the Chat Bot. Templates live in Laravel (synced from Meta there); the browser never talks to
 * Meta and never sees an access token.
 */
@Injectable({ providedIn: 'root' })
export class WhatsAppTemplateService {
  private readonly wa = inject(WhatsAppApiService);

  getTemplates(params: Params = {}): Observable<{ page: WaPage<WaTemplate>; counts: Record<string, number>; languages: WaLanguage[] }> {
    return this.wa.templates({ per_page: 200, ...params });
  }

  getTemplateById(id: number): Observable<WaTemplate> {
    return this.wa.template(id);
  }

  syncTemplates(accountId?: number | null) {
    return this.wa.syncAllTemplates(accountId);
  }
}

/** Chat Bot flows, connections, preview and execution history (all through the Laravel API). */
@Injectable({ providedIn: 'root' })
export class WhatsAppChatbotService {
  private readonly api = inject(ApiDataService);
  private readonly base = ApiRoutesConstants.WA_CHATBOT;

  getFlows(params: { account_id?: number | null; status?: CbFlowStatus | null; search?: string } = {}): Observable<{ data: CbFlowSummary[]; stats: CbStats }> {
    return (this.api.GET(`${this.base}/flows${qs(params)}`) as Observable<any>).pipe(map(r => ({ data: r?.data ?? [], stats: r?.meta?.stats })));
  }

  createFlow(body: { account_id: number; flow_name: string; description?: string | null }): Observable<Msg<CbFlowDetail>> {
    return this.api.POST(`${this.base}/flows`, body) as Observable<any>;
  }

  getFlowById(id: number): Observable<CbFlowDetail> {
    return (this.api.GET(`${this.base}/flows/${id}`) as Observable<any>).pipe(map(r => r.data));
  }

  updateFlow(id: number, body: Partial<CbSavePayload>): Observable<Msg<CbFlowDetail>> {
    return this.api.PUT(`${this.base}/flows/${id}`, body) as Observable<any>;
  }

  /** The builder's save: settings + every node and connection, in one transaction. */
  saveFlow(id: number, body: CbSavePayload): Observable<Msg<CbFlowDetail>> {
    return this.api.POST(`${this.base}/flows/${id}/save`, body) as Observable<any>;
  }

  deleteFlow(id: number): Observable<Msg<null>> {
    return this.api.Delete(`${this.base}/flows/${id}`, {}) as Observable<any>;
  }

  duplicateFlow(id: number): Observable<Msg<CbFlowDetail>> {
    return this.api.POST(`${this.base}/flows/${id}/duplicate`, {}) as Observable<any>;
  }

  activateFlow(id: number): Observable<Msg<CbFlowDetail>> {
    return this.api.POST(`${this.base}/flows/${id}/activate`, {}) as Observable<any>;
  }

  deactivateFlow(id: number): Observable<Msg<CbFlowDetail>> {
    return this.api.POST(`${this.base}/flows/${id}/deactivate`, {}) as Observable<any>;
  }

  /** Validates and simulates the flow. Nothing is sent. */
  /** Bodies are rendered with the sample answers given ({city} -> answers.city), else "[city]". */
  previewFlow(id: number, sampleName?: string, answers?: Record<string, string>): Observable<CbPreview> {
    const body: Record<string, unknown> = {};
    if (sampleName) body['sample_name'] = sampleName;
    if (answers && Object.keys(answers).length) body['answers'] = answers;
    return (this.api.POST(`${this.base}/flows/${id}/preview`, body) as Observable<any>).pipe(map(r => r.data));
  }

  /** Sends the starting template to a customer (the flow must be active). */
  startFlow(id: number, body: { phone_number_id: number; to: string; name?: string | null }): Observable<Msg<{ execution_id: number; session_id: number; status: string }>> {
    return this.api.POST(`${this.base}/flows/${id}/start`, body) as Observable<any>;
  }

  getConnections(flowId: number): Observable<CbConnection[]> {
    return (this.api.GET(`${this.base}/flows/${flowId}/connections`) as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  createConnection(flowId: number, body: { source_node_id: number; button_index: number; target_node_id: number }): Observable<Msg<CbConnection>> {
    return this.api.POST(`${this.base}/flows/${flowId}/connections`, body) as Observable<any>;
  }

  updateConnection(id: number, body: { target_node_id: number; button_index?: number }): Observable<Msg<CbConnection>> {
    return this.api.PUT(`${this.base}/connections/${id}`, body) as Observable<any>;
  }

  deleteConnection(id: number): Observable<Msg<null>> {
    return this.api.Delete(`${this.base}/connections/${id}`, {}) as Observable<any>;
  }

  getExecutionHistory(params: { flow_id?: number | null; status?: string | null; search?: string; from?: string; to?: string; page?: number; per_page?: number } = {}): Observable<CbPage<CbExecution>> {
    const { flow_id, ...rest } = params;
    const url = flow_id ? `${this.base}/flows/${flow_id}/executions` : `${this.base}/executions`;
    return (this.api.GET(url + qs(rest)) as Observable<any>).pipe(map(r => r.data));
  }

  getExecution(id: number): Observable<CbExecutionDetail> {
    return (this.api.GET(`${this.base}/executions/${id}`) as Observable<any>).pipe(map(r => r.data));
  }

  getSessions(params: { flow_id?: number | null; status?: string | null; search?: string; page?: number; per_page?: number } = {}): Observable<CbPage<CbSession>> {
    return (this.api.GET(`${this.base}/sessions${qs(params)}`) as Observable<any>).pipe(map(r => r.data));
  }

  stopSession(id: number): Observable<Msg<CbSession>> {
    return this.api.POST(`${this.base}/sessions/${id}/stop`, {}) as Observable<any>;
  }
}

function qs(params: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}
