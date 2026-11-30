import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { AutoFlowStatus, AutoFlowSummary } from './automation.models';

const STATUS: Record<AutoFlowStatus, { label: string; pill: string }> = {
  draft: { label: 'Draft', pill: '' },
  active: { label: 'Live', pill: 'green' },
  paused: { label: 'Paused', pill: 'orange' },
  archived: { label: 'Archived', pill: '' },
};

const TRIGGER: Record<string, string> = {
  manual: 'Started by staff',
  new_conversation: 'New conversations',
  keyword: 'Keyword',
};

/** Automation Rules: every automation flow with its state and numbers; opens the visual builder. */
@Component({
  selector: 'app-wa-automations',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink],
  templateUrl: './wa-automations.html',
  styleUrl: './wa-automations.scss',
})
export class WaAutomations {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly ctx = inject(WhatsAppContextService);

  readonly rows = signal<AutoFlowSummary[]>([]);
  readonly loading = signal(true);
  readonly statusFilter = signal<AutoFlowStatus | ''>('');
  readonly search = signal('');
  readonly busy = signal<number | null>(null);

  // new automation dialog
  readonly creating = signal(false);
  newName = '';
  newAccountId: number | null = null;

  readonly canManage = computed(() => this.auth.hasActionAccess('manage-whatsapp-automation'));
  readonly connected = computed(() => this.ctx.accounts().filter(a => a.status === 'connected'));
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.rows().filter(r => !q || r.name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q));
  });
  readonly totals = computed(() => {
    const rows = this.rows();
    return {
      live: rows.filter(r => r.status === 'active').length,
      open: rows.reduce((n, r) => n + r.open_journeys, 0),
      started: rows.reduce((n, r) => n + r.executions_count, 0),
      completed: rows.reduce((n, r) => n + r.completed_count, 0),
    };
  });

  readonly STATUS = STATUS;
  readonly TRIGGER = TRIGGER;

  constructor() {
    this.ctx.load();
    effect(() => {
      this.ctx.accountId();
      this.statusFilter();
      untracked(() => this.load());
    });
  }

  load(): void {
    this.loading.set(true);
    this.api.automations({ account_id: this.ctx.accountId(), status: this.statusFilter() || null }).subscribe({
      next: rows => { this.rows.set(rows); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error('Could not load automations', err?.error?.message); },
    });
  }

  completion(r: AutoFlowSummary): number {
    return r.executions_count ? Math.round((r.completed_count / r.executions_count) * 100) : 0;
  }

  open(r: AutoFlowSummary): void {
    this.router.navigate(['/whatsapp/automation', r.id]);
  }

  startCreate(): void {
    this.newName = '';
    this.newAccountId = this.ctx.accountId() ?? (this.connected().length === 1 ? this.connected()[0].id : null);
    this.creating.set(true);
  }

  create(): void {
    if (!this.newName.trim() || !this.newAccountId) return;
    this.busy.set(-1);
    this.api.createAutomation({ account_id: this.newAccountId, name: this.newName.trim() }).subscribe({
      next: r => { this.busy.set(null); this.creating.set(false); this.router.navigate(['/whatsapp/automation', r.data.id]); },
      error: err => { this.busy.set(null); this.toast.error('Could not create the automation', this.firstError(err)); },
    });
  }

  setStatus(r: AutoFlowSummary, status: 'active' | 'paused' | 'archived'): void {
    this.busy.set(r.id);
    this.api.setAutomationStatus(r.id, status).subscribe({
      next: res => { this.busy.set(null); this.toast.success(res.message); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not changed', this.firstError(err)); },
    });
  }

  duplicate(r: AutoFlowSummary): void {
    this.busy.set(r.id);
    this.api.duplicateAutomation(r.id).subscribe({
      next: res => { this.busy.set(null); this.toast.success(res.message); this.router.navigate(['/whatsapp/automation', res.data.id]); },
      error: err => { this.busy.set(null); this.toast.error('Could not copy', this.firstError(err)); },
    });
  }

  async remove(r: AutoFlowSummary): Promise<void> {
    if (!(await this.toast.confirm(`Delete "${r.name}"?`, 'Its journey history is kept. Customers still in it must be stopped first.', 'Delete'))) return;
    this.busy.set(r.id);
    this.api.deleteAutomation(r.id).subscribe({
      next: res => { this.busy.set(null); this.toast.success(res.message); this.load(); },
      error: err => { this.busy.set(null); this.toast.error('Not deleted', this.firstError(err)); },
    });
  }

  private firstError(err: any): string | undefined {
    const errors = err?.error?.errors;
    return errors ? (Object.values(errors).flat()[0] as string) : err?.error?.message;
  }
}
