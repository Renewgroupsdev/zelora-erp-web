import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, debounceTime, filter } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { ApiDataService } from '../../core/http/api.service';
import { environment } from '../../../environments/environment';
import { saveBlob } from '../utils/export.util';
import { AlertStackService } from './alert-stack.service';
import { BellRealtimeService } from './bell-realtime.service';
import { ToastService } from './toast.service';

/** How often the chat is re-read: a safety net while the socket is live, else the only way messages arrive. */
const UNITS_MS = { live: 30_000, offline: 5_000 };
const THREAD_MS = { live: 20_000, offline: 2_000 };

export interface ChatUnit {
  /** "all" is the common chat of every branch and franchise. */
  type: 'branch' | 'franchise' | 'all';
  can_send?: boolean;
  id: number;
  name: string;
  unread: number;
  latest: { id: number; sender: string; text: string; mentions_me: boolean } | null;
}

/** A private conversation with one person. */
export interface ChatPeer {
  id: number;
  name: string;
  role: string;
  online: boolean;
  last_seen?: string | null;
}

/** How far one person has read the conversation on screen. */
export interface ChatRead {
  user_id: number;
  last_read_id: number;
  at: string;
}

export interface ChatDirect extends ChatPeer {
  unread: number;
  latest: { id: number; mine: boolean; text: string };
}

export type ChatView = 'chat' | 'members' | 'private';

export interface ChatMessage {
  id: number;
  user_id: number;
  sender_name: string;
  sender_role: string;
  is_head: boolean;
  text: string;
  file: { name: string; size: number } | null;
  mentions: number[];
  deleted: boolean;
  edited: boolean;
  /** The sender may still edit it (their last message, sent minutes ago). */
  editable: boolean;
  /** Announcement to every branch and franchise. */
  common?: boolean;
  at: string;
}

export interface ChatMember {
  id: number;
  name: string;
  role: string;
  is_head: boolean;
  online: boolean;
  last_seen: string | null;
  /** An employee without a login: cannot read the chat or be messaged. */
  no_login?: boolean;
  /** Pinned by me to the top of the member list. */
  is_pinned?: boolean;
}

/** "Online", else "Last seen today 12:46 PM" / "yesterday" / the date. */
export function presenceText(person: { online: boolean; last_seen?: string | null; no_login?: boolean }): string {
  if (person.no_login) return 'No login';
  if (person.online) return 'Online';
  if (!person.last_seen) return 'Offline';
  const at = new Date(person.last_seen);
  const day = at.toDateString() === new Date().toDateString() ? 'today'
    : at.toDateString() === new Date(Date.now() - 86_400_000).toDateString() ? 'yesterday'
    : at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `Last seen ${day} ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

/** "branch:9" / "franchise:7" */
export const chatUnitKey = (unit: ChatUnit): string => `${unit.type}:${unit.id}`;

/**
 * Branch / franchise group chat. The server decides which groups a login may open: its own branch / franchise, or
 * every one with "View All Branch Chats".
 */
@Injectable({ providedIn: 'root' })
export class BranchChatService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ApiDataService);
  private readonly alerts = inject(AlertStackService);
  private readonly toast = inject(ToastService);
  private readonly realtime = inject(BellRealtimeService);
  /** A popup was clicked: the drawer opens on this conversation. */
  readonly openRequest = signal<{ unitKey?: string; peer?: ChatPeer } | null>(null);

  readonly units = signal<ChatUnit[]>([]);
  readonly allAccess = signal(false);
  readonly messages = signal<ChatMessage[]>([]);
  readonly members = signal<ChatMember[]>([]);
  readonly reads = signal<ChatRead[]>([]);
  /** Last message read before the chat was opened; the "New messages" divider goes after it, then disappears. */
  readonly dividerId = signal(0);
  /** True while the drawer is open. */
  readonly drawerOpen = signal(false);
  private readonly activeKey = signal('');
  /** Which drawer tab is showing, and with whom when it is a private chat. */
  readonly view = signal<ChatView>('chat');
  readonly peer = signal<ChatPeer | null>(null);
  readonly directs = signal<ChatDirect[]>([]);
  /** The signed-in person's role and branch / franchise, shown in the header. */
  readonly myRole = signal('');
  readonly myUnits = signal<string[]>([]);
  /** May start a private chat (an existing one can always be answered). */
  readonly canPrivate = signal(false);
  readonly unreadPrivate = computed(() => this.directs().reduce((sum, d) => sum + d.unread, 0));

  readonly unit = computed<ChatUnit | undefined>(() => this.units().find(u => chatUnitKey(u) === this.activeKey())
    // Opens on the own branch, not on the common chat listed above it.
    ?? this.units().find(u => u.type !== 'all') ?? this.units()[0]);
  readonly myId = computed(() => this.auth.currentUser()?.id ?? 0);
  readonly canView = computed(() => !!this.auth.currentUser() && this.auth.hasActionAccess('view-branch-chat'));
  readonly canSend = computed(() => !!this.auth.currentUser() && this.auth.hasActionAccess('send-branch-chat'));
  readonly unreadTotal = computed(() => this.units().reduce((sum, u) => sum + u.unread, 0) + this.unreadPrivate());

  /** Latest unread message already announced, per group; null until the first load (old messages stay quiet). */
  private announced: Record<string, number> | null = null;
  private dividerKey = '';
  private dividerTimer?: ReturnType<typeof setTimeout>;
  /** Newest message reported as read in the conversation on screen. */
  private marked = 0;

  constructor() {
    // Tab or browser closed: show offline now. `keepalive` lets the request finish after the page is gone.
    window.addEventListener('pagehide', () => {
      const token = localStorage.getItem('token');
      if (token && this.canView()) {
        void fetch(`${environment.apiBaseUrl}branch-chat/offline`, { method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
      }
    });

    // A message was sent somewhere: read straight away.
    this.realtime.topic$.pipe(filter(t => t === 'branch-chat' || t === 'all'), debounceTime(150), takeUntilDestroyed()).subscribe(() => {
      if (!this.canView()) return;
      this.loadUnits();
      if (this.drawerOpen()) this.loadThread();
    });

    effect(onCleanup => {
      if (!this.canView()) {
        this.reset();
        return;
      }
      untracked(() => this.loadUnits());
      const timer = this.every(UNITS_MS, () => this.loadUnits());
      onCleanup(() => clearInterval(timer));
    });

    const openKey = computed(() => {
      if (!this.drawerOpen()) return '';
      const peer = this.view() === 'private' ? this.peer() : null;
      if (peer) return `user:${peer.id}`;
      return this.unit() ? chatUnitKey(this.unit()!) : '';
    });
    effect(onCleanup => {
      if (!openKey()) return;
      untracked(() => this.loadThread());
      const timer = this.every(THREAD_MS, () => this.loadThread());
      onCleanup(() => clearInterval(timer));
    });
  }

  /** Runs `work` at the interval that fits the socket's state right now. */
  private every(ms: { live: number; offline: number }, work: () => void): ReturnType<typeof setInterval> {
    let last = Date.now();
    return setInterval(() => {
      if (Date.now() - last < (this.realtime.live() ? ms.live : ms.offline)) return;
      last = Date.now();
      work();
    }, 1_000);
  }

  select(key: string): void {
    this.activeKey.set(key);
    this.peer.set(null);
    this.members.set([]);
    this.clearThread();
    // The common chat has no members or history tab.
    if (key.startsWith('all:')) this.view.set('chat');
  }

  setView(view: ChatView): void {
    if (view === this.view()) return;
    // Leaving or entering a private chat shows another set of messages.
    if (this.peer() || view === 'private') this.clearThread();
    if (view !== 'private') this.peer.set(null);
    this.view.set(view);
    // Coming back to the group chat: what arrived meanwhile counts as read now.
    if (view === 'chat') this.loadThread();
  }

  openPrivate(peer: ChatPeer | null): void {
    this.clearThread();
    this.peer.set(peer);
    this.view.set('private');
  }

  private clearThread(): void {
    this.messages.set([]);
    this.reads.set([]);
    this.hideDivider();
    this.dividerKey = '';
  }

  private hideDivider(): void {
    clearTimeout(this.dividerTimer);
    this.dividerId.set(0);
  }

  open(): void {
    this.hideDivider();
    this.dividerKey = '';
    this.drawerOpen.set(true);
    this.loadUnits();
  }

  close(): void {
    this.drawerOpen.set(false);
  }

  send(body: string, mentions: number[], file: File | null, done: (ok: boolean) => void): void {
    const path = this.threadPath();
    if (!path) return;
    const form = new FormData();
    form.append('body', body);
    mentions.forEach(id => form.append('mentions[]', String(id)));
    if (file) form.append('file', file);
    (this.api.POST(`${path}/messages`, form) as Observable<any>).subscribe({
      next: () => { done(true); this.hideDivider(); this.loadThread(); },
      error: err => { done(false); this.toast.error(err?.error?.message || 'Could not send the message.'); },
    });
  }

  edit(message: ChatMessage, body: string, mentions: number[], done: (ok: boolean) => void): void {
    (this.api.POST(`branch-chat/messages/${message.id}/edit`, { body, mentions }) as Observable<any>).subscribe({
      next: () => { done(true); this.loadThread(); },
      error: err => { done(false); this.toast.error(err?.error?.message || 'Could not edit the message.'); },
    });
  }

  remove(message: ChatMessage): void {
    this.act(`branch-chat/messages/${message.id}/delete`, {}, 'Could not delete the message.');
  }

  pinMember(member: ChatMember): void {
    this.act(`branch-chat/members/${member.id}/pin`, {}, 'Could not pin the member.');
  }

  private act(path: string, body: object, failed: string): void {
    (this.api.POST(path, body) as Observable<any>).subscribe({
      next: () => this.loadThread(),
      error: err => this.toast.error(err?.error?.message || failed),
    });
  }

  download(message: ChatMessage): void {
    (this.api.GET_BLOB(`branch-chat/files/${message.id}`) as Observable<Blob>).subscribe({
      next: blob => saveBlob(blob, message.file?.name ?? 'file'),
      error: () => this.toast.error('Could not download the file.'),
    });
  }

  /** API path of the conversation on screen: the private one, else the group. */
  private threadPath(): string {
    const peer = this.view() === 'private' ? this.peer() : null;
    if (peer) return `branch-chat/direct/${peer.id}`;
    const unit = this.unit();
    return unit ? `branch-chat/${unit.type}/${unit.id}` : '';
  }

  private loadUnits(): void {
    (this.api.GET('branch-chat/units') as Observable<any>).subscribe({
      next: res => {
        const units = (res?.data ?? []) as ChatUnit[];
        const directs = (res?.meta?.directs ?? []) as ChatDirect[];
        this.allAccess.set(!!res?.meta?.all_access);
        this.myRole.set(res?.meta?.role ?? '');
        this.myUnits.set(res?.meta?.own_units ?? []);
        this.canPrivate.set(!!res?.meta?.can_private);
        this.announce(units, directs);
        this.units.set(units);
        this.directs.set(directs);
      },
      error: () => undefined,
    });
  }

  private loadThread(): void {
    const path = this.threadPath();
    if (!path) return;
    (this.api.GET(path) as Observable<any>).subscribe({
      next: res => {
        // Another conversation was picked while this was loading.
        if (this.threadPath() !== path) return;
        const messages = (res?.data?.messages ?? []) as ChatMessage[];
        if (this.dividerKey !== path && this.view() !== 'members') {
          this.dividerKey = path;
          this.marked = Number(res?.data?.last_read_id ?? 0);
          // Only what was unread on opening gets the divider, and only until it has been seen.
          this.hideDivider();
          if (messages.some(m => m.id > this.marked && m.user_id !== this.myId())) {
            this.dividerId.set(this.marked);
            this.dividerTimer = setTimeout(() => this.dividerId.set(0), 5_000);
          }
        }
        this.reads.set((res?.data?.reads ?? []) as ChatRead[]);
        if (path.startsWith('branch-chat/direct/') && !this.members().length) this.loadMembers();
        if (res?.data?.members) this.members.set(res.data.members as ChatMember[]);
        if (res?.data?.peer) this.peer.set(res.data.peer as ChatPeer);
        // The members tab keeps the group fresh but its messages are not on screen.
        if (this.view() === 'members') return;
        this.messages.set(messages);
        this.markRead(path, messages);
      },
      error: () => undefined,
    });
  }

  private loadMembers(): void {
    const unit = this.unit();
    if (!unit) return;
    (this.api.GET(`branch-chat/${unit.type}/${unit.id}`) as Observable<any>).subscribe({
      next: res => this.members.set((res?.data?.members ?? []) as ChatMember[]),
      error: () => undefined,
    });
  }

  private markRead(path: string, messages: ChatMessage[]): void {
    const last = messages.filter(m => m.user_id !== this.myId()).at(-1)?.id;
    const peer = this.view() === 'private' ? this.peer() : null;
    if (!last || last <= this.marked || document.visibilityState !== 'visible') return;
    const unitKey = peer || !this.unit() ? '' : chatUnitKey(this.unit()!);
    (this.api.POST(`${path}/read`, { last_id: last }) as Observable<any>).subscribe({
      next: () => {
        this.marked = last;
        if (peer) this.directs.update(list => list.map(d => (d.id === peer.id ? { ...d, unread: 0 } : d)));
        else this.units.update(list => list.map(u => (chatUnitKey(u) === unitKey ? { ...u, unread: 0 } : u)));
      },
      error: () => undefined,
    });
  }

  /** Popup for a new message in a chat that is not on screen. */
  private announce(units: ChatUnit[], directs: ChatDirect[]): void {
    const current = this.drawerOpen() ? this.threadPath() : '';
    const incoming = [
      ...units.filter(u => u.latest).map(u => ({
        key: chatUnitKey(u), path: `branch-chat/${u.type}/${u.id}`, id: u.latest!.id, icon: u.latest!.mentions_me ? 'bi-at' : 'bi-chat-dots-fill',
        title: u.latest!.mentions_me ? `${u.latest!.sender} mentioned you · ${u.name}` : `${u.latest!.sender} · ${u.name}`, text: u.latest!.text,
        target: { unitKey: chatUnitKey(u) } as { unitKey?: string; peer?: ChatPeer },
      })),
      ...directs.filter(d => !d.latest.mine && d.unread).map(d => ({
        key: `user:${d.id}`, path: `branch-chat/direct/${d.id}`, id: d.latest.id, icon: 'bi-person-lock',
        title: `Private message · ${d.name}`, text: d.latest.text,
        target: { peer: d } as { unitKey?: string; peer?: ChatPeer },
      })),
    ];
    const seen = this.announced;
    this.announced = { ...seen, ...Object.fromEntries(incoming.map(m => [m.key, m.id])) };
    if (!seen) return;
    for (const m of incoming) {
      if (m.id <= (seen[m.key] ?? 0) || m.path === current) continue;
      this.alerts.show({ tone: 'success', icon: m.icon, title: m.title, text: m.text, duration: 6000, onClick: () => this.openRequest.set(m.target) });
    }
  }

  private reset(): void {
    this.units.set([]);
    this.directs.set([]);
    this.peer.set(null);
    this.view.set('chat');
    this.messages.set([]);
    this.members.set([]);
    this.drawerOpen.set(false);
    this.announced = null;
  }
}
