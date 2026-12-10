import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { WF_STATUS, WfOptions, WfStatus, WfSummary } from './flows.models';
import { WhatsAppFlowsService, flowError } from './whatsapp-flows.service';

type View = 'flows' | 'library';

/**
 * Meta Connections -> WhatsApp Flows: every Flow of the visible accounts (search, status and category filters, pages),
 * its lifecycle actions, and the Flow Library to start a new one. The builder opens at /app/whatsapp/flows/:id.
 */
@Component({
  selector: 'app-wa-flows',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './wa-flows.html',
  styleUrl: './wa-flows.scss',
})
export class WaFlows {
  private readonly flows = inject(WhatsAppFlowsService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly ctx = inject(WhatsAppContextService);

  readonly STATUS = WF_STATUS;
  readonly statuses: (WfStatus | 'ARCHIVED' | '')[] = ['', 'DRAFT', 'PUBLISHED', 'LOCAL', 'DEPRECATED', 'BLOCKED', 'THROTTLED', 'ARCHIVED'];

  readonly canManage = computed(() => this.auth.hasActionAccess('manage-whatsapp-flows'));
  readonly canPublish = computed(() => this.auth.hasActionAccess('publish-whatsapp-flows'));
  readonly canDelete = computed(() => this.auth.hasActionAccess('delete-whatsapp-flows'));

  readonly view = signal<View>('flows');
  readonly rows = signal<WfSummary[]>([]);
  readonly counts = signal<Partial<Record<string, number>>>({});
  readonly pagination = signal<{ page: number; last_page: number; total: number } | null>(null);
  readonly loading = signal(true);
  readonly status = signal<WfStatus | 'ARCHIVED' | ''>('');
  readonly category = signal('');
  readonly search = signal('');
  readonly page = signal(1);
  readonly busy = signal<number | null>(null);
  readonly options = signal<WfOptions | null>(null);

  // create dialog
  readonly creating = signal(false);
  readonly saving = signal(false);
  readonly form = { account_id: null as number | null, flow_name: '', categories: [] as string[], template: 'join_now', create_lead: true };

  readonly connected = computed(() => this.ctx.accounts().filter(a => a.status === 'connected'));
  readonly total = computed(() => Object.entries(this.counts()).filter(([k]) => k !== 'ARCHIVED').reduce((n, [, v]) => n + (v ?? 0), 0));

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.flows.options().subscribe({ next: o => this.options.set(o), error: () => this.options.set(null) });
    effect(() => {
      this.ctx.accountId(); this.status(); this.category(); this.page();
      untracked(() => this.load());
    });
  }

  load(): void {
    this.loading.set(true);
    this.flows.list({ account_id: this.ctx.accountId(), status: this.status() || null, category: this.category() || null, search: this.search().trim(), page: this.page(), per_page: 15 }).subscribe({
      next: r => { this.rows.set(r.data); this.counts.set(r.counts); this.pagination.set(r.pagination); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error('Could not load the Flows', flowError(err)); },
    });
  }

  onSearch(v: string): void {
    this.search.set(v);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => { this.page.set(1); this.load(); }, 300);
  }

  setStatus(s: WfStatus | 'ARCHIVED' | ''): void { this.status.set(s); this.page.set(1); }

  open(r: WfSummary): void { this.router.navigate(['/app/whatsapp/flows', r.id]); }

  // ------------------------------------------------------------------ create (Flow Library)

  startCreate(templateKey = 'join_now'): void {
    const t = this.options()?.templates.find(x => x.key === templateKey);
    this.form.account_id = this.ctx.accountId() ?? this.connected()[0]?.id ?? null;
    this.form.template = templateKey;
    this.form.flow_name = templateKey === 'join_now' ? 'JOIN_NOW' : '';
    this.form.categories = [...(t?.categories ?? ['OTHER'])];
    this.form.create_lead = true;
    this.creating.set(true);
  }

  toggleCategory(c: string): void {
    this.form.categories = this.form.categories.includes(c) ? this.form.categories.filter(x => x !== c) : [...this.form.categories, c];
  }

  create(): void {
    const t = this.options()?.templates.find(x => x.key === this.form.template);
    if (!this.form.account_id || !this.form.flow_name.trim() || !this.form.categories.length || !t) return;
    this.saving.set(true);
    this.flows.create({ account_id: this.form.account_id, flow_name: this.form.flow_name.trim(), categories: this.form.categories, flow_json: t.flow_json, create_lead: this.form.create_lead }).subscribe({
      next: r => {
        this.saving.set(false);
        this.creating.set(false);
        r.data.meta_flow_id ? this.toast.success('Flow created', r.message ?? undefined) : this.toast.error('Saved here, not on Meta yet', r.message ?? undefined);
        this.router.navigate(['/app/whatsapp/flows', r.data.id]);
      },
      error: err => { this.saving.set(false); this.toast.error('Flow not created', flowError(err)); },
    });
  }

  syncFromMeta(): void {
    const id = this.ctx.accountId() ?? this.connected()[0]?.id;
    if (!id) return;
    this.busy.set(-1);
    this.flows.syncAccount(id).subscribe({
      next: r => { this.busy.set(null); this.toast.success('Synced', r.message ?? undefined); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Sync failed', flowError(err)); },
    });
  }

  // ------------------------------------------------------------------ row actions

  duplicate(r: WfSummary): void {
    this.act(r, this.flows.duplicate(r.id), 'Copied as a new draft', copy => this.router.navigate(['/app/whatsapp/flows', copy.id]));
  }

  refresh(r: WfSummary): void { this.act(r, this.flows.refresh(r.id), 'Status refreshed'); }

  async publish(r: WfSummary): Promise<void> {
    if (!(await this.toast.confirm(`Publish "${r.flow_name}"?`, 'A published Flow can be sent to customers but can no longer be edited. To change it later you duplicate it.', 'Publish'))) return;
    this.act(r, this.flows.publish(r.id), 'Flow published');
  }

  async deprecate(r: WfSummary): Promise<void> {
    if (!(await this.toast.confirm(`Deprecate "${r.flow_name}"?`, 'It can no longer be sent. Messages already delivered keep working until they expire.', 'Deprecate'))) return;
    this.act(r, this.flows.deprecate(r.id), 'Flow deprecated');
  }

  archive(r: WfSummary): void { this.act(r, this.flows.archive(r.id, !r.archived), r.archived ? 'Restored' : 'Archived'); }

  async remove(r: WfSummary): Promise<void> {
    if (!(await this.toast.confirm(`Delete "${r.flow_name}"?`, r.meta_flow_id ? 'The draft is deleted on Meta too. Its submissions are kept.' : 'Its submissions are kept.', 'Delete'))) return;
    this.busy.set(r.id);
    this.flows.remove(r.id).subscribe({
      next: () => { this.busy.set(null); this.toast.success('Flow deleted'); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not deleted', flowError(err)); },
    });
  }

  private act(r: WfSummary, call: ReturnType<WhatsAppFlowsService['refresh']>, done: string, after?: (d: { id: number }) => void): void {
    this.busy.set(r.id);
    call.subscribe({
      next: res => { this.busy.set(null); this.toast.success(done, res.message ?? undefined); after ? after(res.data) : this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not done', flowError(err)); },
    });
  }

  categoryLabel(c: string): string {
    return c.replace(/_/g, ' ').toLowerCase().replace(/^\w/, x => x.toUpperCase());
  }
}
