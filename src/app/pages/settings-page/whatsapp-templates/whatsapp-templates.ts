import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiDataService } from '../../../core/http/api.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';
import { PageLoader } from '../../../shared/components/page-loader/page-loader';

interface WaTemplate {
  id: number;
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING';
  purpose: string;
  body: string;
  variables: string[];
  status: string;
  rejected_reason: string | null;
  is_active: boolean;
  last_synced_at: string | null;
  created_at: string | null;
}
/** One notification of the WhatsApp appointment schedule (Notifications tab). */
interface WaNotification {
  id: number; key: string; label: string; trigger: string; trigger_text: string; offset_minutes: number; timed: boolean;
  enabled: boolean; purpose: string; purpose_label: string; template: string | null; template_status: string | null;
  template_active: boolean; sent_total: number; last_sent_at: string | null;
}
interface WaField { id?: number; key: string; label: string; sample?: string; is_system?: boolean }
interface WaPurpose {
  id: number; key: string; label: string; description: string | null; sent_from: string | null; auto: boolean; is_system: boolean;
  fields: string[]; templates: number; active_template: string | null;
}

/** Starting point of a new template of each type: name, category, message and the data behind {{1}}, {{2}} ... (all editable). */
const STARTERS: Record<string, { name: string; category: 'UTILITY' | 'MARKETING'; body: string[]; variables: string[] }> = {
  appointment_confirmation: {
    name: 'appointment_confirmation', category: 'UTILITY', variables: ['name', 'branch', 'date', 'time'],
    body: ['RENEW+ HAIR & SKIN CARE', '', 'Dear {{1}},', '', '✨ Your Appointment Is Confirmed!', '', 'Your appointment at {{2}} has been successfully confirmed.', '',
      '📅 Date: {{3}}', '⏰ Time: {{4}}', '', 'Please arrive 10 minutes before your scheduled appointment.', '',
      'Need to reschedule? Reply to this message, and our team will assist you.', '', 'We look forward to welcoming you!', '', 'RENEW+ HAIR & SKIN CARE', 'Get Fixed in Time to Shine! ✨'],
  },
  appointment_reminder: {
    name: 'appointment_reminder', category: 'UTILITY', variables: ['name', 'date', 'time', 'branch'],
    body: ['Hello {{1}},', '', '⏰ A reminder of your appointment on {{2}} at {{3}} at {{4}}.', '',
      'Please arrive 10 minutes early. Reply to this message if you need to reschedule.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  treatment_followup: {
    name: 'treatment_followup', category: 'UTILITY', variables: ['name', 'branch'],
    body: ['Hello {{1}},', '', 'Thank you for visiting {{2}}. We hope your treatment went well.', '',
      'If you have any questions about your care, reply to this message and our team will help you.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  offer: {
    name: 'special_offer', category: 'MARKETING', variables: ['name', 'branch'],
    body: ['Hello {{1}},', '', '✨ A special offer is waiting for you at {{2}}!', '',
      'Book your next hair or skin session this month. Reply to this message to know more.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  purchase_order: {
    name: 'purchase_order_notice', category: 'UTILITY', variables: ['vendor', 'po_no', 'po_link'],
    body: ['Hello {{1}},', '', '*Renew Plus Hair and Skin Care* has issued a new purchase order *{{2}}*.', '',
      'View or download the purchase order (PDF):', '{{3}}', '',
      'Please reply to this message to confirm the order. If any price differs from your quote, send your revised proforma quote before dispatching.', '', 'Thank you.'],
  },
  missed_appointment: {
    name: 'missed_appointment', category: 'UTILITY', variables: ['name', 'date', 'time', 'branch'],
    body: ['Hello {{1}},', '', 'We missed you at your appointment on {{2}} at {{3}} at {{4}}.', '',
      'Reply to this message and we will help you book a new time.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  missed_followup: {
    name: 'missed_followup', category: 'UTILITY', variables: ['name', 'branch'],
    body: ['Hello {{1}},', '', 'Your care matters to us. Would you like to book a new visit at {{2}}?', '',
      'Reply to this message with a convenient day and time.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  appointment_rescheduled: {
    name: 'appointment_rescheduled', category: 'UTILITY', variables: ['name', 'date', 'time', 'branch'],
    body: ['Hello {{1}},', '', '📅 Your appointment has been moved to {{2}} at {{3}} at {{4}}.', '',
      'Reply to this message if this time does not suit you.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  appointment_cancelled: {
    name: 'appointment_cancelled', category: 'UTILITY', variables: ['name', 'date', 'time'],
    body: ['Hello {{1}},', '', 'Your appointment on {{2}} at {{3}} has been cancelled.', '',
      'Reply to this message if you would like to book a new time.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  appointment_completed: {
    name: 'appointment_completed', category: 'UTILITY', variables: ['name', 'branch'],
    body: ['Hello {{1}},', '', 'Thank you for visiting {{2}} today.', '',
      'If you have any questions about your treatment, reply to this message.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  feedback_request: {
    name: 'feedback_request', category: 'UTILITY', variables: ['name', 'branch'],
    body: ['Hello {{1}},', '', 'How was your visit to {{2}}? We would love to hear your feedback.', '',
      'Reply to this message and tell us about your experience.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
  general: {
    name: '', category: 'UTILITY', variables: ['name'],
    body: ['Hello {{1}},', '', 'Write your message here.', '', 'RENEW+ HAIR & SKIN CARE'],
  },
};

/** The connected WhatsApp Business account (the access token itself never reaches the browser). */
interface WaConnection {
  connected: boolean;
  source: 'settings' | 'env' | null;
  business_account_id: string | null;
  phone_number_id: string | null;
  token_hint: string | null;
  enabled: boolean;
  business_name: string | null;
  display_phone_number: string | null;
  verified_name: string | null;
  quality_rating: string | null;
  verified_at: string | null;
}

const API = 'whatsapp-templates';

/** What a placeholder shows in the live preview. */

/**
 * Settings -> WhatsApp Templates. A template is written here and submitted to Meta for review; its review status is read back
 * from Meta, and once it is APPROVED it can be made the active template: the one sent as the WhatsApp message of a new appointment.
 */
@Component({
  selector: 'app-whatsapp-templates',
  standalone: true,
  imports: [PageLoader, CommonModule, FormsModule, RouterLink, AutoModuleTabs],
  templateUrl: './whatsapp-templates.html',
  styleUrl: './whatsapp-templates.scss',
})
export class WhatsappTemplates implements OnInit {
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);

  readonly templates = signal<WaTemplate[]>([]);
  readonly fields = signal<WaField[]>([]);
  /** Template types (from the API): each has its own active template; `auto` = the system sends it by itself. */
  readonly purposes = signal<WaPurpose[]>([]);
  readonly configured = signal(true);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly busy = signal<Record<string, boolean>>({});
  readonly showForm = signal(false);
  readonly error = signal<string | null>(null);

  /** The active appointment confirmation: the one sent when an appointment is booked. */
  readonly active = computed(() => this.templates().find(t => t.is_active && t.purpose === 'appointment_confirmation') ?? null);

  readonly languages = [
    { code: 'en', label: 'English' }, { code: 'en_US', label: 'English (US)' }, { code: 'ta', label: 'Tamil' },
    { code: 'hi', label: 'Hindi' }, { code: 'kn', label: 'Kannada' }, { code: 'te', label: 'Telugu' }, { code: 'ml', label: 'Malayalam' },
  ];

  form = this.blankForm();

  ngOnInit(): void {
    this.loadConnection();
    this.load();
  }

  // ---------------------------------------------------------------- business account connection

  readonly connection = signal<WaConnection | null>(null);
  readonly editingConnection = signal(false);
  readonly connSaving = signal(false);
  readonly connError = signal<string | null>(null);
  readonly showToken = signal(false);
  conn = { business_account_id: '', phone_number_id: '', access_token: '', enabled: true };

  /** Whether the connected number is verified + registered for the Cloud API (null until checked or when Meta cannot be asked). */
  readonly phone = signal<{ display_phone_number: string | null; verified: boolean; registered: boolean; ready: boolean } | null>(null);
  readonly phoneLoading = signal(false);
  verifyCodeValue = '';
  pinValue = '';

  loadPhone(): void {
    this.phoneLoading.set(true);
    this.api.GET(`${API}/connection/phone-status`).subscribe({
      next: (res: any) => { this.phoneLoading.set(false); this.phone.set(res?.data ?? null); },
      error: () => { this.phoneLoading.set(false); this.phone.set(null); },
    });
  }

  requestCode(method: 'SMS' | 'VOICE'): void {
    this.run('code', this.api.POST(`${API}/connection/request-code`, { method }), 'Meta could not send the code.');
  }

  verifyCode(): void {
    this.run('verify', this.api.POST(`${API}/connection/verify-code`, { code: this.verifyCodeValue }), 'The code was not accepted.', () => { this.verifyCodeValue = ''; this.loadPhone(); });
  }

  registerNumber(): void {
    this.run('register', this.api.POST(`${API}/connection/register`, { pin: this.pinValue }), 'Meta could not register the number.', () => { this.pinValue = ''; this.loadPhone(); });
  }

  /** The connection card has answered once (the page is blurred until then). */
  readonly connLoaded = signal(false);

  /** Blur the page while it (or the tab just opened) loads for the first time. */
  readonly pageLoading = computed(() =>
    !this.connLoaded()
    || (this.loading() && !this.templates().length)
    || (this.tab() === 'notifications' && this.notificationsLoading() && !this.notifications().length));

  loadConnection(): void {
    this.api.GET(`${API}/connection`).subscribe({
      next: (res: any) => {
        this.connLoaded.set(true);
        const c = res?.data as WaConnection;
        this.connection.set(c);
        this.editingConnection.set(!c?.connected);
        if (c?.connected) this.loadPhone(); else this.phone.set(null);
      },
      error: () => { this.connLoaded.set(true); this.editingConnection.set(true); },
    });
  }

  editConnection(): void {
    const c = this.connection();
    this.conn = { business_account_id: c?.business_account_id ?? '', phone_number_id: c?.phone_number_id ?? '', access_token: '', enabled: c?.enabled ?? true };
    this.connError.set(null);
    this.showToken.set(false);
    this.editingConnection.set(true);
  }

  saveConnection(): void {
    this.connError.set(null);
    // One WhatsApp Business Account at a time: a different account ID needs the connected one to be disconnected first.
    const current = this.connection();
    if (current?.connected && current.business_account_id && this.conn.business_account_id.trim() !== String(current.business_account_id)) {
      this.connError.set(`A WhatsApp Business account (ID ${current.business_account_id}) is already connected. Please disconnect it first, then add the new account. Its approved templates will be loaded automatically once it is connected.`);
      return;
    }
    this.connSaving.set(true);
    this.api.PUT(`${API}/connection`, { ...this.conn, access_token: this.conn.access_token.trim() || null }).subscribe({
      next: (res: any) => {
        this.connSaving.set(false);
        this.connection.set(res?.data);
        this.editingConnection.set(false);
        this.conn.access_token = '';
        this.toast.success(res?.message || 'Connected.');
        this.load();
      },
      error: (err: any) => { this.connSaving.set(false); this.connError.set(this.firstError(err, 'Could not connect the account.')); },
    });
  }

  testConnection(): void {
    this.run('conn-test', this.api.POST(`${API}/connection/test`, {}), 'The connection test failed.', () => this.loadConnection());
  }

  async disconnect(): Promise<void> {
    if (!(await this.toast.confirm('Disconnect the WhatsApp Business account?', 'No WhatsApp message will be sent until it is connected again.', 'Yes, disconnect'))) return;
    this.run('conn-off', this.api.Delete(`${API}/connection`, {}), 'Could not disconnect.', () => { this.connError.set(null); this.loadConnection(); });
  }

  private blankForm(purpose = 'appointment_confirmation') {
    const st = STARTERS[purpose] ?? STARTERS['general'];
    // a type without a starter of its own (added in Template types) is named after its key
    const name = STARTERS[purpose] ? st.name : purpose;
    const allowed = this.purposes?.().find(p => p.key === purpose)?.fields;
    const variables = allowed?.length ? st.variables.map(v => (allowed.includes(v) ? v : allowed[0])) : [...st.variables];
    return { purpose, name, language: 'en', category: st.category, body: st.body.join('\n'), variables };
  }

  /** The data a placeholder of the form's template type can be filled with. */
  get typeFields(): WaField[] {
    const allowed = this.purposes().find(p => p.key === this.form.purpose)?.fields;
    return allowed?.length ? this.fields().filter(f => allowed.includes(f.key)) : this.fields();
  }

  // ---------------------------------------------------------------- tabs + template types

  readonly tab = signal<'templates' | 'types' | 'notifications'>('templates');

  // ---------------------------------------------------------------- notification schedule (Notifications tab)

  readonly notifications = signal<WaNotification[]>([]);
  readonly notificationsLoading = signal(false);

  loadNotifications(): void {
    this.notificationsLoading.set(true);
    this.api.GET(`${API}/notifications`).subscribe({
      next: (res: any) => { this.notificationsLoading.set(false); this.notifications.set(res?.data ?? []); },
      error: () => this.notificationsLoading.set(false),
    });
  }

  openNotifications(): void {
    this.tab.set('notifications');
    this.loadNotifications();
  }

  toggleNotification(n: WaNotification): void {
    this.run(`ntf-${n.id}`, this.api.PUT(`${API}/notifications/${n.id}`, { enabled: !n.enabled }), 'Could not change the notification.', () => this.loadNotifications());
  }

  /** Timed ones: the minutes before / after can be changed (in steps the list offers). */
  setNotificationOffset(n: WaNotification, minutes: number): void {
    if (!n.timed || Number(minutes) === n.offset_minutes) return;
    this.run(`ntf-${n.id}`, this.api.PUT(`${API}/notifications/${n.id}`, { offset_minutes: Number(minutes) }), 'Could not change the timing.', () => this.loadNotifications());
  }

  readonly offsetChoices = [
    { v: 15, l: '15 minutes' }, { v: 30, l: '30 minutes' }, { v: 60, l: '1 hour' }, { v: 120, l: '2 hours' }, { v: 180, l: '3 hours' },
    { v: 360, l: '6 hours' }, { v: 720, l: '12 hours' }, { v: 1440, l: '24 hours' }, { v: 2880, l: '48 hours' },
  ];

  isCustomOffset(n: WaNotification): boolean {
    return !this.offsetChoices.some(o => o.v === n.offset_minutes);
  }

  /** The words after the time picker: "before", "after the appointment time", ... */
  offsetSuffix(n: WaNotification): string {
    return ({ before: 'before', missed: 'after the appointment time', after_missed: 'after a missed appointment', after_completed: 'after completion' } as Record<string, string>)[n.trigger] ?? '';
  }

  /** Open the template form for a notification's type (when it has no template yet). */
  newTemplateForNotification(n: WaNotification): void {
    this.tab.set('templates');
    this.openForm();
    this.onPurposeChange(n.purpose);
  }
  readonly typeSaving = signal(false);
  readonly typeError = signal<string | null>(null);
  /** Add / edit form of the Template types tab (id = null: adding). */
  typeForm: { id: number | null; label: string; key: string; description: string; fields: string[] } | null = null;

  newType(): void {
    this.typeError.set(null);
    this.typeForm = { id: null, label: '', key: '', description: '', fields: ['name', 'mobile', 'branch'] };
  }

  editType(t: WaPurpose): void {
    this.typeError.set(null);
    this.typeForm = { id: t.id, label: t.label, key: t.key, description: t.description ?? '', fields: [...t.fields] };
  }

  toggleTypeField(key: string): void {
    if (!this.typeForm) return;
    const f = this.typeForm.fields;
    this.typeForm.fields = f.includes(key) ? f.filter(k => k !== key) : [...f, key];
  }

  saveType(): void {
    const f = this.typeForm;
    if (!f || !f.label.trim()) return;
    this.typeError.set(null);
    this.typeSaving.set(true);
    const body = { label: f.label.trim(), key: f.key.trim() || null, description: f.description.trim() || null, fields: f.fields };
    const call = f.id ? this.api.PUT(`${API}/types/${f.id}`, body) : this.api.POST(`${API}/types`, body);
    call.subscribe({
      next: (res: any) => { this.typeSaving.set(false); this.typeForm = null; this.toast.success(res?.message || 'Saved.'); this.load(); },
      error: (err: any) => { this.typeSaving.set(false); this.typeError.set(this.firstError(err, 'Could not save the template type.')); },
    });
  }

  async removeType(t: WaPurpose): Promise<void> {
    if (!(await this.toast.confirm(`Delete the template type "${t.label}"?`))) return;
    this.run(`type-del-${t.id}`, this.api.Delete(`${API}/types/${t.id}`, {}), 'Could not delete the template type.');
  }

  /** The sample value of a placeholder option (what the preview and Meta's reviewers see). */
  sampleOf(key: string | undefined): string | undefined {
    return key ? this.fields().find(f => f.key === key)?.sample : undefined;
  }

  // ---------------------------------------------------------------- placeholder options: multi-select with search + add

  readonly fieldMenuOpen = signal(false);
  /** The "add a placeholder option" form under the list: hidden until asked for. */
  readonly addFieldOpen = signal(false);
  fieldSearch = '';
  newField = { label: '', sample: '' };
  readonly fieldSaving = signal(false);

  get filteredFields(): WaField[] {
    const q = this.fieldSearch.trim().toLowerCase();
    return q ? this.fields().filter(f => f.label.toLowerCase().includes(q) || f.key.includes(q)) : this.fields();
  }

  selectedFieldLabels(): WaField[] {
    const keys = this.typeForm?.fields ?? [];
    return this.fields().filter(f => keys.includes(f.key));
  }

  setAllFields(on: boolean): void {
    if (!this.typeForm) return;
    const shown = this.filteredFields.map(f => f.key);
    this.typeForm.fields = on ? [...new Set([...this.typeForm.fields, ...shown])] : this.typeForm.fields.filter(k => !shown.includes(k));
  }

  /** Adds a placeholder option (label + sample) and ticks it for the type being edited. */
  addField(): void {
    const label = this.newField.label.trim();
    const sample = this.newField.sample.trim();
    if (!label || !sample) return;
    this.fieldSaving.set(true);
    this.api.POST(`${API}/fields`, { label, sample }).subscribe({
      next: (res: any) => {
        this.fieldSaving.set(false);
        const f = res?.data as WaField;
        if (f) {
          this.fields.update(list => [...list, f]);
          if (this.typeForm && !this.typeForm.fields.includes(f.key)) this.typeForm.fields = [...this.typeForm.fields, f.key];
        }
        this.newField = { label: '', sample: '' };
        this.addFieldOpen.set(false);
        this.toast.success(res?.message || 'Placeholder option added.');
      },
      error: (err: any) => { this.fieldSaving.set(false); this.toast.error(this.firstError(err, 'Could not add the placeholder option.')); },
    });
  }

  async removeField(f: WaField, event: Event): Promise<void> {
    event.stopPropagation();
    if (!(await this.toast.confirm(`Delete the placeholder option "${f.label}"?`))) return;
    this.api.Delete(`${API}/fields/${f.id}`, {}).subscribe({
      next: (res: any) => {
        this.fields.update(list => list.filter(x => x.key !== f.key));
        if (this.typeForm) this.typeForm.fields = this.typeForm.fields.filter(k => k !== f.key);
        this.toast.success(res?.message || 'Deleted.');
      },
      error: (err: any) => this.toast.error(this.firstError(err, 'Could not delete the placeholder option.')),
    });
  }

  /** Start a new template of this type (from the Template types tab). */
  newTemplateOf(t: WaPurpose): void {
    this.tab.set('templates');
    this.openForm();
    this.onPurposeChange(t.key);
  }

  /** Type changed in the form: load that type's starter message (name, category, text, data). */
  onPurposeChange(purpose: string): void {
    this.form = this.blankForm(purpose);
    this.onBodyChange();
  }

  purposeLabel(key: string): string {
    return this.purposes().find(p => p.key === key)?.label ?? 'General';
  }

  isAutoSent(key: string): boolean {
    return !!this.purposes().find(p => p.key === key)?.auto;
  }

  /** Set once the empty list has been filled from Meta on its own, so it is not asked again on every reload. */
  private autoImported = false;

  load(): void {
    this.loading.set(true);
    this.api.GET(API).subscribe({
      next: (res: any) => {
        this.templates.set(res?.data ?? []);
        this.fields.set(res?.meta?.fields ?? []);
        this.purposes.set(res?.meta?.purposes ?? []);
        this.configured.set(!!res?.meta?.configured);
        this.loading.set(false);
        // Connected but nothing listed yet: bring in the templates that already exist in the WhatsApp Business Account.
        if (this.configured() && !this.templates().length && !this.autoImported && !this.isBusy('sync-all')) {
          this.autoImported = true;
          this.checkAll();
        }
      },
      error: (err: any) => { this.loading.set(false); this.toast.error(err?.error?.message || 'Could not load the templates.'); },
    });
  }

  // ---------------------------------------------------------------- form

  /** {{1}} .. {{n}} found in the message body. */
  get placeholderCount(): number {
    const nums = new Set((this.form.body.match(/\{\{(\d+)\}\}/g) ?? []).map(m => Number(m.replace(/\D/g, ''))));
    return nums.size;
  }

  get slots(): number[] {
    return Array.from({ length: this.placeholderCount }, (_, i) => i);
  }

  /** The message as the customer will see it, with sample data. */
  get preview(): string {
    return this.form.body.replace(/\{\{(\d+)\}\}/g, (_m, n) => this.sampleOf(this.form.variables[Number(n) - 1]) ?? `{{${n}}}`);
  }

  onBodyChange(): void {
    const n = this.placeholderCount;
    const defaults = ['name', 'branch', 'date', 'time', 'doctor', 'mobile'];
    while (this.form.variables.length < n) this.form.variables.push(defaults[this.form.variables.length] ?? 'name');
    this.form.variables.length = n;
  }

  addPlaceholder(): void {
    this.form.body = `${this.form.body} {{${this.placeholderCount + 1}}}`;
    this.onBodyChange();
  }

  openForm(): void {
    this.form = this.blankForm();
    this.error.set(null);
    this.showForm.set(true);
  }

  submit(): void {
    this.error.set(null);
    this.saving.set(true);
    this.api.POST(API, { ...this.form, variables: this.form.variables.slice(0, this.placeholderCount) }).subscribe({
      next: (res: any) => {
        this.saving.set(false);
        this.showForm.set(false);
        this.toast.success(res?.message || 'Template submitted to Meta.');
        this.load();
      },
      error: (err: any) => { this.saving.set(false); this.error.set(this.firstError(err, 'Could not submit the template.')); },
    });
  }

  // ---------------------------------------------------------------- row actions

  isBusy(key: string): boolean { return !!this.busy()[key]; }

  private run(key: string, call: any, fallback: string, after?: () => void): void {
    this.busy.update(b => ({ ...b, [key]: true }));
    call.subscribe({
      next: (res: any) => { this.busy.update(b => ({ ...b, [key]: false })); this.toast.success(res?.message || 'Done.'); after?.(); this.load(); },
      error: (err: any) => { this.busy.update(b => ({ ...b, [key]: false })); this.toast.error(this.firstError(err, fallback)); after?.(); this.load(); },
    });
  }

  checkStatus(t: WaTemplate): void { this.run(`sync-${t.id}`, this.api.POST(`${API}/${t.id}/sync`, {}), 'Could not read the status from Meta.'); }
  checkAll(): void { this.run('sync-all', this.api.POST(`${API}/sync-all`, {}), 'Could not read the statuses from Meta.'); }

  toggleActive(t: WaTemplate): void {
    if (t.is_active) this.run(`act-${t.id}`, this.api.POST(`${API}/${t.id}/deactivate`, {}), 'Could not deactivate the template.');
    else this.run(`act-${t.id}`, this.api.POST(`${API}/${t.id}/activate`, {}), 'Could not activate the template.');
  }

  async remove(t: WaTemplate): Promise<void> {
    if (!(await this.toast.confirm(`Delete the template "${t.name}"?`, 'It is also removed from Meta. The same name cannot be reused for 30 days.'))) return;
    this.run(`del-${t.id}`, this.api.Delete(`${API}/${t.id}`, {}), 'Could not delete the template.');
  }

  // ---------------------------------------------------------------- view helpers

  statusClass(status: string): string {
    return status === 'APPROVED' ? 'ok' : status === 'REJECTED' || status === 'DISABLED' || status === 'NOT_FOUND' ? 'bad' : status === 'PENDING' || status === 'IN_APPEAL' ? 'warn' : 'info';
  }

  statusLabel(status: string): string {
    return ({ APPROVED: 'Approved', PENDING: 'In review', REJECTED: 'Rejected', PAUSED: 'Paused', DISABLED: 'Disabled', IN_APPEAL: 'In appeal', NOT_FOUND: 'Not found at Meta' } as Record<string, string>)[status] ?? status;
  }

  fieldLabel(key: string): string {
    return this.fields().find(f => f.key === key)?.label ?? key;
  }

  render(t: WaTemplate): string {
    return t.body.replace(/\{\{(\d+)\}\}/g, (_m, n) => `[${this.fieldLabel(t.variables[Number(n) - 1] ?? '')}]`);
  }

  formatDateTime(iso: string | null): string {
    if (!iso) return 'never';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  private firstError(err: any, fallback: string): string {
    const first = err?.error?.errors ? (Object.values(err.error.errors)[0] as string[])?.[0] : null;
    return first || err?.error?.message || fallback;
  }
}
