import { NotificationSettingsService } from '../../shared/common-services/notification-settings.service';
import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, debounceTime, filter, interval } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { BellRealtimeService } from '../../shared/common-services/bell-realtime.service';
import { WhatsAppApiService } from './whatsapp-api.service';
import { WaConversation } from './whatsapp.models';

/** One "new message" pop-up (bottom right, like WhatsApp Web's notification). */
export interface WaIncomingAlert {
  key: number;
  conversationId: number;
  name: string;
  number: string;
  preview: string;
  count: number;
}

const NOTIFICATION_ICON = 'assets/Renew-plus-logo-favicon.png';
const POLL_MS = 10_000;
const ALERT_MS = 7_000;

/**
 * Unread WhatsApp chats for the whole app: the green count on the sidebar's WhatsApp Business link and the pop-up /
 * desktop notification / sound when a customer writes, on whatever page the user is. Polls the inbox list (unread chats
 * only); the first poll after sign-in only records what is already unread, so old messages do not pop up again.
 */
@Injectable({ providedIn: 'root' })
export class WhatsAppUnreadService implements OnDestroy {
  private readonly api = inject(WhatsAppApiService);
  private readonly auth = inject(AuthService);
  private readonly notifySettings = inject(NotificationSettingsService);
  private readonly router = inject(Router);
  private readonly realtime = inject(BellRealtimeService);
  private lastReadAt = 0;

  /** Chats with at least one unread message (the number WhatsApp shows on its "Chats" tab). */
  readonly unreadChats = signal(0);
  /** Unread messages across those chats. */
  readonly unreadMessages = signal(0);
  readonly alerts = signal<WaIncomingAlert[]>([]);
  /** The chat open in the inbox right now: a message there is already being read, so it does not pop up. */
  readonly viewingConversationId = signal<number | null>(null);
  readonly badge = computed(() => (this.unreadChats() > 99 ? '99+' : String(this.unreadChats())));

  private readonly seen = new Map<number, string>();
  private seeded = false;
  private started = false;
  private busy = false;
  private askedPermission = false;
  private userId: number | null = null;
  private sub?: Subscription;
  private nextKey = 1;
  private audio?: AudioContext;

  /** Starts polling once (from the layout). A login without inbox access never calls the API. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.refresh();
    // A WhatsApp message / status / assignment was saved on the server: re-read the unread chats at once (socket). The timer is only
    // the slow safety net while the socket is live (or the usual poll when it is not).
    // (a burst of signals - message saved, chat updated, tick - is read once)
    this.sub = this.realtime.topic$.pipe(filter(t => t === 'whatsapp' || t === 'all'), debounceTime(800)).subscribe(() => this.refresh());
    this.sub.add(interval(POLL_MS).subscribe(() => { if (!this.realtime.skipPoll(this.lastReadAt)) this.refresh(); }));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  refresh(): void {
    // Checked on every tick: permissions may load after the layout, and change on re-login.
    const userId = this.auth.isAuthenticated() ? (this.auth.currentUser() as { id?: number } | null)?.id ?? null : null;
    if (userId !== this.userId) {
      // another login in this tab: start over, so that user's existing unread chats do not pop up as new
      this.userId = userId;
      this.seen.clear();
      this.seeded = false;
      this.alerts.set([]);
    }
    if (!userId || !this.auth.hasActionAccess('view-whatsapp-inbox')) {
      this.unreadChats.set(0);
      this.unreadMessages.set(0);
      return;
    }
    if (!this.askedPermission && 'Notification' in window && Notification.permission === 'default') {
      this.askedPermission = true;
      // Asked on the first click anywhere: browsers ignore a permission request that no user gesture started.
      document.addEventListener('click', () => Notification.requestPermission().catch(() => undefined), { once: true });
    }
    if (this.busy) return;
    this.busy = true;
    this.api.conversations({ filter: 'unread', per_page: 50 }).subscribe({
      next: r => {
        this.busy = false;
        this.lastReadAt = Date.now();
        const chats = r.page?.data ?? [];
        this.unreadChats.set(r.counts?.unread ?? chats.length);
        this.unreadMessages.set(chats.reduce((n, c) => n + (c.unread_count || 0), 0));
        this.detectNew(chats);
      },
      error: () => (this.busy = false),
    });
  }

  /** Opens the chat in the inbox (also when the inbox is already the open page). */
  openChat(conversationId: number): void {
    this.dismiss(...this.alerts().filter(a => a.conversationId === conversationId).map(a => a.key));
    this.router.navigate(['/app/whatsapp/inbox'], { queryParams: { c: conversationId } });
  }

  dismiss(...keys: number[]): void {
    this.alerts.update(list => list.filter(a => !keys.includes(a.key)));
  }

  /** The inbox marked a chat read: the count drops without waiting for the next poll. */
  markedRead(conversationId: number): void {
    this.seen.delete(conversationId);
    this.refresh();
  }

  private detectNew(chats: WaConversation[]): void {
    const fresh: WaConversation[] = [];
    for (const c of chats) {
      const stamp = c.last_message_at ?? '';
      if (this.seeded && c.last_message_direction === 'inbound' && !c.muted && this.seen.get(c.id) !== stamp && this.viewingConversationId() !== c.id) {
        fresh.push(c);
      }
      this.seen.set(c.id, stamp);
    }
    // forget chats that are read now, so their next message alerts again
    const ids = new Set(chats.map(c => c.id));
    [...this.seen.keys()].forEach(id => !ids.has(id) && this.seen.delete(id));
    this.seeded = true;

    if (!fresh.length) return;
    // pop-ups switched off by the Super Admin: neither chime nor cards (waits until the setting has been read)
    this.notifySettings.whenOn(() => {
      this.ping();
      fresh.slice(0, 3).forEach(c => this.alert(c));
    });
  }

  private alert(c: WaConversation): void {
    const number = c.contact?.wa_id ? `+${c.contact.wa_id}` : '';
    const name = c.contact?.name || c.contact?.profile_name || number || 'WhatsApp';
    const preview = c.last_message_preview || 'New message';
    const key = this.nextKey++;
    this.alerts.update(list => [...list.filter(a => a.conversationId !== c.id), { key, conversationId: c.id, name, number, preview, count: c.unread_count }].slice(-3));
    setTimeout(() => this.dismiss(key), ALERT_MS);

    // Desktop notification when the ERP tab is not the one being looked at.
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      // the Renew Plus logo (same file as the browser tab icon in index.html), not the default favicon.ico
      const n = new Notification(name, { body: preview, tag: `wa-${c.id}`, icon: NOTIFICATION_ICON });
      n.onclick = () => { window.focus(); this.openChat(c.id); n.close(); };
    }
  }

  /** Short two-tone chime (no audio file needed). Browsers stay silent until the user has clicked on the page once. */
  private ping(): void {
    try {
      this.audio ??= new AudioContext();
      const ctx = this.audio;
      [880, 1320].forEach((hz, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + i * 0.12;
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.2);
      });
    } catch {
      // no audio available: the pop-up is enough
    }
  }
}
