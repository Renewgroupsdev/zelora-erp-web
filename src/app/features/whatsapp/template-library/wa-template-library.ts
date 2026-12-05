import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WaPreviewModel, WaTemplatePreview } from '../templates/wa-template-preview';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { WaLibrary, WaLibrarySubmission, WaLibraryTemplate, WaTemplateCategory } from '../whatsapp.models';

const PAGE = 12;

interface Filters { search: string; category: string; language: string; topic: string; type: string; status: string; industry: string; header: string; button: string; sort: string; }

const NO_FILTERS: Filters = { search: '', category: '', language: '', topic: '', type: '', status: '', industry: '', header: '', button: '', sort: 'library' };

/**
 * WhatsApp Business -> Template Library: ready-made templates by category. "Use template" opens the normal template
 * builder (account, language, text, preview, submit to Meta). "My submissions" shows what was submitted from here,
 * grouped by Meta account and category, with Meta's status; the same templates are listed in Message Templates.
 */
@Component({
  selector: 'app-wa-template-library',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, WaTemplatePreview],
  templateUrl: './wa-template-library.html',
  styleUrl: './wa-template-library.scss',
})
export class WaTemplateLibrary {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  readonly ctx = inject(WhatsAppContextService);

  readonly data = signal<WaLibrary | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly syncing = signal(false);
  readonly filters = signal<Filters>(NO_FILTERS);
  readonly shown = signal(PAGE);
  readonly selected = signal<WaLibraryTemplate | null>(null);
  readonly previewLanguage = signal('en');

  private readonly query = toSignal(this.route.queryParamMap);
  readonly view = computed(() => (this.query()?.get('view') === 'mine' ? 'mine' : 'browse'));
  readonly canEdit = computed(() => this.auth.hasActionAccess('edit-whatsapp-message-templates'));

  readonly categories: { key: WaTemplateCategory; label: string; icon: string; text: string }[] = [
    { key: 'MARKETING', label: 'Marketing', icon: 'bi-megaphone', text: 'Offers, greetings, announcements' },
    { key: 'UTILITY', label: 'Utility', icon: 'bi-bell', text: 'Appointments, payments, orders' },
    { key: 'AUTHENTICATION', label: 'Authentication', icon: 'bi-shield-lock', text: 'One-time passcodes' },
  ];

  /** Filter options taken from what the library actually holds. */
  readonly options = computed(() => {
    const all = this.data()?.templates ?? [];
    const uniq = (pairs: [string, string][]) => [...new Map(pairs).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
    return {
      languages: uniq(all.flatMap(t => t.versions.map(v => [v.language, v.language_label] as [string, string]))),
      industries: uniq(all.map(t => [t.industry, t.industry_label] as [string, string])),
    };
  });

  /** Left sidebar, like Meta's library: topic -> use cases with their counts (within the chosen category). */
  readonly topicMenu = computed(() => {
    const category = this.filters().category;
    const all = (this.data()?.templates ?? []).filter(t => !category || t.category === category);
    return (this.data()?.topics ?? []).map(topic => {
      const rows = all.filter(t => t.topic === topic.key);
      const useCases = new Map<string, number>();
      for (const t of rows) useCases.set(t.type, (useCases.get(t.type) ?? 0) + 1);
      return { ...topic, count: rows.length, useCases: [...useCases].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label)) };
    }).filter(topic => topic.count);
  });

  readonly openTopics = signal<Record<string, boolean>>({});

  pickTopic(topic: string): void {
    const same = this.filters().topic === topic && !this.filters().type;
    this.openTopics.update(o => ({ ...o, [topic]: !same }));
    this.filters.update(f => ({ ...f, topic: same ? '' : topic, type: '' }));
    this.shown.set(PAGE);
  }

  pickUseCase(topic: string, type: string): void {
    this.filters.update(f => ({ ...f, topic, type: f.type === type && f.topic === topic ? '' : type }));
    this.shown.set(PAGE);
  }

  private readonly bySlug = computed(() => {
    const map = new Map<string, WaLibrarySubmission[]>();
    for (const s of this.data()?.submissions ?? []) map.set(s.library_slug, [...(map.get(s.library_slug) ?? []), s]);
    return map;
  });

  readonly filtered = computed(() => {
    const f = this.filters();
    const q = f.search.trim().toLowerCase();
    const list = (this.data()?.templates ?? []).filter(t => {
      const subs = this.submissionsOf(t.slug);
      return (!q || `${t.name} ${t.description} ${t.versions[0].form?.body.text ?? ''}`.toLowerCase().includes(q))
        && (!f.category || t.category === f.category)
        && (!f.language || t.versions.some(v => v.language === f.language))
        && (!f.topic || t.topic === f.topic)
        && (!f.type || t.type === f.type)
        && (!f.industry || t.industry === f.industry)
        && (!f.header || t.header_type === f.header)
        && (!f.button || (f.button === 'ANY' ? t.button_types.length > 0 : f.button === 'NONE' ? !t.button_types.length : t.button_types.includes(f.button)))
        && (!f.status || (f.status === 'NONE' ? !subs.length : subs.some(s => s.status === f.status)));
    });
    if (f.sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (f.sort === 'recent') {
      const last = (t: WaLibraryTemplate) => this.submissionsOf(t.slug)[0]?.submitted_at ?? '';
      return [...list].sort((a, b) => last(b).localeCompare(last(a)));
    }
    return list;
  });

  readonly visible = computed(() => this.filtered().slice(0, this.shown()));

  /** My submissions: one group per Meta account, inside it one per category. */
  readonly accountGroups = computed(() => {
    const accounts = new Map<number, { id: number; name: string; rows: WaLibrarySubmission[] }>();
    for (const s of this.data()?.submissions ?? []) {
      const g = accounts.get(s.account_id) ?? { id: s.account_id, name: s.account_name ?? 'Account', rows: [] };
      g.rows.push(s);
      accounts.set(s.account_id, g);
    }
    return [...accounts.values()].map(a => ({
      ...a,
      categories: this.categories.map(c => ({ ...c, rows: a.rows.filter(r => r.category === c.key) })).filter(c => c.rows.length),
    }));
  });

  readonly preview = computed<WaPreviewModel | null>(() => {
    const t = this.selected();
    return t ? this.previewOf(t, this.previewLanguage()) : null;
  });

  constructor() {
    effect(() => this.load(this.ctx.accountId()));
  }

  load(accountId = this.ctx.accountId()): void {
    this.loading.set(true);
    this.api.library(accountId).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); this.loadError.set(null); },
      error: err => { this.loading.set(false); this.loadError.set(err?.error?.message || 'Could not load the template library.'); },
    });
  }

  set(key: keyof Filters, value: string): void {
    // the topics listed depend on the category
    this.filters.update(f => ({ ...f, [key]: value, ...(key === 'category' ? { topic: '', type: '' } : {}) }));
    this.shown.set(PAGE);
  }

  clear(): void {
    this.filters.set(NO_FILTERS);
    this.shown.set(PAGE);
  }

  more(): void {
    this.shown.update(n => n + PAGE);
  }

  setView(view: 'browse' | 'mine'): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { view: view === 'mine' ? 'mine' : null } });
  }

  countIn(category: string): number {
    return (this.data()?.templates ?? []).filter(t => t.category === category).length;
  }

  submissionsOf(slug: string): WaLibrarySubmission[] {
    return this.bySlug().get(slug) ?? [];
  }

  open(t: WaLibraryTemplate): void {
    const wanted = this.filters().language;
    this.previewLanguage.set(t.versions.some(v => v.language === wanted) ? wanted : t.versions[0].language);
    this.selected.set(t);
  }

  use(t: WaLibraryTemplate, language?: string): void {
    this.router.navigate(['/app/whatsapp/templates/new'], { queryParams: { library: t.slug, language: language ?? (this.filters().language || 'en') } });
  }

  async copy(): Promise<void> {
    const t = this.selected();
    if (!t) return;
    const form = (t.versions.find(v => v.language === this.previewLanguage()) ?? t.versions[0]).form;
    const text = form ? [form.header.text, form.body.text, form.footer.text].filter(Boolean).join('\n\n') : '{{1}} is your verification code.';
    try {
      await navigator.clipboard.writeText(text);
      this.toast.success('Template text copied');
    } catch {
      this.toast.error('Could not copy', 'The browser did not allow access to the clipboard.');
    }
  }

  sync(): void {
    this.syncing.set(true);
    this.api.syncAllTemplates(this.ctx.accountId()).subscribe({
      next: r => { this.syncing.set(false); this.toast.success('Status checked with Meta', r.message); this.load(); },
      error: err => { this.syncing.set(false); this.toast.error('Could not sync', err?.error?.message || 'Try again.'); },
    });
  }

  tone(status: string): string {
    return status === 'APPROVED' ? 'green' : ['REJECTED', 'DISABLED', 'DELETED'].includes(status) ? 'red' : status === 'PAUSED' ? 'orange' : 'blue';
  }

  /** Sample values fill the variables, so the preview reads like a real message. */
  previewOf(t: WaLibraryTemplate, language = this.filters().language): WaPreviewModel {
    if (t.auth) {
      return {
        body: '',
        auth: {
          otpType: 'COPY_CODE', securityRecommendation: !!t.auth.add_security_recommendation,
          expiryMinutes: t.auth.code_expiration_minutes ?? null, buttonText: t.auth.button_text ?? 'Copy code', autofillText: 'Autofill',
        },
      };
    }
    const form = (t.versions.find(v => v.language === language) ?? t.versions[0]).form!;
    return {
      header: form.header.format === 'NONE' ? null : { format: form.header.format, text: form.header.text },
      body: form.body.text.replace(/\{\{(\d+)\}\}/g, (m, n) => form.body.examples[Number(n) - 1] ?? m),
      footer: form.footer.text,
      buttons: form.buttons.map(b => ({ type: b.type, text: b.type === 'COPY_CODE' ? 'Copy offer code' : b.text })),
    };
  }

  buttonLabel(type: string): string {
    return ({ QUICK_REPLY: 'Quick reply', URL: 'Website', PHONE_NUMBER: 'Call', COPY_CODE: 'Copy code', OTP: 'Code' } as Record<string, string>)[type] ?? type;
  }
}
