import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnDestroy, OnInit, SecurityContext, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer } from '@angular/platform-browser';
import { Subject, Subscription, debounceTime } from 'rxjs';
import { ToastService } from '../../../shared/common-services/toast.service';
import { AiChat, AiConfig, AiMessage, WaAiApiService } from './wa-ai-api.service';

/** Customer Inbox -> AI Assistant: private chats with the configured AI (Meta AI / Muse Spark by default), streamed answers. */
@Component({
  selector: 'app-wa-ai',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './wa-ai.html',
  styleUrl: './wa-ai.scss',
})
export class WaAi implements OnInit, OnDestroy {
  private readonly api = inject(WaAiApiService);
  private readonly toast = inject(ToastService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly subs = new Subscription();
  private run: Subscription | null = null;
  private readonly search$ = new Subject<string>();

  @ViewChild('thread') thread?: ElementRef<HTMLDivElement>;
  @ViewChild('box') box?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('file') fileInput?: ElementRef<HTMLInputElement>;

  readonly config = signal<AiConfig | null>(null);
  readonly chats = signal<AiChat[]>([]);
  readonly chatsLoading = signal(true);
  readonly activeId = signal<number | null>(null);
  readonly messages = signal<AiMessage[]>([]);
  readonly threadLoading = signal(false);
  readonly generating = signal(false);
  /** The answer being streamed (not stored yet). */
  readonly live = signal('');
  readonly menuFor = signal<number | null>(null);
  readonly renaming = signal<number | null>(null);
  readonly confirm = signal<{ kind: 'delete' | 'clear'; chat: AiChat } | null>(null);
  readonly files = signal<File[]>([]);
  readonly listOpen = signal(true); // mobile: list or conversation
  renameText = '';
  text = '';
  query = '';

  readonly active = computed(() => this.chats().find(c => c.id === this.activeId()) ?? null);
  readonly name = computed(() => this.config()?.assistant_name ?? 'Meta AI');
  readonly lastAssistantId = computed(() => [...this.messages()].reverse().find(m => m.role === 'assistant')?.id ?? null);

  ngOnInit(): void {
    this.api.config().subscribe({ next: c => this.config.set(c), error: () => this.toast.error('AI Assistant', 'Could not load the settings.') });
    this.loadChats();
    this.subs.add(this.search$.pipe(debounceTime(300)).subscribe(q => this.loadChats(q)));
  }

  ngOnDestroy(): void {
    this.run?.unsubscribe();
    this.subs.unsubscribe();
  }

  onSearch(q: string): void { this.query = q; this.search$.next(q); }

  loadChats(search = this.query): void {
    this.chatsLoading.set(true);
    this.api.chats(search).subscribe({
      next: rows => { this.chats.set(rows); this.chatsLoading.set(false); },
      error: () => this.chatsLoading.set(false),
    });
  }

  newChat(): void {
    if (this.generating()) return;
    this.api.createChat(this.config()?.default_model).subscribe({
      next: c => { this.chats.update(l => [c, ...l]); this.open(c.id); setTimeout(() => this.box?.nativeElement.focus()); },
      error: () => this.toast.error('New chat', 'Could not create the chat.'),
    });
  }

  open(id: number): void {
    if (this.generating() || id === this.activeId()) { this.listOpen.set(false); return; }
    this.activeId.set(id);
    this.listOpen.set(false);
    this.menuFor.set(null);
    this.messages.set([]);
    this.live.set('');
    this.threadLoading.set(true);
    this.api.messages(id).subscribe({
      next: rows => { this.messages.set(rows); this.threadLoading.set(false); this.scrollDown(true); },
      error: () => { this.threadLoading.set(false); this.toast.error('AI Assistant', 'Could not load this chat.'); },
    });
  }

  // ------------------------------------------------------------------ sending

  canSend = computed(() => !this.generating() && !!this.config()?.configured);

  useSuggestion(text: string): void {
    this.text = text;
    this.send();
  }

  send(): void {
    const text = this.text.trim();
    const files = this.files();
    if (!this.canSend() || (!text && !files.length)) return;
    if (this.activeId() === null) {
      // first message of a fresh screen: make the chat, then send
      this.api.createChat(this.config()?.default_model).subscribe({
        next: c => { this.chats.update(l => [c, ...l]); this.activeId.set(c.id); this.listOpen.set(false); this.send(); },
        error: () => this.toast.error('New chat', 'Could not create the chat.'),
      });
      return;
    }
    const id = this.activeId()!;
    this.text = '';
    this.files.set([]);
    setTimeout(() => this.grow());
    this.stream(this.api.send(id, text, files, this.active()?.model), id);
  }

  regenerate(): void {
    const id = this.activeId();
    if (id === null || !this.canSend()) return;
    // the old answer disappears right away; the server replaces it with the new one
    this.messages.update(l => (l.length && l[l.length - 1].role === 'assistant' ? l.slice(0, -1) : l));
    this.stream(this.api.regenerate(id), id);
  }

  private stream(source: ReturnType<WaAiApiService['send']>, chatId: number): void {
    this.generating.set(true);
    this.live.set('');
    this.scrollDown(true);
    this.run = source.subscribe({
      next: e => {
        if (e.type === 'user_message') this.messages.update(l => [...l, e.message]);
        else if (e.type === 'delta') { this.live.update(t => t + e.text); this.scrollDown(false); }
        else {
          this.messages.update(l => [...l, e.message]);
          this.patchChat(e.chat);
          if (e.type === 'error') this.toast.error('AI Assistant', e.message.error ?? 'The assistant could not answer.');
        }
      },
      error: err => {
        this.generating.set(false);
        this.live.set('');
        this.toast.error('AI Assistant', err?.message ?? 'The assistant could not be reached.');
        if (this.activeId() === chatId) this.reload(chatId);
      },
      complete: () => { this.generating.set(false); this.live.set(''); this.scrollDown(false); },
    });
  }

  /** Stop generating: closing the stream makes the server keep what was written so far. */
  stop(): void {
    this.run?.unsubscribe();
    const id = this.activeId();
    this.generating.set(false);
    this.live.set('');
    if (id !== null) setTimeout(() => this.reload(id), 700);
  }

  private reload(id: number): void {
    this.api.messages(id).subscribe(rows => { if (this.activeId() === id) this.messages.set(rows); });
    this.loadChats();
  }

  private patchChat(chat: AiChat): void {
    this.chats.update(l => [chat, ...l.filter(c => c.id !== chat.id)]);
  }

  copy(m: AiMessage): void {
    navigator.clipboard?.writeText(m.content ?? '').then(() => this.toast.success('Copied'), () => this.toast.error('Not copied'));
  }

  // ------------------------------------------------------------------ chats: rename / clear / delete

  startRename(c: AiChat): void { this.renameText = c.title; this.renaming.set(c.id); this.menuFor.set(null); }

  saveRename(c: AiChat): void {
    const title = this.renameText.trim();
    this.renaming.set(null);
    if (!title || title === c.title) return;
    this.api.updateChat(c.id, { title }).subscribe({ next: u => this.patchChatInPlace(u), error: () => this.toast.error('Not renamed') });
  }

  private patchChatInPlace(u: AiChat): void { this.chats.update(l => l.map(c => (c.id === u.id ? { ...c, ...u } : c))); }

  setModel(model: string): void {
    const c = this.active();
    if (!c) return;
    this.api.updateChat(c.id, { model }).subscribe({ next: u => this.patchChatInPlace(u) });
  }

  doConfirm(): void {
    const w = this.confirm();
    if (!w) return;
    this.confirm.set(null);
    if (w.kind === 'delete') {
      this.api.deleteChat(w.chat.id).subscribe({
        next: () => {
          this.chats.update(l => l.filter(c => c.id !== w.chat.id));
          if (this.activeId() === w.chat.id) { this.activeId.set(null); this.messages.set([]); this.listOpen.set(true); }
          this.toast.success('Chat deleted');
        },
        error: () => this.toast.error('Not deleted'),
      });
    } else {
      this.api.clearChat(w.chat.id).subscribe({
        next: u => { this.patchChatInPlace({ ...u, preview: null }); if (this.activeId() === w.chat.id) this.messages.set([]); this.toast.success('Chat cleared'); },
        error: () => this.toast.error('Not cleared'),
      });
    }
  }

  // ------------------------------------------------------------------ files

  pickFiles(input: HTMLInputElement): void {
    const max = this.config()?.limits.max_files ?? 4;
    const list = [...this.files(), ...Array.from(input.files ?? [])];
    if (list.length > max) this.toast.warning('Too many files', `You can attach up to ${max} files.`);
    this.files.set(list.slice(0, max));
    input.value = '';
  }

  removeFile(i: number): void { this.files.update(l => l.filter((_, x) => x !== i)); }

  previewUrl(f: File): string | null { return f.type.startsWith('image/') ? URL.createObjectURL(f) : null; }

  // ------------------------------------------------------------------ view helpers

  onKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
  }

  grow(): void {
    const el = this.box?.nativeElement;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 160) + 'px';
  }

  /** Follows new text only while the reader is at the bottom, so reading older messages is never interrupted. */
  private scrollDown(force: boolean): void {
    setTimeout(() => {
      const el = this.thread?.nativeElement;
      if (!el) return;
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      if (force || near) el.scrollTop = el.scrollHeight;
    });
  }

  initial(): string { return this.name().charAt(0).toUpperCase(); }

  when(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    const today = new Date();
    return d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }

  /** Small, safe Markdown: **bold**, *italic*, `code`, ``` blocks, - lists, numbered lists, line breaks. */
  md(text: string | null): string {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    const out: string[] = [];
    let list: 'ul' | 'ol' | null = null;
    let code = false;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    for (const line of (text ?? '').split('\n')) {
      if (line.trim().startsWith('```')) { close(); out.push(code ? '</pre>' : '<pre>'); code = !code; continue; }
      if (code) { out.push(esc(line) + '\n'); continue; }
      const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
      const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (ul || ol) {
        const kind = ul ? 'ul' : 'ol';
        if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
        out.push(`<li>${inline((ul ?? ol)![1])}</li>`);
      } else {
        close();
        out.push(line.trim() ? `<p>${inline(line)}</p>` : '');
      }
    }
    close();
    if (code) out.push('</pre>');
    return this.sanitizer.sanitize(SecurityContext.HTML, out.join('')) ?? '';
  }
}
