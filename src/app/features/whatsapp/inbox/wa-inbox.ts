import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, Subscription, catchError, concatMap, debounceTime, filter, forkJoin, from, interval, map, of, toArray } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { BellRealtimeService } from '../../../shared/common-services/bell-realtime.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { templatePreview } from '../templates/wa-templates';
import { WaPreviewModel, WaTemplatePreview } from '../templates/wa-template-preview';
import { WaAiApiService } from '../ai/wa-ai-api.service';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppChatbotService } from '../chatbot/whatsapp-chatbot.service';
import { CbFlowSummary } from '../chatbot/chatbot.models';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { WhatsAppUnreadService } from '../whatsapp-unread.service';
import { WaConversation, WaConversationDetails, WaMessage, WaTemplate } from '../whatsapp.models';
import { WaEmojiPicker } from './wa-emoji-picker';

type Filter = 'all' | 'unread' | 'open' | 'pending' | 'resolved' | 'mine' | 'unassigned' | 'ads' | 'facebook' | 'instagram' | 'organic' | 'favourites' | 'archived';

/** A file waiting in the send preview (WhatsApp's "add a caption" screen). */
interface PendingFile { file: File; url: string | null; kind: 'image' | 'video' | 'audio' | 'document'; caption: string; }

/** Inbox fallback reads (ms): socket down -> open chat / chat list; socket up -> one safety read when no signal came for this long. */

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MAX_MB: Record<string, number> = { image: 5, video: 16, audio: 16, document: 100 };

/**
 * Customer Inbox, built like WhatsApp Web: chats on the left, the conversation in the middle, contact info on the right.
 * Text, emoji, photos / videos / documents with captions (attach, drag & drop, paste), reactions, replies, message info,
 * search in chat, photo viewer, and approved templates when the 24-hour reply window is closed.
 * New messages arrive by polling (every few seconds) until the live socket channel is switched on.
 */
@Component({
  selector: 'app-wa-inbox',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, WaTemplatePreview, WaEmojiPicker],
  templateUrl: './wa-inbox.html',
  styleUrl: './wa-inbox.scss',
})
export class WaInbox implements OnInit, OnDestroy {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly ctx = inject(WhatsAppContextService);
  private readonly unread = inject(WhatsAppUnreadService);
  private readonly realtime = inject(BellRealtimeService);
  private readonly zone = inject(NgZone);
  private lastReadAt = Date.now();
  private readonly bot = inject(WhatsAppChatbotService);

  @ViewChild('thread') thread?: ElementRef<HTMLDivElement>;
  @ViewChild('composer') composer?: ElementRef<HTMLTextAreaElement>;

  readonly quickReactions = QUICK_REACTIONS;

  // chat list
  readonly conversations = signal<WaConversation[]>([]);
  readonly counts = signal({ unread: 0, open: 0, unassigned: 0, ads: 0 });
  readonly moreFilters = signal(false);

  // contact info panel
  readonly details = signal<WaConversationDetails | null>(null);
  readonly agents = signal<{ id: number; name: string }[]>([]);
  noteText = '';
  readonly canAssign = computed(() => this.auth.hasActionAccess('assign-whatsapp-conversations'));
  readonly listLoading = signal(true);
  readonly filter = signal<Filter>('all');
  readonly search = signal('');
  private readonly search$ = new Subject<string>();

  // conversation
  readonly activeId = signal<number | null>(null);
  readonly active = signal<WaConversation | null>(null);
  readonly messages = signal<WaMessage[]>([]);
  readonly threadLoading = signal(false);
  readonly olderLoading = signal(false);
  readonly noOlder = signal(false);
  readonly sending = signal(false);
  readonly showDetails = signal(false);
  readonly now = signal(Date.now());
  readonly atBottom = signal(true);
  readonly newBelow = signal(0);
  text = '';
  replyTo: WaMessage | null = null;

  // pop-ups
  readonly emojiOpen = signal(false);
  readonly attachOpen = signal(false);
  /** Test tool: type a customer reply (backend whatsapp.simulator.enabled + manage-whatsapp-chatbot). */
  readonly simulator = signal(false);
  readonly simOpen = signal(false);
  readonly simSending = signal(false);
  simText = '';
  simCaption = '';
  simFile: File | null = null;
  simPreview: string | null = null;
  readonly menuFor = signal<number | null>(null);
  /** viewport position of the open message menu (fixed, so the scrolling thread never clips it) */
  readonly menuPos = signal<{ top: number | null; bottom: number | null; right: number; maxHeight: number }>({ top: 0, bottom: null, right: 0, maxHeight: 400 });
  readonly reactFor = signal<number | null>(null);
  readonly infoFor = signal<WaMessage | null>(null);
  readonly lightbox = signal<WaMessage | null>(null);
  readonly dragging = signal(false);

  // search in chat
  readonly chatSearchOpen = signal(false);
  readonly chatQuery = signal('');
  readonly matchIndex = signal(0);

  // media
  readonly uploading = signal(false);
  readonly mediaUrls = signal<Record<number, SafeUrl>>({});
  readonly pending = signal<PendingFile[]>([]);
  readonly pendingIndex = signal(0);
  private objectUrls: string[] = [];

  // chat bot sheet: staff starts a live flow for this customer (sends its starting template)
  readonly botPanel = signal(false);
  readonly botFlows = signal<CbFlowSummary[]>([]);
  readonly botLoading = signal(false);
  readonly botStarting = signal<number | null>(null);
  readonly canBot = computed(() => this.auth.hasActionAccess('manage-whatsapp-chatbot') && this.auth.hasActionAccess('send-whatsapp-messages'));

  // template sheet
  readonly templatePanel = signal(false);
  readonly templates = signal<WaTemplate[]>([]);
  readonly templateId = signal<number | null>(null);
  readonly tick = signal(0);
  tValues: { header: { text: string; link: string; media_id: string; filename: string }; body: string[]; buttons: Record<number, string>; code: string } = blankValues();
  confirmOptIn = false;

  private readonly subs = new Subscription();

  readonly canSend = computed(() => this.auth.hasActionAccess('send-whatsapp-messages'));
  readonly canDelete = computed(() => this.auth.hasActionAccess('delete-whatsapp-messages'));
  /** WhatsApp-style confirm: delete one message, or the whole chat. */
  readonly confirmDelete = signal<{ kind: 'message'; message: WaMessage } | { kind: 'chat'; conversation: WaConversation } | null>(null);
  /** The chat row whose ⌄ menu is open (WhatsApp Web style). */
  readonly listMenuFor = signal<number | null>(null);
  readonly deleting = signal(false);

  /** Reactions are drawn on the message they react to, not as bubbles of their own. */
  readonly visible = computed(() => this.messages().filter(m => m.type !== 'reaction'));

  /** wamid -> reactions shown under it (the latest one of each side; an empty emoji removed it). */
  readonly reactions = computed(() => {
    const latest = new Map<string, Map<string, string>>();
    for (const m of this.messages()) {
      if (m.type !== 'reaction' || !m.context_wamid || m.status === 'failed') continue;
      const bySide = latest.get(m.context_wamid) ?? new Map<string, string>();
      bySide.set(m.direction, m.body ?? '');
      latest.set(m.context_wamid, bySide);
    }
    const out: Record<string, { emoji: string; mine: boolean }[]> = {};
    latest.forEach((bySide, wamid) => {
      const list = [...bySide.entries()].filter(([, e]) => !!e).map(([side, emoji]) => ({ emoji, mine: side === 'outbound' }));
      if (list.length) out[wamid] = list;
    });
    return out;
  });

  readonly matches = computed(() => {
    const q = this.chatQuery().trim().toLowerCase();
    if (!q) return [] as number[];
    return this.visible().filter(m => `${m.body ?? ''} ${m.button_text ?? ''} ${m.media?.filename ?? ''}`.toLowerCase().includes(q)).map(m => m.id);
  });

  readonly template = computed(() => this.templates().find(t => t.id === this.templateId()) ?? null);
  readonly templatePreviewModel = computed<WaPreviewModel | null>(() => {
    this.tick();
    const t = this.template();
    if (!t) return null;
    const base = templatePreview(t, this.active()?.phone_number?.label);
    if (t.category === 'AUTHENTICATION') return base;
    const model = { ...base, body: base.body.replace(/\{\{(\d+)\}\}/g, (m, n) => this.tValues.body[Number(n) - 1]?.trim() || m) };
    // a pasted header link previews like the uploaded picture
    if (model.header && this.headerMode === 'url' && this.validHeaderLink()) model.header = { ...model.header, mediaUrl: this.tValues.header.link.trim() };
    return model;
  });

  /** Header media source in the template sheet: upload a file, or paste a public https link. */
  headerMode: 'upload' | 'url' = 'upload';

  validHeaderLink(): boolean {
    return /^https:\/\/[^\s/$.?#][^\s]*$/i.test((this.tValues.header.link ?? '').trim());
  }

  setHeaderMode(mode: 'upload' | 'url'): void {
    this.headerMode = mode;
    if (mode === 'url') { this.tValues.header.media_id = ''; this.tValues.header.filename = ''; }
    else this.tValues.header.link = '';
    this.tick.update(v => v + 1);
  }

  readonly windowLabel = computed(() => {
    const c = this.active();
    this.now();
    if (!c?.window_expires_at) return { open: false, text: 'The customer has not written yet. Start with an approved template.' };
    const ms = new Date(c.window_expires_at).getTime() - Date.now();
    if (ms <= 0) return { open: false, text: 'More than 24 hours since the customer wrote. Only approved templates can be sent.' };
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    return { open: true, text: `You can reply freely for ${h}h ${m}m` };
  });

  /** Chips shown like WhatsApp's All / Unread / Favourites; the rest are in the ▾ menu. */
  readonly filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'unread', label: 'Unread' }, { key: 'favourites', label: 'Favourites' }, { key: 'ads', label: 'Ad leads' }, { key: 'mine', label: 'Mine' },
  ];
  readonly moreFilterList: { key: Filter; label: string; icon: string }[] = [
    { key: 'archived', label: 'Archived', icon: 'bi-archive' },
    { key: 'facebook', label: 'Facebook ad leads', icon: 'bi-facebook' },
    { key: 'instagram', label: 'Instagram ad leads', icon: 'bi-instagram' },
    { key: 'organic', label: 'Normal WhatsApp chats', icon: 'bi-whatsapp' },
    { key: 'unassigned', label: 'Unassigned', icon: 'bi-person-dash' },
    { key: 'open', label: 'Open', icon: 'bi-circle' },
    { key: 'pending', label: 'Pending', icon: 'bi-hourglass-split' },
    { key: 'resolved', label: 'Resolved', icon: 'bi-check2-circle' },
  ];
  readonly moreActive = computed(() => this.moreFilterList.find(f => f.key === this.filter()) ?? null);

  constructor() {
    effect(() => {
      this.ctx.accountId(); this.ctx.phoneNumberId(); this.filter(); this.search();
      untracked(() => this.loadList());
    });
    // Live customer messages: one socket channel per visible account, listened to by the session-wide bell service (idempotent;
    // re-run when the socket (re)connects). This page only subscribes to its stream in ngOnInit, so opening the inbox again works too.
    effect(() => {
      const ids = this.ctx.accounts().map(a => a.id);
      if (!this.realtime.live()) return;
      untracked(() => this.realtime.watchWhatsApp(ids));
    });
    // the contact panel's notes / ad details follow the open chat
    effect(() => {
      const id = this.activeId();
      const open = this.showDetails();
      untracked(() => {
        if (id && open) { this.loadDetails(id); this.loadShared(id); } else this.details.set(null);
      });
    });
  }

  // ------------------------------------------------------------------ contact info panel

  loadDetails(id: number): void {
    this.api.conversationDetails(id).subscribe({ next: d => { if (this.activeId() === id) this.details.set(d); } });
    if (!this.agents().length && this.canAssign()) this.api.agents().subscribe({ next: a => this.agents.set(a) });
  }

  assignTo(userId: number | null): void {
    const c = this.active();
    if (!c) return;
    this.api.assign(c.id, userId).subscribe({
      next: conv => { this.active.set(conv); this.loadList(true); this.loadDetails(c.id); this.toast.success(userId ? `Assigned to ${conv.assigned_user?.name}` : 'Unassigned'); },
      error: err => this.toast.error('Not assigned', firstError(err)),
    });
  }

  // ------------------------------------------------------------------ chat list ⋮ menu, hide / show the chat list

  readonly sideMenu = signal(false);
  /** Chat list hidden so the conversation uses the full width (desktop / tablet; phones keep their one-panel layout). */
  readonly listCollapsed = signal(localStorage.getItem('wa_list_collapsed') === '1');
  private readonly mobileQuery = window.matchMedia('(max-width: 760px)');
  readonly isMobile = signal(this.mobileQuery.matches);
  private readonly onMobileChange = (e: MediaQueryListEvent) => this.isMobile.set(e.matches);
  readonly collapsedView = computed(() => this.listCollapsed() && !this.isMobile());

  toggleList(): void {
    const v = !this.listCollapsed();
    this.listCollapsed.set(v);
    localStorage.setItem('wa_list_collapsed', v ? '1' : '0');
  }

  markAllRead(): void {
    this.sideMenu.set(false);
    this.api.markManyRead({ account_id: this.ctx.accountId(), phone_number_id: this.ctx.phoneNumberId() }).subscribe({
      next: () => {
        this.conversations.update(list => list.map(c => ({ ...c, unread_count: 0 })));
        this.counts.update(c => ({ ...c, unread: 0 }));
        this.unread.refresh();
        this.loadList(true);
        this.toast.success('All chats marked as read');
      },
      error: err => this.toast.error('Not marked as read', firstError(err)),
    });
  }

  // Select chats: tick several chats, then act on all of them
  readonly selecting = signal(false);
  readonly selected = signal<Set<number>>(new Set());

  startSelect(): void {
    this.sideMenu.set(false);
    this.selected.set(new Set());
    this.selecting.set(true);
  }

  stopSelect(): void {
    this.selecting.set(false);
    this.selected.set(new Set());
  }

  toggleSelected(id: number): void {
    this.selected.update(s => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  /** A click on a chat row: opens it, or ticks it while selecting. */
  rowClick(c: WaConversation): void {
    if (this.selecting()) this.toggleSelected(c.id);
    else this.open(c.id);
  }

  bulkRead(): void {
    const ids = [...this.selected()];
    if (!ids.length) return;
    this.api.markManyRead({ ids }).subscribe({
      next: () => {
        this.conversations.update(list => list.map(c => (ids.includes(c.id) ? { ...c, unread_count: 0 } : c)));
        this.unread.refresh();
        this.loadList(true);
        this.stopSelect();
        this.toast.success(ids.length === 1 ? 'Chat marked as read' : `${ids.length} chats marked as read`);
      },
      error: err => this.toast.error('Not marked as read', firstError(err)),
    });
  }

  bulkStatus(status: 'resolved' | 'open'): void {
    const ids = [...this.selected()];
    if (!ids.length) return;
    forkJoin(ids.map(id => this.api.setConversationStatus(id, status).pipe(catchError(() => of(null))))).subscribe(results => {
      const done = results.filter(Boolean).length;
      this.loadList(true);
      this.stopSelect();
      if (done === ids.length) this.toast.success(`${done} chat${done === 1 ? '' : 's'} ${status === 'resolved' ? 'resolved' : 'reopened'}`);
      else this.toast.warning('Some chats were not changed', `${done} of ${ids.length} changed.`);
    });
  }

  // Starred messages: this user's own stars, newest first; a click opens the chat at that message
  readonly starredOpen = signal(false);
  readonly starredList = signal<WaMessage[]>([]);
  readonly starredLoading = signal(false);
  private pendingJump: number | null = null;
  private jumpTries = 0;

  openStarred(): void {
    this.sideMenu.set(false);
    this.stopSelect();
    this.starredOpen.set(true);
    this.starredLoading.set(true);
    this.api.starredMessages().subscribe({
      next: list => { this.starredList.set(list); this.starredLoading.set(false); },
      error: err => { this.starredLoading.set(false); this.toast.error('Could not load starred messages', firstError(err)); },
    });
  }

  toggleStar(m: WaMessage): void {
    this.closePopups();
    const starred = !m.starred;
    const set = (v: boolean) => this.messages.update(list => list.map(x => (x.id === m.id ? { ...x, starred: v } : x)));
    set(starred);
    this.api.starMessage(m.id, starred).subscribe({
      next: () => { if (!starred) this.starredList.update(l => l.filter(x => x.id !== m.id)); },
      error: err => { set(!starred); this.toast.error(starred ? 'Not starred' : 'Not unstarred', firstError(err)); },
    });
  }

  jumpTo(m: WaMessage): void {
    if (this.isMobile()) { this.starredOpen.set(false); this.panel.set(null); }
    this.pendingJump = m.id;
    this.jumpTries = 0;
    if (this.activeId() === m.conversation_id) this.tryJump();
    else this.open(m.conversation_id); // open() calls tryJump() once the chat is loaded
  }

  /** Scrolls to the waiting starred message, loading older pages of the chat until it is there. */
  private tryJump(): void {
    const id = this.pendingJump;
    if (!id) return;
    setTimeout(() => {
      if (this.pendingJump !== id) return;
      const el = document.getElementById(`wa-msg-${id}`);
      if (el) {
        this.pendingJump = null;
        el.scrollIntoView({ block: 'center' });
        el.classList.add('flash');
        setTimeout(() => el.classList.remove('flash'), 1800);
      } else if (!this.noOlder() && this.jumpTries++ < 30) {
        this.loadOlder();
      } else {
        this.pendingJump = null;
        this.toast.warning('Message not found', 'It may have been deleted from this chat.');
      }
    }, 120);
  }

  // App lock: hides the whole inbox until the user's login password is entered again
  readonly locked = signal(localStorage.getItem('wa_inbox_locked') === '1');
  unlockPassword = '';
  readonly unlocking = signal(false);
  readonly unlockError = signal('');

  lock(): void {
    this.sideMenu.set(false);
    this.closePopups();
    this.unlockPassword = '';
    this.unlockError.set('');
    localStorage.setItem('wa_inbox_locked', '1');
    this.locked.set(true);
  }

  unlock(): void {
    const pw = this.unlockPassword;
    if (!pw || this.unlocking()) return;
    this.unlocking.set(true);
    this.unlockError.set('');
    this.api.unlockInbox(pw).subscribe({
      next: () => {
        this.unlocking.set(false);
        this.unlockPassword = '';
        localStorage.removeItem('wa_inbox_locked');
        this.locked.set(false);
        this.loadList(true);
        const id = this.activeId();
        if (id) { this.scrollDown(true); if (this.active()?.unread_count) this.markRead(id); }
      },
      error: err => {
        this.unlocking.set(false);
        this.unlockError.set(err?.status === 429 ? 'Too many attempts. Wait a minute and try again.' : err?.error?.errors?.password?.[0] ?? firstError(err));
      },
    });
  }

  // Log out, after a confirm
  readonly confirmLogout = signal(false);

  askLogout(): void {
    this.sideMenu.set(false);
    this.confirmLogout.set(true);
  }

  logout(): void {
    this.confirmLogout.set(false);
    localStorage.removeItem('wa_inbox_locked');
    this.auth.signOut().subscribe();
  }

  // ------------------------------------------------------------------ chat header ⋮ menu

  readonly chatMenu = signal(false);

  closeChat(): void {
    this.closePopups();
    this.stopMsgSelect();
    this.showDetails.set(false);
    this.activeId.set(null);
    this.active.set(null);
    this.messages.set([]);
    this.unread.viewingConversationId.set(null);
    this.router.navigate([], { queryParams: { c: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  readonly msgSelecting = signal(false);
  readonly pickedMsgs = signal<Set<number>>(new Set());
  readonly confirmBulkDelete = signal(false);

  startMsgSelect(): void {
    this.closePopups();
    this.pickedMsgs.set(new Set());
    this.msgSelecting.set(true);
  }

  stopMsgSelect(): void {
    this.msgSelecting.set(false);
    this.pickedMsgs.set(new Set());
    this.confirmBulkDelete.set(false);
  }

  togglePicked(m: WaMessage): void {
    if (m.id < 0) return; // still sending
    this.pickedMsgs.update(s => {
      const n = new Set(s);
      if (n.has(m.id)) n.delete(m.id); else n.add(m.id);
      return n;
    });
  }

  private picked(): WaMessage[] {
    return this.messages().filter(m => this.pickedMsgs().has(m.id));
  }

  copyPicked(): void {
    const text = this.picked().map(m => m.body ?? m.button_text ?? '').filter(Boolean).join('\n');
    if (!text) { this.toast.warning('Nothing to copy', 'The selected messages have no text.'); return; }
    navigator.clipboard?.writeText(text).then(() => { this.toast.success('Copied'); this.stopMsgSelect(); }, () => undefined);
  }

  starPicked(): void {
    const list = this.picked();
    if (!list.length) return;
    forkJoin(list.map(m => this.api.starMessage(m.id, true).pipe(map(() => m.id), catchError(() => of(0))))).subscribe(ids => {
      const done = new Set(ids.filter(Boolean));
      this.messages.update(all => all.map(m => (done.has(m.id) ? { ...m, starred: true } : m)));
      this.stopMsgSelect();
      if (done.size === list.length) this.toast.success('Starred');
      else this.toast.warning('Some messages were not starred', `${done.size} of ${list.length} starred.`);
    });
  }

  deletePicked(): void {
    const id = this.activeId();
    const list = this.picked();
    if (!id || !list.length || this.deleting()) return;
    this.deleting.set(true);
    // one at a time: each delete rewrites the chat's preview line
    from(list).pipe(
      concatMap(m => this.api.deleteMessage(id, m.id).pipe(map(() => m.id), catchError(() => of(0)))),
      toArray(),
    ).subscribe(ids => {
      const done = new Set(ids.filter(Boolean));
      this.deleting.set(false);
      if (this.activeId() === id) this.messages.update(all => all.filter(m => !done.has(m.id)));
      this.stopMsgSelect();
      this.loadList(true);
      if (done.size === list.length) this.toast.success('Deleted', '');
      else this.toast.warning('Some messages were not deleted', `${done.size} of ${list.length} deleted.`);
    });
  }

  readonly confirmBlock = signal(false);

  askBlock(): void {
    this.closePopups();
    this.confirmBlock.set(true);
  }

  toggleBlock(): void {
    const c = this.active();
    if (!c || this.deleting()) return;
    const blocked = !c.contact?.blocked;
    this.deleting.set(true);
    this.api.blockContact(c.id, blocked).subscribe({
      next: conv => {
        this.deleting.set(false);
        this.confirmBlock.set(false);
        if (this.activeId() === c.id) this.active.set(conv);
        this.loadList(true);
        this.toast.success(blocked ? 'Contact blocked' : 'Contact unblocked');
      },
      error: err => { this.deleting.set(false); this.confirmBlock.set(false); this.toast.error(blocked ? 'Not blocked' : 'Not unblocked', firstError(err)); },
    });
  }

  // ------------------------------------------------------------------ left rail: chats / starred / media / profile

  readonly panel = signal<'media' | 'profile' | null>(null);
  readonly me = computed(() => this.auth.currentUser());
  readonly mediaTypes = [
    { key: '', label: 'All' }, { key: 'image', label: 'Photos' }, { key: 'video', label: 'Videos' },
    { key: 'document', label: 'Docs' }, { key: 'audio', label: 'Voice' },
  ];
  readonly mediaType = signal('');
  readonly allMedia = signal<WaMessage[]>([]);
  readonly mediaLoading = signal(false);
  readonly mediaMore = signal(false);

  railGo(where: 'chats' | 'starred' | 'media' | 'profile'): void {
    if (this.collapsedView()) this.toggleList(); // a section needs the list panel
    this.stopSelect();
    if (where === 'starred') { this.panel.set(null); this.openStarred(); return; }
    this.starredOpen.set(false);
    this.panel.set(where === 'chats' ? null : where);
    if (where === 'media') this.loadAllMedia();
  }

  loadAllMedia(more = false): void {
    const last = more ? this.allMedia()[this.allMedia().length - 1] : null;
    if (!more) this.allMedia.set([]);
    this.mediaLoading.set(true);
    this.api.inboxMedia({
      type: this.mediaType() || undefined, before_id: last?.id, account_id: this.ctx.accountId(), phone_number_id: this.ctx.phoneNumberId(),
    }).subscribe({
      next: list => {
        this.mediaLoading.set(false);
        this.mediaMore.set(list.length >= 60);
        this.allMedia.update(old => [...old, ...list]);
        this.loadMedia(list.filter(m => m.type === 'image'));
      },
      error: err => { this.mediaLoading.set(false); this.toast.error('Could not load media', firstError(err)); },
    });
  }

  // contact panel: shared media / links / docs, this chat's starred messages, clear chat
  readonly sharedMedia = signal<WaMessage[]>([]);
  readonly sharedLinks = signal<string[]>([]);
  readonly sharedCount = computed(() => this.sharedMedia().length + this.sharedLinks().length);
  readonly mediaOpen = signal(false);
  readonly chatStarsOpen = signal(false);
  readonly chatStars = computed(() => this.starredList().filter(m => m.conversation_id === this.activeId()));
  readonly confirmClear = signal(false);

  isNarrow(): boolean {
    return window.innerWidth <= 1280; // the panel covers the conversation
  }

  private loadShared(id: number): void {
    this.sharedMedia.set([]);
    this.sharedLinks.set([]);
    this.mediaOpen.set(false);
    this.chatStarsOpen.set(false);
    this.api.sharedMedia(id).subscribe({
      next: r => {
        if (this.activeId() !== id) return;
        this.sharedMedia.set(r.media);
        this.sharedLinks.set(r.links);
        this.loadMedia(r.media.filter(m => m.type === 'image'));
      },
    });
    this.api.starredMessages().subscribe({ next: list => this.starredList.set(list) });
  }

  toggleChatStars(): void {
    this.chatStarsOpen.update(v => !v);
  }

  clearChat(): void {
    const id = this.activeId();
    if (!id || this.deleting()) return;
    this.deleting.set(true);
    this.api.clearChat(id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.confirmClear.set(false);
        if (this.activeId() === id) {
          this.messages.set([]);
          this.noOlder.set(true);
          this.sharedMedia.set([]);
          this.sharedLinks.set([]);
        }
        this.starredList.update(l => l.filter(m => m.conversation_id !== id));
        this.unread.markedRead(id);
        this.loadList(true);
        this.toast.success('Chat cleared', '');
      },
      error: err => { this.deleting.set(false); this.toast.error('Could not clear the chat', err?.error?.message); },
    });
  }

  // contact name: staff's own name for the number
  readonly editingName = signal<number | null>(null);
  nameText = '';
  readonly canRename = computed(() => this.canSend() || this.auth.hasActionAccess('edit-whatsapp-contacts'));

  editName(): void {
    const c = this.active();
    if (!c?.contact) return;
    this.nameText = c.contact.name?.startsWith('+') ? '' : c.contact.name ?? '';
    this.editingName.set(c.id);
  }

  saveName(): void {
    const c = this.active();
    if (!c) return;
    this.api.renameContact(c.id, this.nameText.trim()).subscribe({
      next: conv => {
        if (this.activeId() === c.id) this.active.set(conv);
        this.editingName.set(null);
        this.loadList(true);
        this.toast.success('Name saved');
      },
      error: err => this.toast.error('Name not saved', firstError(err)),
    });
  }

  takeChat(): void {
    const me = this.auth.currentUser() as any;
    if (me?.id) this.assignTo(me.id);
  }

  addNote(): void {
    const c = this.active();
    const note = this.noteText.trim();
    if (!c || !note) return;
    this.noteText = '';
    this.api.addNote(c.id, note).subscribe({
      next: n => this.details.update(d => (d ? { ...d, notes: [n, ...d.notes] } : d)),
      error: err => { this.noteText = note; this.toast.error('Note not saved', firstError(err)); },
    });
  }

  deleteNote(id: number): void {
    const c = this.active();
    if (!c) return;
    this.api.deleteNote(c.id, id).subscribe({
      next: () => this.details.update(d => (d ? { ...d, notes: d.notes.filter(n => n.id !== id) } : d)),
      error: err => this.toast.error('Not deleted', firstError(err)),
    });
  }

  /** "Facebook Ad" / "Instagram Ad" / "Meta Ad" / null for a normal WhatsApp chat. */
  sourceLabel(c: { lead_source?: string | null } | null | undefined): string | null {
    switch (c?.lead_source) {
      case 'facebook_ad': return 'Facebook Ad';
      case 'instagram_ad': return 'Instagram Ad';
      case 'ad': return 'Meta Ad';
      default: return null;
    }
  }

  /** The same soft colour for a contact every time (WhatsApp-style default avatars). */
  avatarColor(seed: string | null | undefined): string {
    const palette = ['#25d366', '#00a884', '#53bdeb', '#7f66ff', '#ff8c00', '#e5527f', '#02a698', '#d44f9b', '#5f6ff0', '#c79b00', '#0b8a73', '#a65fe3'];
    let h = 0;
    for (const ch of String(seed ?? '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return palette[h % palette.length];
  }

  initials(name: string | null | undefined): string {
    const clean = String(name ?? '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim();
    if (!clean || /^\d[\d ]*$/.test(clean)) return '';
    return clean.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  }

  ngOnInit(): void {
    this.ctx.load();
    this.subs.add(this.search$.pipe(debounceTime(300)).subscribe(v => this.search.set(v)));
    // New messages / delivery ticks / assignments arrive as a socket signal: re-read the list and the open chat at once
    // (a burst of signals is read once). 'all' = the socket reconnected: read what was missed while it was down.
    this.subs.add(this.realtime.waMessage$.subscribe(d => this.zone.run(() => this.onSocketMessage(d))));
    // Messages themselves arrive as pushes (onSocketMessage). 'whatsapp' = a chat-level change, read from the list only; 'all' = the
    // socket reconnected: read what was missed while it was down (list + the open chat).
    this.subs.add(this.realtime.topic$.pipe(filter(t => t === 'whatsapp'), debounceTime(600)).subscribe(() => this.onChangeSignal()));
    this.subs.add(this.realtime.topic$.pipe(filter(t => t === 'all'), debounceTime(250)).subscribe(() => this.sync()));
    // Socket only: no background polling. If the socket is down nothing is read until it reconnects (topic 'all' above
    // then reads what was missed); sending / opening a chat still reads once.
    this.subs.add(interval(30000).subscribe(() => this.now.set(Date.now())));
    this.mobileQuery.addEventListener('change', this.onMobileChange);

    // ?c=<id> opens that chat - on load, and when a new-message pop-up is clicked while the inbox is already open.
    this.subs.add(this.route.queryParamMap.subscribe(p => {
      const id = Number(p.get('c'));
      if (id) this.open(id);
    }));
  }

  ngOnDestroy(): void {
    clearTimeout(this.idsOnlyTimer);
    clearTimeout(this.idsOnlyRetry);
    this.mobileQuery.removeEventListener('change', this.onMobileChange);
    this.unread.viewingConversationId.set(null);
    this.subs.unsubscribe();
    this.objectUrls.forEach(u => URL.revokeObjectURL(u));
    this.pending().forEach(p => p.url && URL.revokeObjectURL(p.url));
  }

  /** Esc closes the top-most pop-up, like WhatsApp. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.locked()) return;
    if (this.chatMenu()) this.chatMenu.set(false);
    else if (this.confirmBlock()) this.confirmBlock.set(false);
    else if (this.confirmBulkDelete()) this.confirmBulkDelete.set(false);
    else if (this.msgSelecting()) this.stopMsgSelect();
    else if (this.confirmClear()) this.confirmClear.set(false);
    else if (this.confirmLogout()) this.confirmLogout.set(false);
    else if (this.sideMenu()) this.sideMenu.set(false);
    else if (this.lightbox()) this.lightbox.set(null);
    else if (this.pending().length) this.cancelPending();
    else if (this.infoFor()) this.infoFor.set(null);
    else if (this.emojiOpen() || this.attachOpen() || this.menuFor() !== null || this.reactFor() !== null || this.listMenuFor() !== null) this.closePopups();
    else if (this.templatePanel()) this.templatePanel.set(false);
    else if (this.botPanel()) this.botPanel.set(false);
    else if (this.chatSearchOpen()) this.toggleChatSearch();
    else if (this.replyTo) this.replyTo = null;
    else if (this.selecting()) this.stopSelect();
    else if (this.starredOpen()) this.starredOpen.set(false);
    else if (this.panel()) this.panel.set(null);
  }

  toggleMsgMenu(m: WaMessage, ev: Event): void {
    this.reactFor.set(null);
    if (this.menuFor() === m.id) { this.menuFor.set(null); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const gap = 4, edge = 8;
    const below = window.innerHeight - r.bottom - gap - edge;
    const above = r.top - gap - edge;
    const flip = below < 320 && above > below;
    const right = Math.max(edge, Math.min(window.innerWidth - r.right, window.innerWidth - 196));
    this.menuPos.set(flip
      ? { top: null, bottom: window.innerHeight - r.top + gap, right, maxHeight: above }
      : { top: r.bottom + gap, bottom: null, right, maxHeight: below });
    this.menuFor.set(m.id);
  }

  closePopups(): void {
    this.emojiOpen.set(false);
    this.attachOpen.set(false);
    this.menuFor.set(null);
    this.reactFor.set(null);
    this.listMenuFor.set(null);
    this.aiMenu.set(false);
    this.sideMenu.set(false);
    this.chatMenu.set(false);
  }

  // ------------------------------------------------------------------ chat list

  onSearch(v: string): void {
    this.search$.next(v);
  }

  readonly refreshing = signal(false);
  readonly listRefreshing = signal(false);


  /** Chat list + only the new messages of the open chat (incremental, after the last message shown). */
  private sync(): void {
    if (this.locked()) return;
    this.lastReadAt = Date.now();
    this.pollThread();
    this.loadList(true);
  }

  /** Header "Refresh chats": the list, counts and previews, and the open chat's new messages and ticks. Keeps the open chat and scroll. */
  refreshAll(): void {
    if (this.listRefreshing() || this.locked()) return;
    this.listRefreshing.set(true);
    this.lastReadAt = Date.now();
    this.pollThread();
    this.api.conversations({
      account_id: this.ctx.accountId(), phone_number_id: this.ctx.phoneNumberId(), filter: this.filter(), search: this.search(), per_page: 60,
    }).subscribe({
      next: r => {
        this.listRefreshing.set(false);
        this.applyList(r);
        this.unread.refresh();
      },
      error: err => { this.listRefreshing.set(false); this.toast.error('Could not refresh chats', firstError(err)); },
    });
  }

  /** Header refresh: reloads the open chat (messages, ticks, reply window) and the chat list now, without waiting for the poll. */
  refreshChat(): void {
    const id = this.activeId();
    if (!id || this.refreshing()) return;
    this.refreshing.set(true);
    this.loadList(true);
    this.api.conversationMessages(id).subscribe({
      next: r => {
        this.refreshing.set(false);
        if (this.activeId() !== id) return;
        this.active.set(r.conversation);
        this.messages.update(list => [...r.messages, ...list.filter(m => m.id < 0)]);
        this.loadMedia(r.messages);
        if (r.conversation?.unread_count) this.markRead(id);
      },
      error: err => { this.refreshing.set(false); this.toast.error('Could not refresh the chat', err?.error?.message); },
    });
  }

  loadList(quiet = false): void {
    if (this.locked() || !this.auth.isAuthenticated()) return;
    if (!quiet) this.listLoading.set(true);
    this.api.conversations({
      account_id: this.ctx.accountId(), phone_number_id: this.ctx.phoneNumberId(), filter: this.filter(), search: this.search(), per_page: 60,
    }).subscribe({
      next: r => this.applyList(r),
      error: () => this.listLoading.set(false),
    });
  }

  private applyList(r: any): void {
    this.conversations.set(r.page?.data ?? []);
    this.counts.set(r.counts);
    this.listLoading.set(false);
    const a = this.active();
    if (a) {
      const fresh = this.conversations().find(c => c.id === a.id);
      if (fresh) this.active.set({ ...fresh, unread_count: 0 });
    }
  }

  // ------------------------------------------------------------------ conversation

  open(id: number): void {
    if (this.activeId() === id) return;
    this.stopMsgSelect();
    this.activeId.set(id);
    this.unread.viewingConversationId.set(id);
    this.messages.set([]);
    this.replyTo = null;
    this.text = '';
    this.noOlder.set(false);
    this.newBelow.set(0);
    this.templatePanel.set(false);
    this.chatSearchOpen.set(false);
    this.chatQuery.set('');
    this.closePopups();
    this.threadLoading.set(true);
    this.router.navigate([], { queryParams: { c: id }, queryParamsHandling: 'merge', replaceUrl: true });
    this.api.conversationMessages(id).subscribe({
      next: r => {
        this.active.set(r.conversation);
        this.simulator.set(r.simulator && this.auth.hasActionAccess('manage-whatsapp-chatbot'));
        this.messages.set(r.messages);
        this.noOlder.set(r.messages.length < 60);
        this.threadLoading.set(false);
        this.loadMedia(r.messages);
        this.scrollDown(true);
        if (r.conversation?.unread_count) this.markRead(id);
        this.tryJump();
      },
      error: err => {
        this.threadLoading.set(false);
        this.pendingJump = null;
        this.toast.error('Could not open the chat', err?.error?.message);
      },
    });
  }

  private markRead(id: number): void {
    if (this.locked()) return; // a locked inbox is not being read
    // the customer gets blue ticks: only when this tab is really being looked at
    if (document.hidden) {
      document.addEventListener('visibilitychange', () => { if (this.activeId() === id) this.markRead(id); }, { once: true });
      return;
    }
    this.api.markRead(id).subscribe({ next: () => this.unread.markedRead(id) });
    this.conversations.update(list => list.map(c => (c.id === id ? { ...c, unread_count: 0 } : c)));
  }

  private pollThread(): void {
    const id = this.activeId();
    if (!id || this.threadLoading() || this.locked() || !this.auth.isAuthenticated()) return;
    const last = [...this.messages()].reverse().find(m => m.id > 0);
    this.api.conversationMessages(id, last ? { after_id: last.id } : {}).subscribe({
      next: r => {
        if (this.activeId() !== id) return;
        this.active.set(r.conversation);
        this.mergeFresh(id, r.messages);
        this.refreshStatuses(id);
      },
    });
  }

  /** Adds messages to the open chat (from the poll or straight from the socket): no duplicates, in order, scroll / badge, mark read. */
  private mergeFresh(id: number, fresh: WaMessage[]): void {
    if (!fresh.length || this.activeId() !== id) return;
    const shown = new Set(this.messages().map(m => m.id));
    const added = fresh.filter(m => !shown.has(m.id));
    this.messages.update(list => [
      ...list.filter(m => !fresh.some(f => f.id === m.id || (!!m.client_uid && f.client_uid === m.client_uid))),
      ...fresh,
    ].sort((a, b) => (a.id < 0 ? Number.MAX_SAFE_INTEGER : a.id) - (b.id < 0 ? Number.MAX_SAFE_INTEGER : b.id)));
    this.loadMedia(added);
    const incoming = added.filter(m => m.direction === 'inbound' && m.type !== 'reaction').length;
    if (this.atBottom()) this.scrollDown();
    else this.newBelow.update(n => n + incoming);
    if (incoming) this.markRead(id);
  }

  /**
   * A customer message pushed over the socket (private-whatsapp.{account}, `whatsapp.message`): shown in the open chat and the
   * chat list at once, with no API call. A chat that is not in the list yet (first message) triggers one list read.
   */
  private onSocketMessage(data: { conversation_id: number; message: WaMessage & { hidden?: boolean }; conversation: Partial<WaConversation> }): void {
    if (!data?.message || this.locked()) return;
    this.lastPushAt = Date.now();
    const id = data.conversation_id;
    const { hidden, ...message } = data.message;

    // Firebase mode sends ids only (no customer text): drop a deleted message, otherwise read what changed - at once, but once for a burst
    if (!message.type) {
      if (hidden) this.messages.update(list => list.filter(m => m.id !== message.id));
      clearTimeout(this.idsOnlyTimer);
      const read = () => { if (this.activeId() === id) this.pollThread(); this.loadList(true); };
      this.idsOnlyTimer = setTimeout(() => this.zone.run(() => {
        read();
        // Safety net: the first read can skip (a chat still loading) or return before the row is visible. Read once more if the
        // pushed message is still not on screen; no polling, one retry per event.
        clearTimeout(this.idsOnlyRetry);
        this.idsOnlyRetry = setTimeout(() => this.zone.run(() => {
          if (this.activeId() === id && !this.messages().some(m => m.id === message.id)) read();
          else if (this.activeId() !== id) this.loadList(true);
        }), 2000);
      }), 150);
      return;
    }

    // the open chat: a new message is added, a changed one (delivery tick, failure, saved media) is replaced in place, a deleted one leaves
    if (this.activeId() === id) {
      if (hidden) this.messages.update(list => list.filter(m => m.id !== message.id));
      else {
        const before = this.messages().find(m => m.id === message.id);
        this.mergeFresh(id, [{ ...message, starred: before?.starred ?? message.starred }]);
      }
    }

    // the chat list: patch the row from the pushed summary; a chat that is not in the list yet (first message) is read once
    const row = this.conversations().find(c => c.id === id);
    if (!row) { this.loadList(true); return; }
    const open = this.activeId() === id;
    const summary = data.conversation;
    const moved = !!summary.last_message_at && summary.last_message_at !== row.last_message_at;
    const patched: WaConversation = {
      ...row, ...summary,
      unread_count: open && !document.hidden ? 0 : (summary.unread_count ?? row.unread_count),
      window_open: message.direction === 'inbound' ? true : row.window_open,
    };
    this.conversations.update(list => moved ? [patched, ...list.filter(c => c.id !== id)] : list.map(c => (c.id === id ? patched : c)));
  }

  /** When the last socket push arrived: a "whatsapp changed" signal that comes with a push needs no API read. */
  private lastPushAt = 0;
  private idsOnlyTimer: ReturnType<typeof setTimeout> | undefined;
  private idsOnlyRetry: ReturnType<typeof setTimeout> | undefined;

  /**
   * Signal that something WhatsApp changed on the server (also sent for chat-level changes a push does not carry: assigned, resolved,
   * read elsewhere). Nothing to read when a push came with it. Without a push (it did not reach this page) the open chat and the
   * list are read, so a message never waits for a tab change or a reload.
   */
  private onChangeSignal(): void {
    if (this.locked() || Date.now() - this.lastPushAt < 2000) return;
    this.sync();
  }

  // ------------------------------------------------------------------ test tool: reply as the customer

  pickSimImage(input: HTMLInputElement): void {
    const f = input.files?.[0] ?? null;
    input.value = '';
    if (this.simPreview) URL.revokeObjectURL(this.simPreview);
    this.simFile = f;
    this.simPreview = f ? URL.createObjectURL(f) : null;
  }

  clearSimImage(): void {
    if (this.simPreview) URL.revokeObjectURL(this.simPreview);
    this.simFile = null;
    this.simPreview = null;
  }

  sendAsCustomer(): void {
    const id = this.activeId();
    const text = this.simText.trim();
    if (!id || this.simSending() || (!text && !this.simFile)) return;
    const body = this.simFile ? { kind: 'image' as const, image: this.simFile, caption: this.simCaption.trim() || text } : { kind: 'text' as const, text };
    this.simSending.set(true);
    this.api.simulateInbound(id, body).subscribe({
      next: () => {
        this.simSending.set(false);
        this.simText = '';
        this.simCaption = '';
        this.clearSimImage();
        this.pollThread();
        setTimeout(() => this.pollThread(), 2500); // a Chat Bot answer is sent from the queue
      },
      error: err => {
        this.simSending.set(false);
        this.toast.error('Could not add the customer message', err?.error?.message ?? err?.error?.errors?.image?.[0]);
      },
    });
  }

  private refreshStatuses(id: number): void {
    const pending = this.messages().filter(m => m.id > 0 && m.direction === 'outbound' && !['read', 'failed'].includes(m.status)).slice(-15);
    if (!pending.length) return;
    this.api.conversationMessages(id, { after_id: pending[0].id - 1, limit: 100 }).subscribe(r => {
      if (this.activeId() !== id) return;
      const byId = new Map(r.messages.map(m => [m.id, m]));
      this.messages.update(list => list.map(m => byId.get(m.id) ?? m));
    });
  }

  /** Scrolling to the top loads older messages; leaving the bottom shows the jump-down button. */
  onThreadScroll(): void {
    if (this.menuFor() !== null) this.menuFor.set(null);
    const el = this.thread?.nativeElement;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    this.atBottom.set(bottom);
    if (bottom) this.newBelow.set(0);
    if (el.scrollTop < 80) this.loadOlder();
  }

  loadOlder(): void {
    const id = this.activeId();
    const first = this.messages().find(m => m.id > 0);
    if (!id || !first || this.olderLoading() || this.noOlder()) return;
    const el = this.thread?.nativeElement;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    this.olderLoading.set(true);
    this.api.conversationMessages(id, { before_id: first.id, limit: 50 }).subscribe({
      next: r => {
        this.olderLoading.set(false);
        if (this.activeId() !== id) return;
        if (r.messages.length < 50) this.noOlder.set(true);
        this.messages.update(list => [...r.messages, ...list]);
        this.loadMedia(r.messages);
        // keep the message the user was reading in place
        setTimeout(() => { if (el) el.scrollTop = el.scrollHeight - before; });
        this.tryJump();
      },
      error: () => { this.olderLoading.set(false); this.pendingJump = null; },
    });
  }

  jumpDown(): void {
    this.newBelow.set(0);
    this.scrollDown(true);
  }

  // ------------------------------------------------------------------ composer

  onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      this.sendText();
    }
  }

  autoGrow(): void {
    const ta = this.composer?.nativeElement;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
  }

  insertEmoji(e: string): void {
    const ta = this.composer?.nativeElement;
    if (!ta || ta.disabled) { this.text += e; return; }
    const s = ta.selectionStart ?? this.text.length;
    const end = ta.selectionEnd ?? this.text.length;
    this.text = this.text.slice(0, s) + e + this.text.slice(end);
    setTimeout(() => { ta.focus(); ta.setSelectionRange(s + e.length, s + e.length); this.autoGrow(); });
  }

  sendText(): void {
    const c = this.active();
    const text = this.text.trim();
    if (!c || !text || this.sending()) return;
    if (!this.windowLabel().open) {
      this.toast.warning('Reply window closed', 'More than 24 hours since the customer wrote. Send an approved template instead.');
      this.openTemplates();
      return;
    }
    this.text = '';
    this.emojiOpen.set(false);
    setTimeout(() => this.autoGrow());
    this.post(c.id, { type: 'text', text, reply_to: this.replyTo?.wamid ?? null }, { type: 'text', body: text });
  }

  // ------------------------------------------------------------------ files: attach, drag & drop, paste, preview

  pickFiles(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    input.value = '';
    this.attachOpen.set(false);
    this.queueFiles(files);
  }

  onDragOver(ev: DragEvent): void {
    if (!this.activeId() || !ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    this.dragging.set(true);
  }

  onDrop(ev: DragEvent): void {
    ev.preventDefault();
    this.dragging.set(false);
    this.queueFiles(Array.from(ev.dataTransfer?.files ?? []));
  }

  onPaste(ev: ClipboardEvent): void {
    const files = Array.from(ev.clipboardData?.files ?? []);
    if (files.length) {
      ev.preventDefault();
      this.queueFiles(files);
    }
  }

  private queueFiles(files: File[]): void {
    if (!files.length || !this.active()) return;
    if (!this.windowLabel().open) {
      this.toast.warning('Reply window closed', 'Photos and files can only be sent within 24 hours of the customer\'s last message.');
      return;
    }
    const items: PendingFile[] = [];
    for (const file of files.slice(0, 10)) {
      const kind = kindOf(file.type);
      if (file.size > MAX_MB[kind] * 1024 * 1024) {
        this.toast.warning('File too large', `${file.name}: WhatsApp allows ${kind}s up to ${MAX_MB[kind]} MB.`);
        continue;
      }
      items.push({ file, kind, caption: '', url: kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : null });
    }
    if (!items.length) return;
    this.pending.update(list => [...list, ...items]);
    if (this.pending().length === items.length) {
      this.pendingIndex.set(0);
      // the text typed so far becomes the first caption, like WhatsApp
      if (this.text.trim()) { items[0].caption = this.text.trim(); this.text = ''; }
    }
  }

  removePending(i: number): void {
    const p = this.pending()[i];
    if (p?.url) URL.revokeObjectURL(p.url);
    this.pending.update(list => list.filter((_, j) => j !== i));
    this.pendingIndex.set(Math.max(0, Math.min(this.pendingIndex(), this.pending().length - 1)));
  }

  cancelPending(): void {
    this.pending().forEach(p => p.url && URL.revokeObjectURL(p.url));
    this.pending.set([]);
  }

  /** Uploads and sends every file in the preview, in order, each with its own caption. */
  async sendPending(): Promise<void> {
    const c = this.active();
    const items = this.pending();
    if (!c || !items.length) return;
    this.pending.set([]);
    this.uploading.set(true);
    for (const p of items) {
      try {
        const r: any = await new Promise((resolve, reject) => this.api.uploadMedia(c.phone_number_id, p.file).subscribe({ next: resolve, error: reject }));
        const kind = r.data.kind as string;
        this.post(c.id, { type: 'media', media_id: r.data.media_id, media_kind: kind, mime: r.data.mime, filename: r.data.filename, caption: p.caption.trim() || null },
          { type: kind, body: p.caption.trim() || null, media: { mime: r.data.mime, filename: r.data.filename, size: p.file.size, url: null } }, p.url);
      } catch (err: any) {
        this.toast.error('Not sent', `${p.file.name}: ${firstError(err)}`);
        if (p.url) URL.revokeObjectURL(p.url);
      }
    }
    this.uploading.set(false);
  }

  // ------------------------------------------------------------------ message actions

  react(m: WaMessage, emoji: string): void {
    const c = this.active();
    this.closePopups();
    if (!c || !m.wamid) return;
    if (!this.windowLabel().open) {
      this.toast.warning('Reply window closed', 'Reactions can only be sent within 24 hours of the customer\'s last message.');
      return;
    }
    const mine = this.reactions()[m.wamid]?.find(r => r.mine)?.emoji;
    const value = mine === emoji ? '' : emoji; // tapping your own reaction again removes it
    this.post(c.id, { type: 'reaction', reply_to: m.wamid, emoji: value }, { type: 'reaction', body: value || null, context_wamid: m.wamid }, null, false);
  }

  /** Reply (quote) like WhatsApp: any real message, yours or the customer's, inside the 24-hour window. A test-panel message is unknown to WhatsApp, so it cannot be quoted. */
  canReply(m: WaMessage): boolean {
    return this.canSend() && this.windowLabel().open && !!m.wamid && !this.isSim(m) && m.type !== 'reaction' && m.status !== 'failed';
  }

  reply(m: WaMessage): void {
    this.closePopups();
    this.replyTo = m;
    setTimeout(() => this.composer?.nativeElement?.focus());
  }

  /** Edit window of WhatsApp itself: a plain text message you sent, up to 15 minutes ago. */
  canEdit(m: WaMessage): boolean {
    if (m.direction !== 'outbound' || m.type !== 'text' || !m.body || !this.canReply(m)) return false;
    if (m.source === 'automation' || m.source === 'chatbot') return false;
    const sent = Date.parse(m.sent_at ?? m.created_at ?? '');
    return !Number.isNaN(sent) && Date.now() - sent <= 15 * 60 * 1000;
  }

  /**
   * Edit: the text goes back into the box with the original quoted. The WhatsApp Business API cannot change a message
   * already delivered to the customer's phone, so the corrected text is sent as a new message that quotes the original.
   */
  readonly editing = signal<WaMessage | null>(null);
  readonly editEmojiOpen = signal(false);
  editText = '';
  editAlsoSend = true;
  @ViewChild('editBox') editBox?: ElementRef<HTMLTextAreaElement>;

  edit(m: WaMessage): void {
    this.closePopups();
    this.editText = m.body ?? '';
    this.editEmojiOpen.set(false);
    this.editing.set(m);
    setTimeout(() => { const el = this.editBox?.nativeElement; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  }

  closeEdit(): void { this.editing.set(null); this.editEmojiOpen.set(false); }

  editChanged(): boolean {
    const t = this.editText.trim();
    return !!t && t !== (this.editing()?.body ?? '').trim();
  }

  addEditEmoji(e: string): void {
    const el = this.editBox?.nativeElement;
    const s = el?.selectionStart ?? this.editText.length;
    const end = el?.selectionEnd ?? s;
    this.editText = this.editText.slice(0, s) + e + this.editText.slice(end);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(s + e.length, s + e.length); });
  }

  saveEdit(): void {
    const m = this.editing();
    const c = this.active();
    if (!m || !c || !this.editChanged()) return;
    const text = this.editText.trim();
    this.closeEdit();
    this.api.editMessage(c.id, m.id, text).subscribe({
      next: res => {
        this.messages.update(list => list.map(x => (x.id === m.id ? { ...x, ...res.data } : x)));
        this.loadList(true);
        // the customer's phone keeps the old text: send the new one as a plain message (no quote)
        if (this.editAlsoSend && this.windowLabel().open) this.post(c.id, { type: 'text', text }, { type: 'text', body: text });
      },
      error: err => this.toast.error('Not edited', firstError(err)),
    });
  }

  // ------------------------------------------------------------------ delete for me / delete chat

  /** Added with the test tool: WhatsApp does not know it, so it cannot be reacted to (or quoted). */
  isSim(m: WaMessage): boolean {
    return !!m.wamid?.startsWith('wamid.SIM');
  }

  askDeleteMessage(m: WaMessage): void {
    this.closePopups();
    this.confirmDelete.set({ kind: 'message', message: m });
  }

  // ------------------------------------------------------------------ pin / archive / mute / favourite (personal)

  readonly muteMenuFor = signal<number | null>(null);

  /** Updates one chat in the list and, when it is the open chat, the header copy too. */
  private patchChat(id: number, patch: Partial<WaConversation>): void {
    this.conversations.update(list => list.map(c => (c.id === id ? { ...c, ...patch } : c)));
    if (this.active()?.id === id) this.active.update(c => (c ? { ...c, ...patch } : c));
  }

  setFlag(c: WaConversation, body: { pinned?: boolean; archived?: boolean; favourite?: boolean; muted?: '8h' | '1w' | 'always' | null }, done?: string): void {
    this.closePopups();
    this.muteMenuFor.set(null);
    this.api.setConversationFlags(c.id, body).subscribe({
      next: r => {
        this.patchChat(c.id, r.data);
        this.loadList(true); // pinned first / archived leaves the list
        if (done) this.toast.success(done);
      },
      error: err => this.toast.error('Not changed', firstError(err)),
    });
  }

  muteLabel(c: WaConversation): string {
    if (!c.muted_until) return 'Muted';
    const d = new Date(c.muted_until);
    return d.getFullYear() > new Date().getFullYear() + 50 ? 'Muted always' : `Muted until ${d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  }

  // ------------------------------------------------------------------ labels and export

  labelText = '';

  addLabel(): void {
    const c = this.active();
    const t = this.labelText.trim();
    if (!c || !t) return;
    this.labelText = '';
    this.saveLabels(c, [...(c.contact?.tags ?? []), t]);
  }

  removeLabel(tag: string): void {
    const c = this.active();
    if (c) this.saveLabels(c, (c.contact?.tags ?? []).filter(x => x !== tag));
  }

  private saveLabels(c: WaConversation, tags: string[]): void {
    this.api.setLabels(c.id, tags).subscribe({
      next: r => { if (this.activeId() === c.id) this.active.set(r.data); this.loadList(true); },
      error: err => this.toast.error('Labels not saved', firstError(err)),
    });
  }

  exportChat(format: 'txt' | 'csv'): void {
    const c = this.active();
    this.closePopups();
    if (!c) return;
    this.api.exportChat(c.id, format).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `whatsapp-${(c.contact?.name || c.contact?.wa_id || 'chat').replace(/[^\p{L}\p{N}]+/gu, '-')}.${format}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        this.toast.success('Chat exported');
      },
      error: err => this.toast.error('Chat not exported', firstError(err)),
    });
  }

  // ------------------------------------------------------------------ AI writing assistance (composer ✨)

  private readonly aiApi = inject(WaAiApiService);
  readonly canAi = computed(() => this.auth.hasActionAccess('view-whatsapp-ai'));
  readonly aiMenu = signal(false);
  readonly aiBusy = signal(false);
  readonly aiSummary = signal<string | null>(null);
  readonly aiLanguages = ['English', 'Tamil', 'Malayalam', 'Kannada'];
  readonly aiTones: { key: string; label: string }[] = [
    { key: 'professional', label: 'Professional' }, { key: 'friendly', label: 'Friendly' }, { key: 'polite', label: 'Polite' }, { key: 'short', label: 'Shorter' },
  ];

  /** Reply / follow-up / rewrite / translate fill the message box for review (nothing is sent); summarize opens a panel. */
  aiAssist(task: 'reply' | 'rewrite' | 'translate' | 'summarize' | 'followup', opt: { language?: string; tone?: string } = {}): void {
    const c = this.active();
    if (!c || this.aiBusy()) return;
    this.aiMenu.set(false);
    this.aiBusy.set(true);
    this.aiApi.assist({ task, text: this.text.trim() || undefined, whatsapp_conversation_id: c.id, ...opt }).subscribe({
      next: out => {
        this.aiBusy.set(false);
        if (task === 'summarize') { this.aiSummary.set(out); return; }
        this.text = out;
        setTimeout(() => { this.autoGrow(); this.composer?.nativeElement.focus(); });
      },
      error: err => { this.aiBusy.set(false); this.toast.error('AI assistant', firstError(err)); },
    });
  }

  /** Keeps the AI summary as an internal note on the chat (not sent to the customer). */
  addSummaryNote(summary: string): void {
    const c = this.active();
    if (!c) return;
    this.aiSummary.set(null);
    this.api.addNote(c.id, 'AI summary:\n' + summary).subscribe({
      next: n => { this.details.update(d => (d ? { ...d, notes: [n, ...d.notes] } : d)); this.toast.success('Saved as a note'); },
      error: err => this.toast.error('Note not saved', firstError(err)),
    });
  }

  // ------------------------------------------------------------------ forward

  readonly forwardMsg = signal<WaMessage | null>(null);
  readonly forwardPick = signal<number[]>([]);
  readonly forwardQuery = signal('');
  readonly forwarding = signal(false);
  readonly forwardTargets = computed(() => {
    const q = this.forwardQuery().trim().toLowerCase();
    return this.conversations().filter(c => c.id !== this.activeId() && (!q || `${c.contact?.name ?? ''} ${c.contact?.wa_id ?? ''}`.toLowerCase().includes(q)));
  });

  canForward(m: WaMessage): boolean {
    return this.canSend() && !this.isSim(m) && m.status !== 'failed' && ((m.type === 'text' && !!m.body) || ['image', 'video', 'audio', 'document'].includes(m.type));
  }

  openForward(m: WaMessage): void {
    this.closePopups();
    this.forwardPick.set([]);
    this.forwardQuery.set('');
    this.forwardMsg.set(m);
  }

  toggleForwardPick(id: number): void {
    this.forwardPick.update(p => (p.includes(id) ? p.filter(x => x !== id) : p.length < 5 ? [...p, id] : p));
  }

  sendForward(): void {
    const m = this.forwardMsg();
    const from = this.activeId();
    if (!m || !from || !this.forwardPick().length || this.forwarding()) return;
    this.forwarding.set(true);
    this.api.forwardMessage(from, m.id, this.forwardPick()).subscribe({
      next: r => this.finishForward(r.data),
      error: err => {
        const rows = err?.error?.data;
        if (Array.isArray(rows)) this.finishForward(rows);
        else { this.forwarding.set(false); this.toast.error('Not forwarded', firstError(err)); }
      },
    });
  }

  private finishForward(rows: { conversation_id: number; ok: boolean; message: string }[]): void {
    this.forwarding.set(false);
    const ok = rows.filter(r => r.ok).length;
    const bad = rows.find(r => !r.ok);
    if (ok) this.toast.success(ok === 1 ? 'Message forwarded' : `Forwarded to ${ok} chats`);
    if (bad) this.toast.warning('Not forwarded to every chat', bad.message);
    this.forwardMsg.set(null);
    this.loadList(true);
  }

  // ------------------------------------------------------------------ retry a failed message

  canRetry(m: WaMessage): boolean {
    return m.direction === 'outbound' && m.status === 'failed' && m.type === 'text' && !!m.body && this.canSend() && this.windowLabel().open;
  }

  /** Sends the same text again as a new message, then hides the failed one. */
  retry(m: WaMessage): void {
    const c = this.active();
    if (!c || !m.body) return;
    this.closePopups();
    this.post(c.id, { type: 'text', text: m.body, reply_to: m.context_wamid ?? null }, { type: 'text', body: m.body });
    if (m.id > 0) this.api.deleteMessage(c.id, m.id).subscribe({ error: () => undefined });
    this.messages.update(list => list.filter(x => x.id !== m.id));
  }

  /** From the chat header (the open chat) or from a chat row's ⌄ menu (any chat). */
  askDeleteChat(c: WaConversation | null = this.active()): void {
    this.closePopups();
    if (c) this.confirmDelete.set({ kind: 'chat', conversation: c });
  }

  doDelete(): void {
    const what = this.confirmDelete();
    const id = what?.kind === 'chat' ? what.conversation.id : this.activeId();
    if (!id || !what || this.deleting()) return;
    this.deleting.set(true);
    if (what.kind === 'message') {
      this.api.deleteMessage(id, what.message.id).subscribe({
        next: r => {
          this.deleting.set(false);
          this.confirmDelete.set(null);
          this.messages.update(list => list.filter(x => x.id !== what.message.id));
          this.active.set(r.data.conversation);
          this.conversations.update(list => list.map(c => (c.id === id ? { ...c, ...r.data.conversation } : c)));
          this.toast.success('Message deleted', '');
        },
        error: err => { this.deleting.set(false); this.toast.error('Could not delete the message', err?.error?.message); },
      });
    } else {
      this.api.deleteChat(id).subscribe({
        next: () => {
          this.deleting.set(false);
          this.confirmDelete.set(null);
          this.conversations.update(list => list.filter(c => c.id !== id));
          this.unread.markedRead(id);
          if (this.activeId() === id) {
            this.activeId.set(null);
            this.active.set(null);
            this.messages.set([]);
            this.router.navigate([], { queryParams: { c: null }, queryParamsHandling: 'merge', replaceUrl: true });
          }
          this.toast.success('Chat deleted', '');
        },
        error: err => { this.deleting.set(false); this.toast.error('Could not delete the chat', err?.error?.message); },
      });
    }
  }

  copy(m: WaMessage): void {
    this.closePopups();
    navigator.clipboard?.writeText(m.body ?? m.button_text ?? '').then(() => this.toast.success('Message copied'), () => undefined);
  }

  openMedia(m: WaMessage): void {
    if (m.type === 'image' || m.type === 'sticker') this.lightbox.set(m);
    else this.download(m);
  }

  // ------------------------------------------------------------------ search in chat

  toggleChatSearch(): void {
    this.chatSearchOpen.update(v => !v);
    if (!this.chatSearchOpen()) this.chatQuery.set('');
    this.matchIndex.set(0);
  }

  onChatQuery(v: string): void {
    this.chatQuery.set(v);
    this.matchIndex.set(Math.max(0, this.matches().length - 1));
    this.scrollToMatch();
  }

  stepMatch(dir: 1 | -1): void {
    const n = this.matches().length;
    if (!n) return;
    this.matchIndex.set((this.matchIndex() + dir + n) % n);
    this.scrollToMatch();
  }

  private scrollToMatch(): void {
    const id = this.matches()[this.matchIndex()];
    if (id) setTimeout(() => document.getElementById(`wa-msg-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  // ------------------------------------------------------------------ sending

  private post(conversationId: number, body: any, optimistic: Partial<WaMessage>, previewUrl?: string | null, scroll = true): void {
    const uid = uuid();
    const temp: WaMessage = {
      id: -Date.now() - Math.floor(Math.random() * 1000), client_uid: uid, conversation_id: conversationId, account_id: 0, phone_number_id: 0, contact_id: 0,
      direction: 'outbound', type: 'text', wamid: null, body: null, content: null, template: null, context_wamid: body.reply_to ?? null, button_text: null,
      button_payload: null, media: null, status: 'pending', error: null, source: 'inbox', timestamp: new Date().toISOString(), sent_at: null,
      delivered_at: null, read_at: null, failed_at: null, created_at: new Date().toISOString(), ...optimistic,
    };
    if (previewUrl) {
      this.objectUrls.push(previewUrl);
      this.mediaUrls.update(m => ({ ...m, [temp.id]: this.sanitizer.bypassSecurityTrustUrl(previewUrl) }));
    }
    this.messages.update(list => [...list, temp]);
    if (body.type !== 'reaction') this.replyTo = null;
    if (scroll) this.scrollDown(true);
    this.sending.set(true);

    this.api.sendInConversation(conversationId, { ...body, client_uid: uid }).subscribe({
      next: r => {
        this.sending.set(false);
        const url = this.mediaUrls()[temp.id];
        if (url) this.mediaUrls.update(m => ({ ...m, [r.data.id]: url }));
        this.messages.update(list => list.map(m => (m.id === temp.id ? r.data : m)));
        this.loadList(true);
      },
      error: err => {
        this.sending.set(false);
        if (err?.error?.data?.id) {
          this.messages.update(list => list.map(m => (m.id === temp.id ? err.error.data : m)));
        } else {
          this.messages.update(list => list.map(m => (m.id === temp.id ? { ...m, status: 'failed', error: { code: '', title: firstError(err), detail: null } } : m)));
        }
        this.toast.error('Not sent', firstError(err));
      },
    });
  }

  // ------------------------------------------------------------------ chat bot

  openBot(): void {
    const c = this.active();
    if (!c) return;
    this.closePopups();
    this.templatePanel.set(false);
    this.botPanel.set(true);
    this.botLoading.set(true);
    this.bot.getFlows({ account_id: c.account_id, status: 'active' }).subscribe({
      next: r => {
        this.botLoading.set(false);
        this.botFlows.set(r.data.filter(f => f.status === 'active' && f.start_template && (!f.phone_number || f.phone_number.id === c.phone_number_id)));
      },
      error: err => { this.botLoading.set(false); this.toast.error('Could not load chat bots', firstError(err)); },
    });
  }

  startBot(f: CbFlowSummary): void {
    const c = this.active();
    const to = c?.contact?.wa_id;
    if (!c || !to || this.botStarting() !== null) return;
    this.botStarting.set(f.id);
    this.bot.startFlow(f.id, { phone_number_id: c.phone_number_id, to, name: c.contact?.name ?? null }).subscribe({
      next: r => {
        this.botStarting.set(null);
        this.botPanel.set(false);
        this.toast.success('Chat bot started', r.message);
        this.refreshChat();
      },
      error: err => { this.botStarting.set(null); this.toast.error('Chat bot not started', firstError(err)); },
    });
  }

  // ------------------------------------------------------------------ templates

  openTemplates(): void {
    const c = this.active();
    if (!c) return;
    this.closePopups();
    this.templatePanel.set(true);
    this.api.templates({ account_id: c.account_id, sendable: 1, per_page: 200 }).subscribe({
      next: r => this.templates.set(r.page?.data ?? []),
      error: err => this.toast.error('Could not load templates', firstError(err)),
    });
  }

  pickTemplate(id: number | null): void {
    this.templateId.set(id);
    this.tValues = blankValues();
    this.headerMode = 'upload';
    const p = this.template()?.parameters;
    if (p) this.tValues.body = Array.from({ length: p.body }, (_, i) => (i === 0 ? this.active()?.contact?.name ?? '' : ''));
    this.confirmOptIn = this.active()?.contact?.opt_in_status === 'opted_in';
    this.tick.update(v => v + 1);
  }

  onTemplateHeaderFile(ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    const c = this.active();
    if (!file || !c) return;
    this.uploading.set(true);
    this.api.uploadMedia(c.phone_number_id, file).subscribe({
      next: r => { this.uploading.set(false); this.tValues.header.media_id = r.data.media_id; this.tValues.header.filename = r.data.filename; this.tick.update(v => v + 1); },
      error: err => { this.uploading.set(false); this.toast.error('File not uploaded', firstError(err)); },
    });
  }

  sendTemplate(): void {
    const c = this.active();
    const t = this.template();
    if (!c || !t) return;
    const p = t.parameters;
    const values: any = p.otp ? { code: this.tValues.code } : {
      body: this.tValues.body.slice(0, p.body),
      buttons: this.tValues.buttons,
      header: p.header ? (p.header.type === 'text' ? { text: this.tValues.header.text } : {
        media_id: this.tValues.header.media_id || undefined, link: this.tValues.header.media_id ? undefined : this.tValues.header.link || undefined,
        filename: this.tValues.header.filename || undefined,
      }) : undefined,
    };
    const preview = this.templatePreviewModel();
    this.templatePanel.set(false);
    this.post(c.id, { type: 'template', template_id: t.id, values, confirm_opt_in: this.confirmOptIn }, {
      type: 'template', body: preview?.body ?? t.body, template: { id: t.id, name: t.name, language: t.language },
      content: { buttons: preview?.buttons ?? [], footer: preview?.footer ?? null, header: preview?.header ?? null },
    });
  }

  setStatus(status: string): void {
    const c = this.active();
    if (!c) return;
    this.api.setConversationStatus(c.id, status).subscribe({
      next: r => { this.active.set(r.data); this.loadList(true); },
      error: err => this.toast.error('Not changed', firstError(err)),
    });
  }

  // ------------------------------------------------------------------ view helpers

  private loadMedia(list: WaMessage[]): void {
    for (const m of list) {
      if (!m.media?.url || this.mediaUrls()[m.id] || !['image', 'sticker', 'video', 'audio'].includes(m.type)) continue;
      this.api.mediaBlob(m.id).subscribe({
        next: blob => {
          const url = URL.createObjectURL(blob);
          this.objectUrls.push(url);
          this.mediaUrls.update(x => ({ ...x, [m.id]: this.sanitizer.bypassSecurityTrustUrl(url) }));
        },
      });
    }
  }

  download(m: WaMessage): void {
    this.closePopups();
    this.api.mediaBlob(m.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = m.media?.filename || `whatsapp-${m.id}.${(blob.type.split('/')[1] || 'bin').split(';')[0]}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      error: () => this.toast.error('File not available', 'WhatsApp keeps media for a limited time only.'),
    });
  }

  private scrollDown(force = false): void {
    setTimeout(() => {
      const el = this.thread?.nativeElement;
      if (el && (force || this.atBottom())) {
        el.scrollTop = el.scrollHeight;
        this.atBottom.set(true);
      }
    }, 30);
  }

  dayLabel(m: WaMessage, i: number): string | null {
    const d = new Date(m.timestamp ?? m.created_at ?? Date.now());
    const prev = this.visible()[i - 1];
    if (prev && new Date(prev.timestamp ?? prev.created_at ?? 0).toDateString() === d.toDateString()) return null;
    const today = new Date();
    const yesterday = new Date(Date.now() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    const days = (today.getTime() - d.getTime()) / 86_400_000;
    if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  }

  firstOfGroup(m: WaMessage, i: number): boolean {
    const prev = this.visible()[i - 1];
    if (!prev || prev.direction !== m.direction) return true;
    return new Date(prev.timestamp ?? prev.created_at ?? 0).toDateString() !== new Date(m.timestamp ?? m.created_at ?? 0).toDateString();
  }

  senderLabel(m: WaMessage, i: number): string | null {
    if (m.direction !== 'outbound') return null;
    const name = m.source === 'automation' ? 'Automatic reply' : m.source === 'chatbot' ? 'Chat bot' : m.sent_by?.name ?? null;
    const prev = this.visible()[i - 1];
    const prevName = prev?.direction === 'outbound' ? (prev.source === 'automation' ? 'Automatic reply' : prev.source === 'chatbot' ? 'Chat bot' : prev.sent_by?.name ?? null) : undefined;
    return name && (this.firstOfGroup(m, i) || prevName !== name) ? name : null;
  }

  listTime(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    const now = new Date();
    const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
    if (days === 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days === 1) return 'Yesterday';
    if (days < 7) return d.toLocaleDateString([], { weekday: 'long' });
    return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  timeOnMedia(m: WaMessage): boolean {
    return ['image', 'video', 'sticker'].includes(m.type) && !m.body;
  }

  /** 1-3 emoji and nothing else: shown large, without a bubble background, like WhatsApp. */
  jumbo(m: WaMessage): boolean {
    if (m.type !== 'text' || !m.body) return false;
    const t = m.body.trim();
    return t.length <= 24 && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s)+$/u.test(t) && (t.match(/\p{Extended_Pictographic}/gu)?.length ?? 0) <= 3;
  }

  quoted(m: WaMessage): WaMessage | null {
    return m.context_wamid ? this.messages().find(x => x.wamid === m.context_wamid) ?? null : null;
  }

  tick$(m: WaMessage): { icon: string; cls: string; title: string } {
    switch (m.status) {
      case 'pending': return { icon: 'bi-clock', cls: 'pending', title: 'Sending' };
      case 'accepted': case 'sent': return { icon: 'bi-check2', cls: '', title: 'Sent' };
      case 'delivered': return { icon: 'bi-check2-all', cls: '', title: 'Delivered' };
      case 'read': return { icon: 'bi-check2-all', cls: 'read', title: 'Read' };
      case 'failed': return { icon: 'bi-exclamation-circle-fill', cls: 'failed', title: m.error?.title ?? 'Not sent' };
      default: return { icon: '', cls: '', title: '' };
    }
  }

  isMatch(m: WaMessage): boolean {
    return this.matches().includes(m.id);
  }

  isCurrentMatch(m: WaMessage): boolean {
    return this.matches()[this.matchIndex()] === m.id;
  }

  format(text: string | null | undefined): string {
    let escaped = (text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    escaped = escaped
      .replace(/```([^`]+)```/g, '<code>$1</code>')
      .replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
      .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])/g, '$1<em>$2</em>')
      .replace(/~([^~\n]+)~/g, '<s>$1</s>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    const q = this.chatQuery().trim();
    if (q) {
      const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')})(?![^<]*>)`, 'gi');
      escaped = escaped.replace(re, '<mark>$1</mark>');
    }
    return escaped.replace(/\n/g, '<br>');
  }

  fileSize(bytes: number | null | undefined): string {
    if (!bytes) return '';
    return bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
  }

  fileExt(name: string | null | undefined): string {
    return (name?.split('.').pop() ?? 'FILE').toUpperCase().slice(0, 4);
  }

  varLabel(n: number): string {
    return `{{${n}}}`;
  }

  touch(): void {
    this.tick.update(v => v + 1);
  }
}

function kindOf(mime: string): 'image' | 'video' | 'audio' | 'document' {
  if (mime === 'image/jpeg' || mime === 'image/png') return 'image';
  if (mime === 'video/mp4' || mime === 'video/3gpp') return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

function blankValues() {
  return { header: { text: '', link: '', media_id: '', filename: '' }, body: [] as string[], buttons: {} as Record<number, string>, code: '' };
}

function uuid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
}

function firstError(err: any): string {
  const errors = err?.error?.errors;
  return (errors ? (Object.values(errors).flat()[0] as string) : null) || err?.error?.message || 'Try again.';
}
