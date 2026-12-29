import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import Swal from 'sweetalert2';
import { saveBlob } from '../../shared/utils/export.util';
import { MailAccount, MailFolder, MailLabel, MailLabels, MailMessage, MailPage, MailService, MailSummary, mailError } from './mail.service';
import { Draft, draftFrom, emptyDraft, mailDocument, splitAddresses, who } from './mail.util';

const MAX_FILES = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Top-bar email: connect your own mailbox, then inbox / sent / trash with compose. */
@Component({
  selector: 'app-mail',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mail.html',
  styleUrls: ['../../shared/styles/erp-page.scss', './mail.scss'],
})
export class Mail implements OnInit {
  private readonly api = inject(MailService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');

  /** Gmail's sidebar order. `more`: shown after "More"; `gmail`: only for a Google sign-in mailbox. */
  private readonly folders: { key: MailFolder; label: string; icon: string; more?: boolean; gmail?: boolean }[] = [
    { key: 'inbox', label: 'Inbox', icon: 'bi-inbox' },
    { key: 'starred', label: 'Starred', icon: 'bi-star' },
    { key: 'snoozed', label: 'Snoozed', icon: 'bi-clock', gmail: true },
    { key: 'sent', label: 'Sent', icon: 'bi-send' },
    { key: 'drafts', label: 'Drafts', icon: 'bi-file-earmark' },
    { key: 'purchases', label: 'Purchases', icon: 'bi-bag', gmail: true },
    { key: 'important', label: 'Important', icon: 'bi-tag', more: true, gmail: true },
    { key: 'scheduled', label: 'Scheduled', icon: 'bi-calendar-check', more: true, gmail: true },
    { key: 'all', label: 'All Mail', icon: 'bi-envelope', more: true },
    { key: 'spam', label: 'Spam', icon: 'bi-exclamation-octagon', more: true },
    { key: 'trash', label: 'Trash', icon: 'bi-trash3', more: true },
  ];
  readonly more = signal(false);
  readonly labels = signal<MailLabel[]>([]);
  readonly counts = signal<MailLabels['counts']>({ drafts: 0, spam: 0 });
  /** "Manage labels": each label shows rename and delete. */
  readonly managing = signal(false);
  readonly who = who;
  readonly unread = this.api.unread;

  readonly account = signal<MailAccount | null>(null);
  readonly folder = signal<MailFolder>('inbox');
  readonly messages = signal<MailSummary[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly perPage = signal(25);
  readonly opened = signal<MailMessage | null>(null);
  readonly images = signal(false);
  readonly draft = signal<Draft | null>(null);
  readonly files = signal<File[]>([]);
  /** Compose window: its own error, so list / read errors stay on the page. */
  readonly composeError = signal('');
  readonly windowState = signal<'normal' | 'minimized' | 'expanded'>('normal');
  readonly showCc = signal(false);
  readonly showBcc = signal(false);
  /** Files are being dragged over the compose window. */
  readonly dragging = signal(false);
  readonly loading = signal(false);
  /** Only the Google button says it is busy while the browser leaves for Google. */
  readonly redirecting = signal(false);
  readonly reading = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  /** "1–25 of 374" for the toolbar. */
  readonly range = computed(() => {
    const total = this.total();
    const first = (this.page() - 1) * this.perPage() + 1;
    return total ? `${first}–${Math.min(total, this.page() * this.perPage())} of ${total}` : '0 of 0';
  });
  readonly lastPage = computed(() => Math.max(1, Math.ceil(this.total() / this.perPage())));

  /** Gmail-style: the time for today, day and month this year, the full date before that. */
  dateFormat(value: string | null): string {
    const date = new Date(value ?? '');
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return 'h:mm a';
    return date.getFullYear() === now.getFullYear() ? 'd MMM' : 'd/M/yy';
  }

  /** The letter and colour of a sender's round badge. */
  initial = (name: string): string => name.trim().replace(/^[^\p{L}\p{N}]+/u, '').charAt(0).toUpperCase() || '?';
  hue = (name: string): number => [...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 7);

  isStarred(uid: number | string): boolean {
    return !!this.messages().find(m => m.uid === uid)?.starred;
  }

  /** The star changes at once and goes back if the mail server refuses. */
  async toggleStar(uid: number | string): Promise<void> {
    const folder = this.folder();
    const starred = !this.isStarred(uid);
    const mark = (value: boolean) => this.messages.update(list => list.map(m => (m.uid === uid ? { ...m, starred: value } : m)));
    mark(starred);
    try {
      await this.api.star(folder, uid, starred);
      this.pages.clear();
    } catch (e) {
      mark(!starred);
      this.error.set(mailError(e));
    }
  }

  visibleFolders() {
    const gmail = !!this.account()?.gmail;
    return this.folders.filter(f => (gmail || !f.gmail) && (!f.more || this.more() || f.key === this.folder()));
  }

  count(folder: MailFolder): number {
    if (folder === 'inbox') return this.unread();
    return folder === 'drafts' || folder === 'spam' ? this.counts()[folder] : 0;
  }

  private async loadLabels(): Promise<void> {
    if (!this.account()?.gmail) return;
    try {
      const { labels, counts } = await this.api.labels();
      this.labels.set(labels);
      this.counts.set(counts);
    } catch (e) {
      this.error.set(mailError(e));
    }
  }

  /** Creates a label, or renames the one given. */
  async editLabel(label?: MailLabel): Promise<void> {
    const { value } = await Swal.fire({
      title: label ? 'Rename label' : 'New label', input: 'text', inputValue: label?.name ?? '', inputAttributes: { maxlength: '100' },
      showCancelButton: true, confirmButtonText: label ? 'Rename' : 'Create',
      inputValidator: v => (v.trim() ? null : 'Enter a label name.'),
    });
    if (!value) return;
    try {
      await (label ? this.api.renameLabel(label.id, value.trim()) : this.api.createLabel(value.trim()));
      await this.loadLabels();
    } catch (e) {
      this.error.set(mailError(e));
    }
  }

  async deleteLabel(label: MailLabel): Promise<void> {
    const ok = await Swal.fire({
      icon: 'warning', title: `Delete label "${label.name}"?`, text: 'Mails with this label are not deleted.',
      showCancelButton: true, confirmButtonText: 'Delete',
    });
    if (!ok.isConfirmed) return;
    try {
      await this.api.deleteLabel(label.id);
      this.pages.clear();
      if (this.folder() === label.id) this.setFolder('inbox');
      await this.loadLabels();
    } catch (e) {
      this.error.set(mailError(e));
    }
  }

  /** Puts a label on the open mail, or takes it off. */
  async setLabel(uid: number | string, label: string, on: boolean): Promise<void> {
    if (!label) return;
    try {
      await this.api.setLabel(this.folder(), uid, label, on);
      this.pages.clear();
      if (!on) {
        this.back();
        await this.load();
      }
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: on ? 'Label added' : 'Label removed', showConfirmButton: false, timer: 2000 });
    } catch (e) {
      this.error.set(mailError(e));
    }
  }

  /** Gmail's API cannot manage subscriptions, so this opens Gmail's own page for this mailbox. */
  manageSubscriptions(): void {
    window.open(`https://mail.google.com/mail/?authuser=${encodeURIComponent(this.account()?.email ?? '')}#sub`, '_blank', 'noopener');
  }

  back(): void {
    ++this.openRequest;
    this.reading.set(false);
    this.opened.set(null);
  }

  search = '';
  appPassword = false;
  form = { provider: 'google', email: '', password: '', display_name: '' };
  /** Only the latest list / open request may update the screen. */
  private listRequest = 0;
  private openRequest = 0;
  /** Pages already loaded: shown at once, then refreshed from the mail server. */
  private readonly pages = new Map<string, MailPage>();

  constructor() {
    // Set on the element (not bound) so the mail's HTML stays as sent: the frame runs no scripts and has no access to the app.
    effect(() => {
      const el = this.frame()?.nativeElement;
      const m = this.opened();
      if (el && m) el.srcdoc = mailDocument(m, this.images());
    });
  }

  async ngOnInit(): Promise<void> {
    this.loading.set(true);
    let failed = '';
    try {
      failed = await this.finishGoogle();
      const account = await this.api.account();
      this.account.set(account);
      if (account.connected) await this.load();
      if (failed) this.error.set(failed);
    } catch (e) {
      this.error.set(mailError(e));
    } finally {
      this.loading.set(false);
    }
  }

  /** Back from Google's sign-in page: hands the code to the server. Returns the message when that did not work. */
  private async finishGoogle(): Promise<string> {
    const query = this.route.snapshot.queryParamMap;
    const code = query.get('google_code');
    const state = query.get('state');
    if (!code && !query.get('google_error')) return '';
    // The code works once: take it out of the address bar so a reload does not send it again.
    await this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    if (!code || !state) return 'Google sign-in was cancelled.';
    try {
      await this.api.googleFinish(code, state);
      return '';
    } catch (e) {
      return mailError(e);
    }
  }

  async signInWithGoogle(): Promise<void> {
    if (this.loading()) return;
    this.error.set('');
    this.loading.set(true);
    this.redirecting.set(true);
    try {
      const { url } = await this.api.googleStart(window.location.origin + window.location.pathname, this.form.email.trim());
      window.location.assign(url);
    } catch (e) {
      this.error.set(mailError(e));
      this.loading.set(false);
      this.redirecting.set(false);
    }
  }

  async connect(): Promise<void> {
    if (this.loading()) return;
    this.error.set('');
    this.loading.set(true);
    try {
      this.account.set(await this.api.connect({ ...this.form, email: this.form.email.trim() }));
      this.pages.clear();
      this.form.password = '';
      await this.load();
      const warning = this.account()?.warning;
      if (warning) void Swal.fire({ icon: 'warning', title: 'Sending unavailable', text: warning });
    } catch (e) {
      this.error.set(mailError(e));
    } finally {
      this.loading.set(false);
    }
  }

  async disconnect(): Promise<void> {
    const ok = await Swal.fire({
      icon: 'warning', title: 'Disconnect this mailbox?', text: 'Your mails stay on the mail server. You can connect again any time.',
      showCancelButton: true, confirmButtonText: 'Disconnect',
    });
    if (!ok.isConfirmed) return;
    try {
      this.account.set(await this.api.disconnect());
      this.pages.clear();
      this.messages.set([]);
      this.opened.set(null);
      this.draft.set(null);
      this.labels.set([]);
      this.counts.set({ drafts: 0, spam: 0 });
      this.folder.set('inbox');
      this.error.set('');
    } catch (e) {
      this.error.set(mailError(e));
    }
  }

  async load(page = 1): Promise<void> {
    const request = ++this.listRequest;
    this.error.set('');
    this.loading.set(true);
    const key = `${this.folder()}|${page}|${this.search.trim()}`;
    const known = this.pages.get(key);
    if (known) this.show(known);
    try {
      const result = await this.api.list(this.folder(), page, this.search.trim());
      if (request !== this.listRequest) return;
      this.pages.set(key, result);
      this.show(result);
      void this.api.refreshUnread();
      void this.loadLabels();
    } catch (e) {
      if (request !== this.listRequest) return;
      this.messages.set([]);
      this.total.set(0);
      this.error.set(mailError(e));
    } finally {
      if (request === this.listRequest) this.loading.set(false);
    }
  }

  private show(result: MailPage): void {
    this.messages.set(result.messages);
    this.total.set(result.total);
    this.page.set(result.page);
    this.perPage.set(result.per_page);
  }

  setFolder(folder: MailFolder): void {
    this.folder.set(folder);
    this.opened.set(null);
    this.messages.set([]);
    this.total.set(0);
    this.search = '';
    ++this.openRequest;
    void this.load();
  }

  async open(row: MailSummary): Promise<void> {
    const request = ++this.openRequest;
    this.error.set('');
    this.reading.set(true);
    try {
      const message = await this.api.read(this.folder(), row.uid);
      if (request !== this.openRequest) return;
      this.images.set(false);
      this.opened.set(message);
      this.messages.update(list => list.map(m => (m.uid === row.uid ? { ...m, seen: true } : m)));
      void this.api.refreshUnread();
    } catch (e) {
      if (request === this.openRequest) this.error.set(mailError(e));
    } finally {
      if (request === this.openRequest) this.reading.set(false);
    }
  }

  async compose(mode?: 'reply' | 'replyAll' | 'forward'): Promise<void> {
    if (this.sending()) return;
    if (this.draft()) {
      // Compose again only brings the window back; a reply or forward replaces what is in it.
      if (!mode) {
        if (this.windowState() === 'minimized') this.windowState.set('normal');
        return;
      }
      if (!(await this.confirmDiscard())) return;
    }
    const m = this.opened();
    const draft = mode && m ? draftFrom(m, mode, this.account()?.email ?? '') : emptyDraft();
    this.files.set([]);
    this.composeError.set('');
    this.showCc.set(!!draft.cc);
    this.showBcc.set(false);
    this.windowState.set('normal');
    this.dragging.set(false);
    this.draft.set(draft);
  }

  async closeComposer(): Promise<void> {
    if (!this.sending() && (await this.confirmDiscard())) this.draft.set(null);
  }

  toggleWindow(state: 'minimized' | 'expanded'): void {
    this.windowState.update(current => (current === state ? 'normal' : state));
  }

  /** Asks only when something would be lost. */
  private async confirmDiscard(): Promise<boolean> {
    const d = this.draft();
    if (!d || (!this.files().length && !Object.values(d).some(v => v.trim()))) return true;
    const ok = await Swal.fire({ icon: 'warning', title: 'Discard this message?', showCancelButton: true, confirmButtonText: 'Discard' });
    return ok.isConfirmed;
  }

  addFiles(input: HTMLInputElement): void {
    this.attach(Array.from(input.files ?? []));
    input.value = '';
  }

  /** Only file drags are taken over, so dragging text inside the message still works. */
  onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault(); // without this the browser opens the file instead of dropping it here
    this.dragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    // Moving between the window's own fields also fires dragleave.
    if (!(event.currentTarget as Node).contains(event.relatedTarget as Node | null)) this.dragging.set(false);
  }

  onDrop(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dragging.set(false);
    if (!this.sending()) this.attach(Array.from(event.dataTransfer.files));
  }

  private attach(added: File[]): void {
    const all = [...this.files(), ...added];
    if (all.length > MAX_FILES || all.some(f => f.size > MAX_FILE_BYTES)) {
      this.composeError.set(`Attach up to ${MAX_FILES} files of 5 MB each.`);
      return;
    }
    this.composeError.set('');
    this.files.set(all);
  }

  removeFile(index: number): void {
    this.files.update(list => list.filter((_, i) => i !== index));
  }

  async send(): Promise<void> {
    const d = this.draft();
    if (!d || this.sending()) return;
    if (!splitAddresses(d.to).length) {
      this.composeError.set('Enter at least one "To" address.');
      return;
    }
    const data = new FormData();
    for (const key of ['to', 'cc', 'bcc'] as const) splitAddresses(d[key]).forEach(a => data.append(`${key}[]`, a));
    data.append('subject', d.subject);
    data.append('body', d.body);
    this.files().forEach(f => data.append('attachments[]', f, f.name));

    this.composeError.set('');
    this.sending.set(true);
    try {
      await this.api.send(data);
      this.pages.clear();
      this.draft.set(null);
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Mail sent', showConfirmButton: false, timer: 2500 });
      if (this.folder() === 'sent') void this.load();
    } catch (e) {
      this.composeError.set(mailError(e));
    } finally {
      this.sending.set(false);
    }
  }

  /** From a row's trash button, or (no row) the mail that is open. */
  async remove(row?: MailSummary): Promise<void> {
    const m = row ?? this.opened();
    if (!m) return;
    const folder = this.folder();
    if (folder === 'trash') {
      const ok = await Swal.fire({ icon: 'warning', title: 'Delete this mail for good?', showCancelButton: true, confirmButtonText: 'Delete', confirmButtonColor: '#dc4c4c' });
      if (!ok.isConfirmed) return;
    }
    try {
      await this.api.remove(folder, m.uid);
      this.pages.clear();
      if (this.opened()?.uid === m.uid) this.opened.set(null);
      await this.load(this.page());
    } catch (e) {
      this.error.set(mailError(e));
    }
  }

  async download(index: number, name: string): Promise<void> {
    const m = this.opened();
    if (!m) return;
    try {
      saveBlob(await this.api.attachment(this.folder(), m.uid, index), name);
    } catch {
      this.error.set('The attachment could not be downloaded.');
    }
  }
}
