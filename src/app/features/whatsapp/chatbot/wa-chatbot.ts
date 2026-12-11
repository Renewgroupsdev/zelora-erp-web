import { DatePipe, NgTemplateOutlet, TitleCasePipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import {
  CB_EXEC_STATUS, CB_STATUS, CbExecution, CbExecutionDetail, CbFlowStatus, CbFlowSummary, CbPage, CbSession, CbStats,
} from './chatbot.models';
import { WhatsAppChatbotService } from './whatsapp-chatbot.service';

type Tab = 'flows' | 'customers' | 'history';

/**
 * WhatsApp Business -> Chat Bot: the dashboard. Figures, every flow (open the builder, duplicate, activate, delete),
 * where each customer is in a flow, and the execution history of every step the bot took.
 */
@Component({
  selector: 'app-wa-chatbot',
  standalone: true,
  imports: [FormsModule, DatePipe, TitleCasePipe, NgTemplateOutlet],
  templateUrl: './wa-chatbot.html',
  styleUrl: './wa-chatbot.scss',
})
export class WaChatbot {
  private readonly bot = inject(WhatsAppChatbotService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly ctx = inject(WhatsAppContextService);

  readonly STATUS = CB_STATUS;
  readonly EXEC = CB_EXEC_STATUS;

  readonly tab = signal<Tab>((this.route.snapshot.queryParamMap.get('tab') as Tab) || 'flows');
  readonly rows = signal<CbFlowSummary[]>([]);
  readonly stats = signal<CbStats | null>(null);
  readonly loading = signal(true);
  readonly statusFilter = signal<CbFlowStatus | ''>('');
  readonly search = signal('');
  readonly busy = signal<number | null>(null);

  // customers (sessions)
  readonly sessions = signal<CbPage<CbSession> | null>(null);
  readonly sessionStatus = signal<string>('active');
  readonly sessionFlow = signal<number | null>(null);
  readonly sessionSearch = signal('');
  readonly sessionPage = signal(1);

  // execution history
  readonly runs = signal<CbPage<CbExecution> | null>(null);
  readonly runStatus = signal<string>('');
  readonly runFlow = signal<number | null>(Number(this.route.snapshot.queryParamMap.get('flow')) || null);
  readonly runSearch = signal('');
  readonly runPage = signal(1);
  readonly detail = signal<CbExecutionDetail | null>(null);

  // new flow dialog
  readonly creating = signal(false);
  newName = '';
  newDescription = '';
  newAccountId: number | null = null;

  readonly canView = computed(() => this.auth.hasActionAccess('view-whatsapp-chatbot') || this.canManage());
  readonly canManage = computed(() => this.auth.hasActionAccess('manage-whatsapp-chatbot'));
  readonly canActivate = computed(() => this.auth.hasActionAccess('activate-whatsapp-chatbot'));
  readonly canDelete = computed(() => this.auth.hasActionAccess('delete-whatsapp-chatbot'));
  readonly connected = computed(() => this.ctx.accounts().filter(a => a.status === 'connected'));
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.rows().filter(r => !q || r.flow_name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q));
  });

  constructor() {
    this.ctx.load();
    effect(() => {
      this.ctx.accountId();
      this.statusFilter();
      untracked(() => this.load());
    });
    effect(() => {
      if (this.tab() !== 'customers') return;
      this.sessionStatus(); this.sessionFlow(); this.sessionPage();
      untracked(() => this.loadSessions());
    });
    effect(() => {
      if (this.tab() !== 'history') return;
      this.runStatus(); this.runFlow(); this.runPage();
      untracked(() => this.loadRuns());
    });
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    this.router.navigate([], { queryParams: { tab: t === 'flows' ? null : t }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ------------------------------------------------------------------ flows

  load(): void {
    this.loading.set(true);
    this.bot.getFlows({ account_id: this.ctx.accountId(), status: this.statusFilter() || null }).subscribe({
      next: r => { this.rows.set(r.data); this.stats.set(r.stats); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error('Could not load the chat bot flows', err?.error?.message); },
    });
  }

  open(r: CbFlowSummary): void {
    this.router.navigate(['/app/whatsapp/chatbot', r.id]);
  }

  startCreate(): void {
    this.newName = '';
    this.newDescription = '';
    this.newAccountId = this.ctx.accountId() ?? (this.connected().length === 1 ? this.connected()[0].id : null);
    this.creating.set(true);
  }

  create(): void {
    if (!this.newName.trim() || !this.newAccountId) return;
    this.busy.set(-1);
    this.bot.createFlow({ account_id: this.newAccountId, flow_name: this.newName.trim(), description: this.newDescription.trim() || null }).subscribe({
      next: r => { this.busy.set(null); this.creating.set(false); this.router.navigate(['/app/whatsapp/chatbot', r.data.id]); },
      error: err => { this.busy.set(null); this.toast.error('Could not create the flow', firstError(err)); },
    });
  }

  activate(r: CbFlowSummary): void {
    this.busy.set(r.id);
    this.bot.activateFlow(r.id).subscribe({
      next: res => { this.busy.set(null); this.toast.success('Flow activated', res.message); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not activated', firstError(err, true)); },
    });
  }

  async deactivate(r: CbFlowSummary): Promise<void> {
    const sure = await this.toast.confirm(`Deactivate "${r.flow_name}"?`, r.active_sessions_count
      ? `${r.active_sessions_count} customer(s) in this flow will stop receiving its templates.` : 'Button clicks will no longer send its templates.', 'Deactivate');
    if (!sure) return;
    this.busy.set(r.id);
    this.bot.deactivateFlow(r.id).subscribe({
      next: res => { this.busy.set(null); this.toast.success(res.message); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not changed', firstError(err)); },
    });
  }

  duplicate(r: CbFlowSummary): void {
    this.busy.set(r.id);
    this.bot.duplicateFlow(r.id).subscribe({
      next: res => { this.busy.set(null); this.toast.success(res.message); this.router.navigate(['/app/whatsapp/chatbot', res.data.id]); },
      error: err => { this.busy.set(null); this.toast.error('Could not copy', firstError(err)); },
    });
  }

  async remove(r: CbFlowSummary): Promise<void> {
    if (!(await this.toast.confirm(`Delete "${r.flow_name}"?`, 'Customers in it are stopped. Its execution history is kept.', 'Delete'))) return;
    this.busy.set(r.id);
    this.bot.deleteFlow(r.id).subscribe({
      next: res => { this.busy.set(null); this.toast.success(res.message); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not deleted', firstError(err)); },
    });
  }

  showHistory(r: CbFlowSummary): void {
    this.runFlow.set(r.id);
    this.runPage.set(1);
    this.setTab('history');
  }

  // ------------------------------------------------------------------ customers

  loadSessions(): void {
    this.bot.getSessions({ flow_id: this.sessionFlow(), status: this.sessionStatus() || null, search: this.sessionSearch().trim(), page: this.sessionPage() }).subscribe({
      next: p => this.sessions.set(p),
      error: err => this.toast.error('Could not load customers', err?.error?.message),
    });
  }

  async stop(s: CbSession): Promise<void> {
    if (!(await this.toast.confirm('Take this customer out of the flow?', `+${s.customer_phone} will not get more templates from "${s.flow_name}" until they start again.`, 'Stop'))) return;
    this.bot.stopSession(s.id).subscribe({
      next: r => { this.toast.success(r.message); this.loadSessions(); },
      error: err => this.toast.error('Not stopped', firstError(err)),
    });
  }

  openChat(s: CbSession): void {
    if (s.conversation_id) this.router.navigate(['/app/whatsapp/inbox'], { queryParams: { c: s.conversation_id } });
  }

  // ------------------------------------------------------------------ history

  loadRuns(): void {
    this.bot.getExecutionHistory({ flow_id: this.runFlow(), status: this.runStatus() || null, search: this.runSearch().trim(), page: this.runPage() }).subscribe({
      next: p => this.runs.set(p),
      error: err => this.toast.error('Could not load the history', err?.error?.message),
    });
  }

  openRun(r: CbExecution): void {
    this.bot.getExecution(r.id).subscribe({
      next: d => this.detail.set(d),
      error: err => this.toast.error('Could not open the step', err?.error?.message),
    });
  }

  /** A session's saved answers as "city: Madurai · timeline: 3 - 6 months" ('' when none). */
  answersOf(variables: Record<string, string> | null | undefined): string {
    return Object.entries(variables ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
  }

  pages(p: CbPage<unknown> | null): number[] {
    if (!p || p.last_page <= 1) return [];
    const from = Math.max(1, p.current_page - 2);
    const to = Math.min(p.last_page, from + 4);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }
}

/** First validation message (or all of them, joined) of an API error. */
export function firstError(err: any, all = false): string | undefined {
  const errors = err?.error?.errors;
  if (!errors) return err?.error?.message;
  const list = Object.values(errors).flat() as string[];
  return all ? list.join(' • ') : list[0];
}
