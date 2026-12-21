import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import {
  WaAccount,
  WaWebhookCheck,
  WaMetaAd, WaAdLeadsReport,
  WaBillingAccount,
  WaBillingApi,
  WaBillingCapabilities,
  WaBillingCharges,
  WaPaymentConfiguration,
  WaPaymentConfigurations,
  WaWabaDetails,
  WaBillingRate,
  WaBillingSummary,
  WaBillingSyncLog,
  WaTemplateSpend,
  WaConversation,
  WaConversationDetails,
  WaNote,
  WaAccountGrant,
  WaAccountsMeta,
  WaConnectSession,
  WaEmbeddedConfig,
  WaLanguage,
  WaLibrary,
  WaLibraryTemplate,
  WaMessage,
  WaPage,
  WaPhoneNumber,
  WaRecipient,
  WaSendValues,
  WaSwitcherAccount,
  WaTemplate,
  WaTemplateEvent,
  WaTemplateHealth,
} from './whatsapp.models';

/**
 * Every call of the WhatsApp Business module goes to our Laravel API, never to Meta: the server holds the tokens
 * and talks to the Graph API with the right account's credentials.
 */
@Injectable({ providedIn: 'root' })
export class WhatsAppApiService {
  private readonly api = inject(ApiDataService);
  private readonly R = ApiRoutesConstants;

  // ---- accounts ----

  accounts(): Observable<{ data: WaAccount[]; meta: WaAccountsMeta }> {
    return (this.api.GET(this.R.WA_ACCOUNTS) as Observable<any>).pipe(map(r => ({ data: r?.data ?? [], meta: r?.meta })));
  }

  switcher(): Observable<WaSwitcherAccount[]> {
    return (this.api.GET(this.R.WA_SWITCHER) as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  updateAccount(id: number, body: Partial<Pick<WaAccount, 'name' | 'restrict_access' | 'branch_type' | 'branch_id'>> & { settings?: Record<string, unknown> }): Observable<WaAccount> {
    return (this.api.PUT(`${this.R.WA_ACCOUNTS}/${id}`, body) as Observable<any>).pipe(map(r => r.data));
  }

  refreshAccount(id: number): Observable<{ message: string; data: WaAccount }> {
    return this.api.POST(`${this.R.WA_ACCOUNTS}/${id}/refresh`, {}) as Observable<any>;
  }

  /** Why customer replies (webhooks) do or do not arrive for this account. */
  webhookCheck(id: number): Observable<WaWebhookCheck> {
    return (this.api.GET(`${this.R.WA_ACCOUNTS}/${id}/webhook-check`) as Observable<any>).pipe(map(r => r.data));
  }

  webhookSubscribe(id: number): Observable<{ message: string; data: WaWebhookCheck }> {
    return this.api.POST(`${this.R.WA_ACCOUNTS}/${id}/webhook-subscribe`, {}) as Observable<any>;
  }

  validateToken(id: number): Observable<{ message: string; data: WaAccount }> {
    return this.api.POST(`${this.R.WA_ACCOUNTS}/${id}/validate-token`, {}) as Observable<any>;
  }

  disconnect(id: number): Observable<{ message: string; data: WaAccount }> {
    return this.api.Delete(`${this.R.WA_ACCOUNTS}/${id}`, {}) as Observable<any>;
  }

  permissions(id: number): Observable<{ restrict_access: boolean; grants: WaAccountGrant[] }> {
    return (this.api.GET(`${this.R.WA_ACCOUNTS}/${id}/permissions`) as Observable<any>).pipe(map(r => r.data));
  }

  savePermissions(id: number, grants: WaAccountGrant[]): Observable<{ restrict_access: boolean; grants: WaAccountGrant[] }> {
    return (this.api.PUT(`${this.R.WA_ACCOUNTS}/${id}/permissions`, { grants }) as Observable<any>).pipe(map(r => r.data));
  }

  // ---- connect (two steps: session, then finish) ----

  connectConfig(): Observable<WaEmbeddedConfig> {
    return (this.api.GET(this.R.WA_CONNECT_CONFIG) as Observable<any>).pipe(map(r => r.data));
  }

  connectEmbedded(body: { code: string; state: string; waba_id?: string | null; phone_number_id?: string | null }): Observable<WaConnectSession> {
    return (this.api.POST(this.R.WA_CONNECT_EMBEDDED, body) as Observable<any>).pipe(map(r => r.data));
  }

  connectToken(body: { access_token: string; waba_id?: string | null }): Observable<WaConnectSession> {
    return (this.api.POST(this.R.WA_CONNECT_TOKEN, body) as Observable<any>).pipe(map(r => r.data));
  }

  connectFinish(body: { session_id: string; waba_ids: string[]; name?: string | null; branch_type?: string | null; branch_id?: number | null; restrict_access?: boolean; franchise_ad_ids?: string[]; franchise_form_ids?: string[] }): Observable<{ message: string; data: WaAccount[] }> {
    return this.api.POST(this.R.WA_CONNECT_FINISH, body) as Observable<any>;
  }

  connectDirect(body: { waba_id: string; phone_number_id: string; access_token: string; name?: string | null; branch_type?: string | null; branch_id?: number | null; restrict_access?: boolean; franchise_ad_ids?: string[]; franchise_form_ids?: string[] }): Observable<{ message: string; data: WaAccount[] }> {
    return this.api.POST(this.R.WA_CONNECT_DIRECT, body) as Observable<any>;
  }

  // ---- templates ----

  templates(params: Record<string, string | number | boolean | null | undefined> = {}): Observable<{ page: WaPage<WaTemplate>; counts: Record<string, number>; languages: WaLanguage[]; attention: number }> {
    return (this.api.GET(this.R.WA_TEMPLATES + this.qs(params)) as Observable<any>).pipe(
      map(r => ({ page: r?.data, counts: r?.meta?.counts ?? {}, languages: r?.meta?.languages ?? [], attention: Number(r?.meta?.attention ?? 0) })),
    );
  }

  /** Meta's warnings for the templates (rejected / paused / reclassified / low quality / slow review), without opening WhatsApp Manager. */
  templateHealth(accountId?: number | null): Observable<WaTemplateHealth> {
    return (this.api.GET(`${this.R.WA_TEMPLATES}/health` + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data));
  }

  /** "Keep as Marketing": accept Meta's category change; the warning is hidden until Meta changes the category again. */
  acceptTemplateCategory(id: number): Observable<{ message: string; data: WaTemplate }> {
    return this.api.POST(`${this.R.WA_TEMPLATES}/${id}/accept-category`, {}) as Observable<any>;
  }

  /** What changed on a template and when. */
  templateHistory(id: number): Observable<WaTemplateEvent[]> {
    return (this.api.GET(`${this.R.WA_TEMPLATES}/${id}/history`) as Observable<any>).pipe(map(r => r.data ?? []));
  }

  template(id: number): Observable<WaTemplate> {
    return (this.api.GET(`${this.R.WA_TEMPLATES}/${id}`) as Observable<any>).pipe(map(r => r.data));
  }

  createTemplate(body: any): Observable<{ message: string; data: WaTemplate }> {
    return this.api.POST(this.R.WA_TEMPLATES, body) as Observable<any>;
  }

  updateTemplate(id: number, body: any): Observable<{ message: string; data: WaTemplate }> {
    return this.api.PUT(`${this.R.WA_TEMPLATES}/${id}`, body) as Observable<any>;
  }

  deleteTemplate(id: number): Observable<{ message: string }> {
    return this.api.Delete(`${this.R.WA_TEMPLATES}/${id}`, {}) as Observable<any>;
  }

  syncTemplate(id: number): Observable<{ message: string; data: WaTemplate }> {
    return this.api.POST(`${this.R.WA_TEMPLATES}/${id}/sync`, {}) as Observable<any>;
  }

  syncAccountTemplates(accountId: number): Observable<{ message: string; data: { created: number; updated: number; removed: number } }> {
    return this.api.POST(`${this.R.WA_ACCOUNTS}/${accountId}/templates/sync`, {}) as Observable<any>;
  }

  /** Syncs templates from Meta for one account, or for every connected account the user may see (no duplicates). */
  syncAllTemplates(accountId?: number | null): Observable<{ success: boolean; message: string; data: { created: number; updated: number; removed: number; failed: string[] } }> {
    return this.api.POST(this.R.WA_TEMPLATES_SYNC, accountId ? { account_id: accountId } : {}) as Observable<any>;
  }

  uploadTemplateSample(accountId: number, type: string, file: File): Observable<{ data: { handle: string } }> {
    const form = new FormData();
    form.append('type', type);
    form.append('file', file);
    return this.api.POST(`${this.R.WA_ACCOUNTS}/${accountId}/templates/sample`, form) as Observable<any>;
  }

  // ---- template library ----

  library(accountId?: number | null): Observable<WaLibrary> {
    return (this.api.GET(this.R.WA_TEMPLATE_LIBRARY + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data));
  }

  libraryTemplate(slug: string): Observable<WaLibraryTemplate> {
    return (this.api.GET(`${this.R.WA_TEMPLATE_LIBRARY}/${encodeURIComponent(slug)}`) as Observable<any>).pipe(map(r => r.data));
  }

  // ---- messages ----

  sendTemplate(body: { phone_number_id: number; to: string; name?: string | null; template_id: number; values: WaSendValues; confirm_opt_in?: boolean; client_uid: string }): Observable<{ success: boolean; message: string; data: WaMessage }> {
    return this.api.POST(this.R.WA_SEND_TEMPLATE, body) as Observable<any>;
  }

  uploadMedia(phoneNumberId: number, file: File): Observable<{ data: { media_id: string; mime: string; filename: string } }> {
    const form = new FormData();
    form.append('file', file);
    return this.api.POST(`${this.R.WA_PHONE_NUMBERS}/${phoneNumberId}/media`, form) as Observable<any>;
  }

  recipients(search: string, accountId: number | null): Observable<WaRecipient[]> {
    return (this.api.GET(this.R.WA_RECIPIENTS + this.qs({ search, account_id: accountId })) as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  messages(params: Record<string, string | number | boolean | null | undefined> = {}): Observable<WaPage<WaMessage>> {
    return (this.api.GET(this.R.WA_MESSAGES + this.qs(params)) as Observable<any>).pipe(map(r => r?.data));
  }

  message(id: number): Observable<WaMessage & { receipts: { status: string; at: string | null; errors: any }[] }> {
    return (this.api.GET(`${this.R.WA_MESSAGES}/${id}`) as Observable<any>).pipe(map(r => r.data));
  }

  private qs(params: Record<string, string | number | boolean | null | undefined>): string {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
    });
    const s = q.toString();
    return s ? `?${s}` : '';
  }

  // ---- inbox ----

  conversations(params: Record<string, string | number | boolean | null | undefined> = {}): Observable<{ page: WaPage<WaConversation>; counts: { unread: number; open: number; unassigned: number; ads: number } }> {
    return (this.api.GET(this.R.WA_CONVERSATIONS + this.qs(params)) as Observable<any>).pipe(map(r => ({ page: r?.data, counts: r?.meta?.counts ?? { unread: 0, open: 0, unassigned: 0, ads: 0 } })));
  }

  conversationDetails(id: number): Observable<WaConversationDetails> {
    return (this.api.GET(`${this.R.WA_CONVERSATIONS}/${id}/details`) as Observable<any>).pipe(map(r => r.data));
  }

  addNote(id: number, note: string): Observable<WaNote> {
    return (this.api.POST(`${this.R.WA_CONVERSATIONS}/${id}/notes`, { note }) as Observable<any>).pipe(map(r => r.data));
  }

  deleteNote(id: number, noteId: number): Observable<unknown> {
    return this.api.Delete(`${this.R.WA_CONVERSATIONS}/${id}/notes/${noteId}`, {}) as Observable<any>;
  }

  renameContact(id: number, name: string): Observable<WaConversation> {
    return (this.api.PUT(`${this.R.WA_CONVERSATIONS}/${id}/contact`, { name }) as Observable<any>).pipe(map(r => r.data));
  }

  assign(id: number, userId: number | null): Observable<WaConversation> {
    return (this.api.PUT(`${this.R.WA_CONVERSATIONS}/${id}/assign`, { user_id: userId }) as Observable<any>).pipe(map(r => r.data));
  }

  agents(): Observable<{ id: number; name: string }[]> {
    return (this.api.GET('whatsapp/agents') as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  adLeads(params: Record<string, string | number | null | undefined> = {}): Observable<WaAdLeadsReport> {
    return (this.api.GET('whatsapp/ad-leads' + this.qs(params)) as Observable<any>).pipe(map(r => r.data));
  }

  /** The ads of the account's Meta Ad Account (Marketing API), each with its franchise tag. */
  accountAds(accountId: number): Observable<{ ad_account_id: string; ads: WaMetaAd[] }> {
    return (this.api.GET(`${this.R.WA_ACCOUNTS}/${accountId}/ads`) as Observable<any>).pipe(map(r => r.data));
  }

  /** Tags a Click-to-WhatsApp ad as a franchise ad: its leads load under Franchise Leads in Lead Management. */
  setAdFranchise(adId: string, isFranchise: boolean, adName?: string | null): Observable<{ ad_id: string; is_franchise: boolean }> {
    return (this.api.PUT(`whatsapp/ad-leads/ads/${encodeURIComponent(adId)}/franchise`, { is_franchise: isFranchise, ad_name: adName ?? null }) as Observable<any>).pipe(map(r => r.data));
  }

  conversationMessages(id: number, params: { before_id?: number; after_id?: number; limit?: number } = {}): Observable<{ messages: WaMessage[]; conversation: WaConversation; simulator: boolean }> {
    return (this.api.GET(`${this.R.WA_CONVERSATIONS}/${id}/messages` + this.qs(params as any)) as Observable<any>).pipe(map(r => ({ messages: r?.data ?? [], conversation: r?.meta?.conversation, simulator: !!r?.meta?.simulator })));
  }

  /** Test tool (backend config whatsapp.simulator): a customer reply typed in the inbox; nothing is sent to WhatsApp. */
  simulateInbound(id: number, body: { kind: 'text' | 'image' | 'button'; text?: string; caption?: string; image?: File; button_text?: string; button_payload?: string; context_wamid?: string }): Observable<{ data: WaMessage }> {
    const form = new FormData();
    Object.entries(body).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') form.append(k, v as any); });
    return this.api.POST(`${this.R.WA_CONVERSATIONS}/${id}/simulate-inbound`, form) as Observable<any>;
  }

  /** Pin / archive / favourite / mute a chat for the signed-in user. muted: null unmutes, else 8h | 1w | always. */
  setConversationFlags(id: number, body: { pinned?: boolean; archived?: boolean; favourite?: boolean; muted?: '8h' | '1w' | 'always' | null }): Observable<{ data: { pinned: boolean; archived: boolean; favourite: boolean; muted: boolean; muted_until: string | null } }> {
    return this.api.PUT(`${this.R.WA_CONVERSATIONS}/${id}/flags`, body) as Observable<any>;
  }

  /** Forward a text / file message to up to 5 other chats; every chat is answered on its own. */
  forwardMessage(conversationId: number, messageId: number, conversationIds: number[]): Observable<{ success: boolean; data: { conversation_id: number; ok: boolean; message: string }[] }> {
    return this.api.POST(`${this.R.WA_CONVERSATIONS}/${conversationId}/messages/${messageId}/forward`, { conversation_ids: conversationIds }) as Observable<any>;
  }

  /** Edit the text of a message you sent (shown with an "Edited" tag in the inbox). */
  editMessage(conversationId: number, messageId: number, text: string): Observable<{ data: WaMessage }> {
    return this.api.PUT(`${this.R.WA_CONVERSATIONS}/${conversationId}/messages/${messageId}`, { text }) as Observable<any>;
  }

  /** "Delete for me": hides the message in the inbox (WhatsApp cannot delete it on the customer's phone). */
  deleteMessage(conversationId: number, messageId: number): Observable<{ data: { id: number; conversation: WaConversation } }> {
    return this.api.Delete(`${this.R.WA_CONVERSATIONS}/${conversationId}/messages/${messageId}`, {}) as Observable<any>;
  }

  /** "Delete chat": hides the chat and its messages until the customer writes again. */
  /** Removes the messages from the inbox but keeps the chat in the list. */
  clearChat(conversationId: number): Observable<unknown> {
    return this.api.Delete(`${this.R.WA_CONVERSATIONS}/${conversationId}/messages`, {}) as Observable<any>;
  }

  sharedMedia(conversationId: number): Observable<{ media: WaMessage[]; links: string[] }> {
    return (this.api.GET(`${this.R.WA_CONVERSATIONS}/${conversationId}/media`) as Observable<any>).pipe(map(r => r.data));
  }

  blockContact(conversationId: number, blocked: boolean): Observable<WaConversation> {
    return (this.api.PUT(`${this.R.WA_CONVERSATIONS}/${conversationId}/block`, { blocked }) as Observable<any>).pipe(map(r => r.data));
  }

  deleteChat(conversationId: number): Observable<unknown> {
    return this.api.Delete(`${this.R.WA_CONVERSATIONS}/${conversationId}`, {}) as Observable<any>;
  }

  sendInConversation(id: number, body: any): Observable<{ success: boolean; message?: string; data: WaMessage }> {
    return this.api.POST(`${this.R.WA_CONVERSATIONS}/${id}/messages`, body) as Observable<any>;
  }

  markRead(id: number): Observable<unknown> {
    return this.api.POST(`${this.R.WA_CONVERSATIONS}/${id}/read`, {}) as Observable<any>;
  }

  /** Clears unread counts without sending blue ticks: the given chats, or every chat of the account / number. */
  markManyRead(body: { ids?: number[]; account_id?: number | null; phone_number_id?: number | null }): Observable<{ data: { updated: number } }> {
    return this.api.POST(`${this.R.WA_CONVERSATIONS}/read`, body) as Observable<any>;
  }

  starredMessages(): Observable<WaMessage[]> {
    return (this.api.GET('whatsapp/starred') as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  /** Media of every chat the user may open (left rail "Media"). */
  inboxMedia(params: { type?: string; before_id?: number; account_id?: number | null; phone_number_id?: number | null }): Observable<WaMessage[]> {
    return (this.api.GET('whatsapp/inbox/media' + this.qs(params as any)) as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  starMessage(id: number, starred: boolean): Observable<unknown> {
    return this.api.PUT(`whatsapp/messages/${id}/star`, { starred }) as Observable<any>;
  }

  /** App lock: checks the user's own login password. */
  unlockInbox(password: string): Observable<unknown> {
    return this.api.POST('whatsapp/inbox/unlock', { password }) as Observable<any>;
  }

  setConversationStatus(id: number, status: string): Observable<{ data: WaConversation }> {
    return this.api.PUT(`${this.R.WA_CONVERSATIONS}/${id}/status`, { status }) as Observable<any>;
  }

  /** Customer labels (tags) of the chat's contact. */
  setLabels(id: number, tags: string[]): Observable<{ data: WaConversation }> {
    return this.api.PUT(`${this.R.WA_CONVERSATIONS}/${id}/labels`, { tags }) as Observable<any>;
  }

  /** The chat as a downloadable transcript (txt) or spreadsheet (csv). */
  exportChat(id: number, format: 'txt' | 'csv'): Observable<Blob> {
    return this.api.GET_BLOB(`${this.R.WA_CONVERSATIONS}/${id}/export?format=${format}`) as Observable<Blob>;
  }

  /** Media of a message as a Blob (the API proxies Meta and keeps a copy). */
  mediaBlob(messageId: number): Observable<Blob> {
    return this.api.GET_BLOB(`${this.R.WA_MESSAGES}/${messageId}/media`) as Observable<Blob>;
  }

  // ---- numbers ----

  phoneNumbers(params: { account_id?: number | null; search?: string } = {}): Observable<WaPhoneNumber[]> {
    const q = new URLSearchParams();
    if (params.account_id) q.set('account_id', String(params.account_id));
    if (params.search) q.set('search', params.search);
    const qs = q.toString();
    return (this.api.GET(this.R.WA_PHONE_NUMBERS + (qs ? `?${qs}` : '')) as Observable<any>).pipe(map(r => r?.data ?? []));
  }

  updatePhoneNumber(id: number, body: { enabled?: boolean; branch_type?: string | null; branch_id?: number | null }): Observable<{ message: string; data: WaPhoneNumber }> {
    return this.api.PUT(`${this.R.WA_PHONE_NUMBERS}/${id}`, body) as Observable<any>;
  }

  makeDefault(id: number): Observable<{ message: string; data: WaPhoneNumber }> {
    return this.api.POST(`${this.R.WA_PHONE_NUMBERS}/${id}/default`, {}) as Observable<any>;
  }

  // ---- billing & usage ----

  billingSummary(params: Record<string, string | number | null | undefined>): Observable<WaBillingSummary> {
    return (this.api.GET(this.R.WA_BILLING + "/summary" + this.qs(params)) as Observable<any>).pipe(map(r => r.data));
  }

  billingTemplates(params: Record<string, string | number | null | undefined>): Observable<WaTemplateSpend> {
    return (this.api.GET(this.R.WA_BILLING + "/templates" + this.qs(params)) as Observable<any>).pipe(map(r => r.data));
  }

  billingTemplatesCsv(params: Record<string, string | number | null | undefined>): Observable<Blob> {
    return this.api.GET_BLOB(this.R.WA_BILLING + "/templates" + this.qs({ ...params, format: "csv" })) as Observable<Blob>;
  }

  billingSyncLogs(accountId?: number | null): Observable<WaBillingSyncLog[]> {
    return (this.api.GET(this.R.WA_BILLING + "/sync-logs" + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data ?? []));
  }

  billingSync(accountId: number): Observable<{ message: string }> {
    return this.api.POST(this.R.WA_BILLING + "/sync", { account_id: accountId }) as Observable<any>;
  }

  billingRates(): Observable<WaBillingRate[]> {
    return (this.api.GET(this.R.WA_BILLING + "/rates") as Observable<any>).pipe(map(r => r.data ?? []));
  }

  saveBillingRate(body: { account_id: number | null; category: string; rate: number; effective_from: string; currency?: string }): Observable<{ message: string }> {
    return this.api.POST(this.R.WA_BILLING + "/rates", body) as Observable<any>;
  }

  deleteBillingRate(id: number): Observable<{ message: string }> {
    return this.api.Delete(this.R.WA_BILLING + "/rates/" + id, {}) as Observable<any>;
  }

  billingAccounts(accountId?: number | null): Observable<WaBillingAccount[]> {
    return (this.api.GET(this.R.WA_BILLING + "/accounts" + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data ?? []));
  }

  updateBillingAccount(id: number, body: { payment_account_id: string | null; business_id?: string | null; placement?: string | null }): Observable<{ message: string; data: WaBillingAccount }> {
    return this.api.PUT(this.R.WA_BILLING + "/accounts/" + id, body) as Observable<any>;
  }

  refreshBillingAccount(id: number): Observable<{ message: string; data: WaBillingAccount }> {
    return this.api.POST(this.R.WA_BILLING + "/accounts/" + id + "/refresh", {}) as Observable<any>;
  }

  billingCapabilities(accountId: number): Observable<WaBillingCapabilities> {
    return (this.api.GET(this.R.WA_BILLING + "/capabilities" + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data));
  }

  wabaDetails(accountId: number): Observable<WaWabaDetails> {
    return (this.api.GET(this.R.WA_BILLING + "/waba-details" + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data));
  }

  paymentConfigurations(accountId: number): Observable<WaPaymentConfigurations> {
    return (this.api.GET(this.R.WA_BILLING + "/payment-configurations" + this.qs({ account_id: accountId })) as Observable<any>).pipe(map(r => r.data));
  }

  /** Reads one configuration from Meta now. */
  paymentConfiguration(accountId: number, name: string): Observable<{ status: string; items: WaPaymentConfiguration[] }> {
    return (this.api.GET(this.R.WA_BILLING + "/payment-configuration" + this.qs({ account_id: accountId, configuration_name: name })) as Observable<any>).pipe(map(r => r.data));
  }

  billingSynchronize(accountId: number, api: 'waba' | 'payment_configurations' | 'all' = 'all'): Observable<{ message: string; data: { result: Record<string, string>; apis: WaBillingApi[]; account: WaBillingAccount } }> {
    return this.api.POST(this.R.WA_BILLING + "/synchronize", { account_id: accountId, api }) as Observable<any>;
  }

  /** Last successful Meta response of one API, tokens removed (account administrators only). */
  billingApiResponse(accountId: number, api: 'waba' | 'payment_configurations'): Observable<{ received_at: string; body: unknown } | null> {
    return (this.api.GET(this.R.WA_BILLING + "/api-response" + this.qs({ account_id: accountId, api })) as Observable<any>).pipe(map(r => r.data));
  }

  billingCharges(params: Record<string, string | number | null | undefined>): Observable<WaBillingCharges> {
    return (this.api.GET(this.R.WA_BILLING + "/charges" + this.qs(params)) as Observable<any>).pipe(map(r => r.data));
  }

  billingChargesCsv(params: Record<string, string | number | null | undefined>): Observable<Blob> {
    return this.api.GET_BLOB(this.R.WA_BILLING + "/charges" + this.qs({ ...params, format: "csv" })) as Observable<Blob>;
  }
}
