import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnDestroy, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../common-services/api-route-constants';
import { channelOf, parseEnquiryChat } from '../../utils/enquiry-chat.util';

type Channel = 'whatsapp' | 'facebook' | 'instagram' | 'website' | 'other';

/** One row of the thread: a chat bubble, or a centred note ("Started a conversation on WhatsApp"). */
export interface ConversationItem {
  key: string;
  at: Date | null;
  /** in = customer, out = business, note = system line without words of its own */
  side: 'in' | 'out' | 'note';
  kind: 'text' | 'image' | 'sticker' | 'video' | 'audio' | 'document' | 'location' | 'contacts' | 'template' | 'button' | 'unsupported';
  text: string;
  channel: Channel;
  source: string;
  /** WhatsApp message id, for the media download (null for enquiry-form rows). */
  messageId: number | null;
  file?: { name: string; size: number | null; mime: string | null };
  location?: { lat: number; lng: number; label: string };
  title?: string;
  buttons?: string[];
  status?: string;
  sender?: string;
}

interface Day { key: string; label: string; items: ConversationItem[]; }

const MEDIA = ['image', 'sticker', 'video', 'audio', 'document'];

/**
 * The lead's conversation, drawn like WhatsApp: the customer on the left, the business on the right, date chips,
 * ticks, photos / videos / voice notes / files inline. A role that may read WhatsApp chats gets the real thread
 * (GET customer-leads/{id}/enquiries -> conversation); everyone else sees the enquiry history only. Messages with no
 * words become a centred note instead of an empty bubble. Read only.
 */
@Component({
  selector: 'app-lead-conversation',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lead-conversation.html',
  styleUrls: ['./lead-conversation.scss'],
})
export class LeadConversation implements OnDestroy {
  private readonly api = inject(ApiDataService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);

  readonly leadId = input<string | number | null>(null);
  readonly name = input('');
  readonly phone = input('');
  readonly code = input('');
  readonly source = input('');
  /** Stored enquiry text: the fallback when the API is unreachable. */
  readonly reason = input<string | null | undefined>('');

  protected readonly loading = signal(true);
  protected readonly items = signal<ConversationItem[]>([]);
  protected readonly live = signal(false);
  protected readonly hasMore = signal(false);
  protected readonly media = signal<Record<number, SafeUrl>>({});
  protected readonly viewer = signal<ConversationItem | null>(null);

  protected readonly days = computed<Day[]>(() => {
    const out: Day[] = [];
    for (const it of this.items()) {
      const key = it.at ? it.at.toDateString() : 'first';
      let day = out[out.length - 1];
      if (!day || day.key !== key) {
        day = { key, label: this.dayLabel(it.at), items: [] };
        out.push(day);
      }
      day.items.push(it);
    }
    return out;
  });
  protected readonly initials = computed(() => this.name().split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join('') || '?');

  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  private readonly objectUrls: string[] = [];

  constructor() {
    effect(() => {
      const id = this.leadId();
      const reason = this.reason();
      if (!id) {
        this.items.set(this.fromReason(reason));
        this.loading.set(false);
        return;
      }
      this.load(id, reason);
    });
    // Opens at the latest message.
    effect(() => {
      this.days();
      const el = this.body()?.nativeElement;
      if (el) setTimeout(() => (el.scrollTop = el.scrollHeight));
    });
  }

  ngOnDestroy(): void {
    this.objectUrls.forEach(u => URL.revokeObjectURL(u));
  }

  // ------------------------------------------------------------------ data

  private load(id: string | number, reason: string | null | undefined): void {
    this.loading.set(true);
    (this.api.GET(`${ApiRoutesConstants.LEAD_ACTIVITIES}/${id}/enquiries`) as any).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res: any) => {
        const data = res?.data ?? {};
        const messages: any[] = data.conversation?.messages ?? [];
        const history: any[] = data.history ?? [];
        let items: ConversationItem[];
        if (messages.length) {
          // The chat itself, plus enquiries that came another way (website / Meta form) in time order.
          items = [...messages.map(m => this.fromMessage(m)), ...history.filter(h => !['whatsapp', 'meta_ad'].includes(h.provider)).map(h => this.fromEvent(h))];
          this.live.set(true);
        } else if (history.length) {
          items = history.map(h => this.fromEvent(h));
        } else {
          items = this.fromReason(reason);
        }
        items.sort((a, b) => (a.at?.getTime() ?? -Infinity) - (b.at?.getTime() ?? -Infinity));
        this.items.set(items);
        this.hasMore.set(!!data.conversation?.has_more);
        this.loading.set(false);
        this.loadMedia(items);
      },
      error: () => {
        this.items.set(this.fromReason(reason));
        this.loading.set(false);
      },
    });
  }

  private fromMessage(m: any): ConversationItem {
    const type: string = m.type ?? 'text';
    const kind = (['text', 'image', 'sticker', 'video', 'audio', 'document', 'location', 'contacts', 'template', 'button'].includes(type)
      ? type : type === 'interactive' ? 'button' : 'unsupported') as ConversationItem['kind'];
    const text = (m.body ?? m.button_text ?? '').trim();
    const item: ConversationItem = {
      key: 'm' + m.id,
      at: m.timestamp ? new Date(m.timestamp) : null,
      side: m.direction === 'outbound' ? 'out' : 'in',
      kind,
      text: kind === 'button' && m.button_text && !m.body ? m.button_text : text,
      channel: 'whatsapp',
      source: 'WhatsApp',
      messageId: m.id,
      status: m.direction === 'outbound' ? m.status : undefined,
      sender: m.sent_by?.name ?? (m.source && m.source !== 'inbox' && m.direction === 'outbound' ? this.sourceName(m.source) : undefined),
    };
    if (m.media) item.file = { name: m.media.filename || this.fileName(type, m.media.mime), size: m.media.size ?? null, mime: m.media.mime ?? null };
    if (kind === 'location' && m.content?.latitude != null) {
      item.location = { lat: +m.content.latitude, lng: +m.content.longitude, label: m.content.name || m.content.address || text || 'Shared location' };
    }
    if (kind === 'template') {
      item.title = m.content?.header?.text || (m.template?.name ? `Template · ${m.template.name}` : 'Template message');
      item.buttons = (m.content?.buttons ?? []).map((b: any) => b?.text).filter(Boolean);
    }
    if (kind === 'text' && !text) return { ...item, side: 'note', text: item.side === 'in' ? 'Started a conversation on WhatsApp' : 'Sent a message' };
    return item;
  }

  private fromEvent(e: any): ConversationItem {
    const source: string = e.source || this.providerName(e.provider, e.platform);
    const channel = e.platform === 'instagram' ? 'instagram' : e.platform === 'facebook' ? 'facebook' : channelOf(source);
    const text = this.clean(e.message);
    const via = e.form_name ? ` (form “${e.form_name}”)` : e.headline ? ` (ad “${e.headline}”)` : '';
    return {
      key: 'e' + e.id,
      at: e.created_at ? new Date(e.created_at) : null,
      side: text ? 'in' : 'note',
      kind: 'text',
      text: text || this.startedText(channel, source) + via,
      channel,
      source,
      messageId: null,
      title: text && via ? via.trim().replace(/^\(|\)$/g, '') : undefined,
    };
  }

  private fromReason(reason: string | null | undefined): ConversationItem[] {
    return parseEnquiryChat(reason, this.source()).map((m, i) => {
      const words = this.clean(m.text.replace(/\((?:from )?[^)]*\bad\b[^)]*\)/i, '').replace(/^messaged on whatsapp$|^enquired again$/i, ''));
      return {
        key: 'r' + i, at: m.at, side: words ? 'in' : 'note', kind: 'text',
        text: words ? m.text : this.startedText(m.channel, m.source),
        channel: m.channel, source: m.source, messageId: null,
      } as ConversationItem;
    });
  }

  private loadMedia(items: ConversationItem[]): void {
    for (const it of items) {
      if (!it.messageId || !['image', 'sticker', 'video', 'audio'].includes(it.kind)) continue;
      this.blob(it.messageId).subscribe({
        next: (blob: Blob) => {
          const url = URL.createObjectURL(blob);
          this.objectUrls.push(url);
          this.media.update(x => ({ ...x, [it.messageId!]: this.sanitizer.bypassSecurityTrustUrl(url) }));
        },
        error: () => { /* the bubble keeps its placeholder */ },
      });
    }
  }

  private blob(id: number): any {
    return (this.api.GET_BLOB(`${ApiRoutesConstants.WA_MESSAGES}/${id}/media`) as any).pipe(takeUntilDestroyed(this.destroyRef));
  }

  // ------------------------------------------------------------------ actions

  protected open(it: ConversationItem): void {
    if (this.media()[it.messageId ?? -1]) this.viewer.set(it);
  }

  protected download(it: ConversationItem): void {
    if (!it.messageId) return;
    this.blob(it.messageId).subscribe((blob: Blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = it.file?.name || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  // ------------------------------------------------------------------ view helpers

  protected isMedia(it: ConversationItem): boolean { return MEDIA.includes(it.kind); }

  protected fileIcon(it: ConversationItem): string {
    const m = (it.file?.mime ?? '') + ' ' + (it.file?.name ?? '');
    if (/pdf/i.test(m)) return 'bi-file-earmark-pdf-fill';
    if (/sheet|excel|csv|xls/i.test(m)) return 'bi-file-earmark-spreadsheet-fill';
    if (/word|doc/i.test(m)) return 'bi-file-earmark-word-fill';
    if (/zip|rar|7z/i.test(m)) return 'bi-file-earmark-zip-fill';
    if (/image/i.test(m)) return 'bi-file-earmark-image-fill';
    return 'bi-file-earmark-text-fill';
  }

  protected size(bytes: number | null | undefined): string {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  protected ticks(status: string | undefined): { icon: string; cls: string; label: string } | null {
    switch (status) {
      case 'read': return { icon: 'bi-check2-all', cls: 'read', label: 'Read' };
      case 'delivered': return { icon: 'bi-check2-all', cls: '', label: 'Delivered' };
      case 'sent': return { icon: 'bi-check2', cls: '', label: 'Sent' };
      case 'failed': return { icon: 'bi-exclamation-circle-fill', cls: 'failed', label: 'Not delivered' };
      case 'queued': case 'pending': return { icon: 'bi-clock', cls: '', label: 'Sending' };
      default: return null;
    }
  }

  protected channelIcon(c: Channel): string {
    return { whatsapp: 'bi-whatsapp', facebook: 'bi-facebook', instagram: 'bi-instagram', website: 'bi-globe2', other: 'bi-chat-dots' }[c];
  }

  private dayLabel(at: Date | null): string {
    if (!at) return 'First enquiry';
    const today = new Date();
    const y = new Date(today); y.setDate(today.getDate() - 1);
    if (at.toDateString() === today.toDateString()) return 'Today';
    if (at.toDateString() === y.toDateString()) return 'Yesterday';
    return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  private startedText(channel: Channel, source: string): string {
    if (channel === 'whatsapp') return 'Started a conversation on WhatsApp';
    if (channel === 'website') return 'Submitted the website enquiry form';
    if (channel === 'facebook' || channel === 'instagram') return `Sent an enquiry from ${source || 'Meta'}`;
    return source ? `Enquired via ${source}` : 'Enquired';
  }

  private clean(text: string | null | undefined): string {
    const t = String(text ?? '').trim();
    return t.replace(/^(?:whatsapp|facebook|instagram|website|meta)\s*:\s*/i, '').trim();
  }

  private providerName(provider: string, platform: string | null): string {
    if (platform === 'instagram') return 'Instagram';
    if (platform === 'facebook') return 'Facebook';
    return ({ whatsapp: 'WhatsApp', website: 'Website', meta: 'Meta', meta_ad: 'Meta ad' } as Record<string, string>)[provider] ?? provider;
  }

  private sourceName(source: string): string {
    return ({ campaign: 'Campaign', automation: 'Automation', chatbot: 'Chat bot', api: 'System' } as Record<string, string>)[source] ?? 'System';
  }

  private fileName(type: string, mime: string | null): string {
    return ({ image: 'Photo', video: 'Video', audio: 'Voice message', sticker: 'Sticker' } as Record<string, string>)[type] ?? (mime?.split('/')[1]?.toUpperCase() ?? 'File');
  }
}
