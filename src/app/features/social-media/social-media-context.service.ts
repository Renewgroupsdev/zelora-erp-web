import { Injectable, computed, inject, signal } from '@angular/core';
import { SmAccount, SmAccountsResponse } from './social-media.models';
import { SocialMediaService } from './social-media.service';

/** The connected Pages (each with its linked Instagram account) and the one chosen in the planner header (null = all). */
@Injectable({ providedIn: 'root' })
export class SocialMediaContextService {
  private readonly api = inject(SocialMediaService);
  private static readonly KEY = 'sm.connection';

  readonly accounts = signal<SmAccount[]>([]);
  readonly config = signal<Omit<SmAccountsResponse, 'accounts'> | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly connectionId = signal<number | null>(Number(localStorage.getItem(SocialMediaContextService.KEY)) || null);
  readonly account = computed(() => this.accounts().find(a => a.id === this.connectionId()) ?? null);
  readonly timezone = computed(() => this.config()?.timezone ?? 'Asia/Kolkata');

  load(force = false): void {
    if (this.loading() || (this.accounts().length && !force)) return;
    this.loading.set(true);
    this.api.accounts().subscribe({
      next: r => {
        const { accounts, ...config } = r;
        this.accounts.set(accounts);
        this.config.set(config);
        if (this.connectionId() && !accounts.some(a => a.id === this.connectionId())) this.select(null);
        this.error.set(null);
        this.loading.set(false);
      },
      error: () => { this.error.set('Could not load the connected accounts.'); this.loading.set(false); },
    });
  }

  setAccounts(accounts: SmAccount[]): void { this.accounts.set(accounts); }

  select(id: number | null): void {
    this.connectionId.set(id);
    id ? localStorage.setItem(SocialMediaContextService.KEY, String(id)) : localStorage.removeItem(SocialMediaContextService.KEY);
  }
}
