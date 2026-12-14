import { Injectable, inject, signal } from '@angular/core';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from './api-route-constants';

/** app_settings key. '0' = off, anything else (or missing) = on. Only the Super Admin can change it (Settings page + API). */
export const NOTIFICATION_POPUPS_KEY = 'notification_popups_enabled';

const REFRESH_MS = 60_000;

/**
 * The ERP-wide switch for pop-up notifications (alert cards, WhatsApp message cards, desktop notifications and chimes).
 * The bell list is never switched off - requests and alerts still appear there. Read from the shared settings, so a change
 * by the Super Admin reaches every open session within a minute.
 */
@Injectable({ providedIn: 'root' })
export class NotificationSettingsService {
  private readonly api = inject(ApiDataService);
  /** On until the settings say otherwise. Use whenOn() for anything that could fire before the first read has finished. */
  readonly popupsEnabled = signal(true);
  private lastRead = 0;
  private reading = false;
  private loaded = false;
  private waiting: (() => void)[] = [];

  constructor() {
    this.refreshIfStale(); // read as soon as the app starts, before the first alert can arrive
  }

  /**
   * Runs `fn` only when pop-ups are on. Until the saved setting has been read for the first time `fn` waits, so an alert that fires
   * right after a page refresh cannot slip through while the setting is still loading.
   */
  whenOn(fn: () => void): void {
    this.refreshIfStale();
    if (!this.loaded) return void this.waiting.push(fn);
    if (this.popupsEnabled()) fn();
  }

  private finish(on: boolean): void {
    this.popupsEnabled.set(on);
    this.loaded = true;
    this.reading = false;
    const queued = this.waiting.splice(0);
    if (on) queued.forEach(fn => fn());
  }

  /** Re-reads the setting when the last read is older than a minute (cheap to call from hot paths). */
  refreshIfStale(): void {
    if (this.reading || Date.now() - this.lastRead < REFRESH_MS) return;
    this.reading = true;
    this.lastRead = Date.now();
    this.api.GET(`${ApiRoutesConstants.SETTINGS_GET}?_=${Date.now()}`).subscribe({
      next: (res: any) => this.finish(!['0', 'false', 'off'].includes(String(res?.data?.[NOTIFICATION_POPUPS_KEY] ?? '1').toLowerCase())),
      // could not read it: keep showing alerts (the safe default for approvals) rather than hide them
      error: () => this.finish(this.popupsEnabled()),
    });
  }

  /** Immediately reflects the value just saved on the Settings page. */
  applySaved(on: boolean): void {
    this.popupsEnabled.set(on);
    this.loaded = true;
    this.lastRead = Date.now();
  }
}
