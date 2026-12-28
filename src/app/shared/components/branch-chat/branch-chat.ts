import { CommonModule } from '@angular/common';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import { Component, DestroyRef, ElementRef, HostListener, TemplateRef, ViewContainerRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BranchChatService, ChatMember, ChatMessage, ChatPeer, ChatView, chatUnitKey, presenceText } from '../../common-services/branch-chat.service';
import { initials } from '../../utils/format.util';
import { ToastService } from '../../common-services/toast.service';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const FILE_TYPES = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'jpg', 'jpeg', 'png', 'webp'];
const EMOJIS = ['😀', '😄', '😁', '😂', '🤣', '😊', '🙂', '😉', '😍', '😘', '😎', '🤩', '🤔', '😅', '😇', '🙃', '😐', '😴', '😢', '😭',
  '😡', '😱', '🥳', '🤝', '👍', '👎', '👏', '🙌', '🙏', '👌', '✌️', '💪', '👋', '❤️', '💯', '🔥', '🎉', '✅', '❌', '⭐'];

/**
 * Top-navbar button + slide-in drawer for the branch / franchise group chat.
 * The drawer is rendered through a CDK overlay (attached to <body>): the navbar uses
 * `backdrop-filter`, which would otherwise trap a `position: fixed` drawer inside the header.
 */
@Component({
  selector: 'app-branch-chat',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './branch-chat.html',
  styleUrl: './branch-chat.scss',
})
export class BranchChat {
  readonly chat = inject(BranchChatService);
  private readonly overlay = inject(Overlay);
  private readonly vcr = inject(ViewContainerRef);
  private readonly drawerTpl = viewChild.required<TemplateRef<unknown>>('drawerTpl');
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly composerBox = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private overlayRef: OverlayRef | null = null;

  readonly open = signal(false);
  readonly tab = computed(() => this.chat.view());
  readonly initials = initials;
  readonly unitKey = chatUnitKey;
  readonly presence = presenceText;

  draft = '';
  readonly emojis = EMOJIS;
  readonly fileAccept = FILE_TYPES.map(t => `.${t}`).join(',');
  readonly emojiOpen = signal(false);
  readonly file = signal<File | null>(null);
  private readonly toast = inject(ToastService);
  readonly sending = signal(false);
  /** The own message whose text is in the composer for editing. */
  readonly editing = signal<ChatMessage | null>(null);
  /** Text after the "@" being typed; null while not tagging. */
  private readonly mentionQuery = signal<string | null>(null);
  private composer: HTMLTextAreaElement | null = null;

  readonly onlineCount = computed(() => this.chat.members().filter(m => m.online).length);
  /** Members tab order: the ones I pinned first, then who is online, otherwise as the server lists them. */
  readonly memberList = computed(() => [...this.chat.members()].sort((a, b) => Number(!!b.is_pinned) - Number(!!a.is_pinned) || Number(!!b.online) - Number(!!a.online)));
  readonly suggestions = computed(() => {
    const query = this.mentionQuery();
    // Tagging is for the group chat only.
    if (query === null || this.tab() !== 'chat') return [];
    return this.chat.members().filter(m => m.id !== this.chat.myId() && m.name.toLowerCase().includes(query));
  });
  /** My newest message: the one that carries "Seen". */
  private readonly myLastId = computed(() => this.chat.messages().filter(m => m.user_id === this.chat.myId()).at(-1)?.id ?? 0);
  private readonly lastMessageId = computed(() => this.chat.messages().at(-1)?.id ?? 0);

  constructor() {
    // Scroll to the newest message when one arrives (not on every poll, so reading older ones is not interrupted).
    effect(() => {
      this.lastMessageId();
      if (this.open() && this.tab() !== 'members') setTimeout(() => this.scrollToBottom(), 0);
    });
    // A chat popup was clicked: open the drawer on that conversation.
    effect(() => {
      const target = this.chat.openRequest();
      if (!target) return;
      untracked(() => {
        this.chat.openRequest.set(null);
        this.show();
        if (target.peer) this.openPrivate(target.peer);
        else if (target.unitKey) this.switchUnit(target.unitKey);
      });
    });
    inject(DestroyRef).onDestroy(() => this.overlayRef?.dispose());
  }

  toggle(): void {
    this.open() ? this.close() : this.show();
  }

  show(): void {
    if (!this.overlayRef) {
      this.overlayRef = this.overlay.create({
        hasBackdrop: true,
        backdropClass: 'cdk-overlay-dark-backdrop',
        panelClass: 'branch-chat-pane',
        width: 'min(400px, 100vw)',
        height: '100vh',
        positionStrategy: this.overlay.position().global().top('0').right('0'),
        scrollStrategy: this.overlay.scrollStrategies.block(),
      });
      this.overlayRef.backdropClick().subscribe(() => this.close());
    }
    if (!this.overlayRef.hasAttached()) this.overlayRef.attach(new TemplatePortal(this.drawerTpl(), this.vcr));
    this.open.set(true);
    this.chat.open();
    this.setTab('chat');
  }

  close(): void {
    this.overlayRef?.detach();
    this.open.set(false);
    this.chat.close();
  }

  setTab(tab: ChatView): void {
    this.clearComposer();
    this.chat.setView(tab);
    this.mentionQuery.set(null);
    if (tab === 'chat') setTimeout(() => this.scrollToBottom(), 0);
  }

  openPrivate(peer: ChatPeer | null): void {
    this.clearComposer();
    this.mentionQuery.set(null);
    this.chat.openPrivate(peer);
  }

  switchUnit(key: string): void {
    this.clearComposer();
    this.mentionQuery.set(null);
    this.chat.select(key);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.open()) this.close();
  }

  onDraftInput(el: HTMLTextAreaElement): void {
    this.composer = el;
    const typed = el.value.slice(0, el.selectionStart);
    const match = /(?:^|\s)@([^@\n]{0,30})$/.exec(typed);
    this.mentionQuery.set(match ? match[1].toLowerCase() : null);
  }

  pickMention(member: ChatMember): void {
    const at = this.composer?.selectionStart ?? this.draft.length;
    const before = this.draft.slice(0, at).replace(/@[^@\n]*$/, `@${member.name} `);
    this.draft = before + this.draft.slice(at);
    this.mentionQuery.set(null);
    this.composer?.focus();
  }

  send(): void {
    const body = this.draft.trim();
    const file = this.file();
    const editing = this.editing();
    if ((!body && !file && !editing?.file) || this.sending()) return;
    const lower = body.toLowerCase();
    const mentions = this.tab() === 'chat' ? this.chat.members().filter(m => lower.includes(`@${m.name.toLowerCase()}`)).map(m => m.id) : [];
    this.sending.set(true);
    this.mentionQuery.set(null);
    this.emojiOpen.set(false);
    if (editing) {
      this.chat.edit(editing, body, mentions, ok => {
        this.sending.set(false);
        if (ok) this.clearComposer();
      });
      return;
    }
    this.chat.send(body, mentions, file, ok => {
      this.sending.set(false);
      if (!ok) return;
      this.draft = '';
      this.file.set(null);
    });
  }

  pickFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again
    if (!file) return;
    if (!FILE_TYPES.includes(file.name.split('.').pop()!.toLowerCase())) return void this.toast.error(`Attach one of: ${FILE_TYPES.join(', ')}.`);
    if (file.size > MAX_FILE_BYTES) return void this.toast.error('The file must be 2 MB or smaller.');
    this.file.set(file);
  }

  /** Puts the emoji where the cursor is. */
  addEmoji(emoji: string, el: HTMLTextAreaElement): void {
    const at = el.selectionStart;
    this.draft = this.draft.slice(0, at) + emoji + this.draft.slice(el.selectionEnd);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(at + emoji.length, at + emoji.length);
    });
  }

  fileSize(bytes: number): string {
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  startEdit(m: ChatMessage): void {
    this.clearComposer();
    this.editing.set(m);
    this.draft = m.text;
    setTimeout(() => {
      const el = this.composerBox()?.nativeElement;
      if (!el) return;
      this.composer = el;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  cancelEdit(): void {
    this.clearComposer();
    this.mentionQuery.set(null);
  }

  private clearComposer(): void {
    this.editing.set(null);
    this.draft = '';
    this.file.set(null);
    this.emojiOpen.set(false);
  }

  onComposerKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const first = this.suggestions()[0];
      if (first) this.pickMention(first);
      else this.send();
    }
  }

  isMine(m: ChatMessage): boolean {
    return m.user_id === this.chat.myId();
  }

  /** The message split so every "@Name" of a tagged member can be highlighted. */
  parts(m: ChatMessage): { text: string; mention: boolean }[] {
    const names = this.chat.members()
      .filter(member => m.mentions.includes(member.id))
      .map(member => `@${member.name}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .sort((a, b) => b.length - a.length);
    if (!names.length) return [{ text: m.text, mention: false }];
    return m.text.split(new RegExp(`(${names.join('|')})`, 'i')).map((text, i) => ({ text, mention: i % 2 === 1 })).filter(p => p.text);
  }

  /** Read by the other person, or in a group by every other member. */
  seenByAll(m: ChatMessage): boolean {
    const others = this.tab() === 'private' ? [this.chat.peer()?.id ?? 0] : this.chat.members().filter(p => !p.no_login).map(p => p.id).filter(id => id !== this.chat.myId());
    return !!others.length && others.every(id => this.chat.reads().some(r => r.user_id === id && r.last_read_id >= m.id));
  }

  /** "Seen 12:46 PM" (private) or "Seen by A, B" (group), under my newest message only. */
  seenText(m: ChatMessage): string {
    if (m.id !== this.myLastId()) return '';
    const readers = this.chat.reads().filter(r => r.last_read_id >= m.id);
    if (!readers.length) return '';
    if (this.tab() === 'private') return `Seen ${new Date(readers[0].at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    const names = readers.map(r => this.chat.members().find(p => p.id === r.user_id)?.name).filter(Boolean);
    return names.length ? `Seen by ${names.join(', ')}` : '';
  }

  canDelete(m: ChatMessage): boolean {
    return this.isMine(m) || (this.tab() === 'chat' && this.chat.allAccess());
  }

  /** Deletes at once; the chat shows "This message was deleted" and the Audit Trail keeps the text. */
  remove(m: ChatMessage): void {
    if (this.editing()?.id === m.id) this.cancelEdit();
    this.chat.remove(m);
  }

  /** Date separator shown before the first message of each day. */
  dayLabel(list: ChatMessage[], i: number): string | null {
    const day = new Date(list[i].at).toDateString();
    if (i > 0 && new Date(list[i - 1].at).toDateString() === day) return null;
    if (day === new Date().toDateString()) return 'Today';
    if (day === new Date(Date.now() - 86400000).toDateString()) return 'Yesterday';
    return new Date(list[i].at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /** Index of the first message that arrived after the user last opened the chat. */
  firstUnreadIndex(list: ChatMessage[]): number {
    const seen = this.chat.dividerId();
    if (!seen) return -1;
    return list.findIndex(m => m.id > seen && !this.isMine(m));
  }

  /** Consecutive messages from the same sender are grouped (name shown once). */
  showSender(list: ChatMessage[], i: number): boolean {
    // An announcement starts its own run, so its label is never hidden under an ordinary message.
    return i === 0 || list[i - 1].user_id !== list[i].user_id || list[i - 1].common !== list[i].common || !!this.dayLabel(list, i);
  }

  private scrollToBottom(): void {
    const el = this.scroller()?.nativeElement;
    if (el) el.scrollTop = el.scrollHeight;
  }
}
