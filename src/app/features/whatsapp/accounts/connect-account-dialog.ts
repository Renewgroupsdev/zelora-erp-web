import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { BranchOptionsService, parseUnitKey, unitKey } from '../../../shared/common-services/branch-options.service';
import { FacebookEmbeddedSignupService } from '../facebook-embedded-signup.service';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WaAccount, WaConnectSession } from '../whatsapp.models';

export interface ConnectDialogData {
  embeddedSignup: boolean;
  /** Reconnecting this account: its WABA is preselected and its branch kept. */
  reconnect?: WaAccount | null;
}

type Step = 'method' | 'pick';

/**
 * Connect (or reconnect) a WhatsApp Business Account, either way:
 *   - Business Account ID + Phone Number ID + access token, in one step
 *   - Embedded Signup popup, then pick which of the WABAs to connect and their branch / franchise
 * The token never comes back to the browser.
 */
@Component({
  selector: 'app-wa-connect-account-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './connect-account-dialog.html',
  styleUrl: './connect-account-dialog.scss',
})
export class ConnectAccountDialog {
  private readonly api = inject(WhatsAppApiService);
  private readonly fb = inject(FacebookEmbeddedSignupService);
  private readonly ref = inject(MatDialogRef<ConnectAccountDialog, WaAccount[] | null>);
  readonly data = inject<ConnectDialogData>(MAT_DIALOG_DATA);
  readonly branches = inject(BranchOptionsService);

  readonly step = signal<Step>('method');
  readonly busy = signal<'' | 'facebook' | 'token' | 'finish'>('');
  readonly error = signal<string | null>(null);
  readonly session = signal<WaConnectSession | null>(null);
  readonly selected = signal<Record<string, boolean>>({});

  token = '';
  phoneId = this.data.reconnect?.phone_numbers?.[0]?.phone_number_id ?? '';
  wabaHint = this.data.reconnect?.waba_id ?? '';
  showToken = false;
  branchKey = unitKey(this.data.reconnect?.branch_type, this.data.reconnect?.branch_id);
  restrictAccess = this.data.reconnect?.restrict_access ?? false;
  name = '';
  /** Meta Ad IDs (one per line) of this number's franchise ads; every other ad stays a normal-lead ad. */
  franchiseAdIds = '';
  /** Meta lead form IDs (one per line) of franchise forms; every other form stays a normal-lead form. */
  franchiseFormIds = '';

  readonly usable = computed(() => (this.session()?.wabas ?? []).filter(w => !w.error));
  readonly failed = computed(() => (this.session()?.wabas ?? []).filter(w => !!w.error));
  readonly chosen = computed(() => Object.entries(this.selected()).filter(([, v]) => v).map(([k]) => k));

  constructor() {
    this.branches.load().subscribe();
  }

  async connectWithFacebook(): Promise<void> {
    this.error.set(null);
    this.busy.set('facebook');
    try {
      const cfg = await new Promise<any>((resolve, reject) => this.api.connectConfig().subscribe({ next: resolve, error: reject }));
      if (!cfg.enabled) throw new Error('Embedded Signup is not configured on the server.');
      const result = await this.fb.launch(cfg);
      this.api.connectEmbedded({ code: result.code, state: cfg.state, waba_id: result.wabaId, phone_number_id: result.phoneNumberId }).subscribe({
        next: s => this.openPick(s),
        error: err => this.fail(err),
      });
    } catch (err: any) {
      this.fail(err);
    }
  }

  connectDirect(): void {
    const unit = parseUnitKey(this.branchKey);
    this.error.set(null);
    this.busy.set('token');
    this.api.connectDirect({
      waba_id: this.wabaHint.trim(),
      phone_number_id: this.phoneId.trim(),
      access_token: this.token.trim(),
      name: this.name.trim() || null,
      branch_type: unit?.type ?? null,
      branch_id: unit?.id ?? null,
      restrict_access: this.restrictAccess,
      franchise_ad_ids: this.idList(this.franchiseAdIds),
      franchise_form_ids: this.idList(this.franchiseFormIds),
    }).subscribe({
      next: res => this.ref.close(res.data),
      error: err => this.fail(err),
    });
  }

  /** A new account needs its franchise ad IDs and franchise form IDs (a reconnect keeps what it has). */
  idsMissing(): boolean {
    return !this.data.reconnect && (!this.idList(this.franchiseAdIds).length || !this.idList(this.franchiseFormIds).length);
  }

  private idList(text: string): string[] {
    return [...new Set(text.split(/[\s,;]+/).map(v => v.trim()).filter(Boolean))];
  }

  toggle(id: string, on: boolean): void {
    this.selected.update(s => ({ ...s, [id]: on }));
  }

  finish(): void {
    const s = this.session();
    if (!s || !this.chosen().length) return;
    const unit = parseUnitKey(this.branchKey);
    this.error.set(null);
    this.busy.set('finish');
    this.api.connectFinish({
      session_id: s.session_id,
      waba_ids: this.chosen(),
      name: this.chosen().length === 1 && this.name.trim() ? this.name.trim() : null,
      branch_type: unit?.type ?? null,
      branch_id: unit?.id ?? null,
      restrict_access: this.restrictAccess,
      franchise_ad_ids: this.idList(this.franchiseAdIds),
      franchise_form_ids: this.idList(this.franchiseFormIds),
    }).subscribe({
      next: res => this.ref.close(res.data),
      error: err => this.fail(err),
    });
  }

  back(): void {
    this.step.set('method');
    this.session.set(null);
    this.error.set(null);
  }

  close(): void {
    this.ref.close(null);
  }

  private openPick(s: WaConnectSession): void {
    this.busy.set('');
    this.session.set(s);
    const pre = new Set([...(s.preselected ?? []), ...(this.data.reconnect ? [this.data.reconnect.waba_id] : [])]);
    const usable = s.wabas.filter(w => !w.error);
    const selected: Record<string, boolean> = {};
    usable.forEach(w => (selected[w.id] = pre.size ? pre.has(w.id) : usable.length === 1));
    this.selected.set(selected);
    this.step.set('pick');
  }

  private fail(err: any): void {
    this.busy.set('');
    const errors = err?.error?.errors;
    const first = errors ? (Object.values(errors).flat()[0] as string) : null;
    this.error.set(first || err?.error?.message || err?.message || 'Something went wrong. Try again.');
  }
}
