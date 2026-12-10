import { DatePipe, JsonPipe, KeyValuePipe } from '@angular/common';
import { Component, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import {
  COMPONENT_CATALOG, FlowAction, FlowComponent, FlowDoc, FlowScreen, INPUT_TYPES, WF_STATUS, WfAnalytics, WfDetail, WfError, WfOptions,
  WfPage, WfSentMessage, WfSubmission, WfVersion, formatJson, isFlowDoc, lineOfPath, listActions, parseJsonWithLines,
} from './flows.models';
import { WaFlowPreview } from './wa-flow-preview';
import { WaJsonEditor } from './wa-json-editor';
import { WhatsAppFlowsService, flowError } from './whatsapp-flows.service';

type Tab = 'builder' | 'submissions' | 'analytics' | 'messages' | 'versions';
type BottomTab = 'errors' | 'actions' | 'endpoint';
type Mode = 'json' | 'visual';

/**
 * The WhatsApp Flow builder, laid out like Meta's: screens + components on the left, the Flow JSON (code editor) or the
 * visual screen builder in the middle with Errors / Actions / Endpoint below, and the phone preview on the right.
 *
 * One source of truth: the JSON text. The visual builder edits a copy of the parsed JSON and writes it back as
 * formatted text, so both views always show the same Flow. Run checks the JSON on the server (our rules); Save sends
 * it to Meta, whose own validation errors are shown with their line numbers.
 */
@Component({
  selector: 'app-wa-flow-builder',
  standalone: true,
  imports: [FormsModule, DatePipe, JsonPipe, KeyValuePipe, RouterLink, WaJsonEditor, WaFlowPreview],
  templateUrl: './wa-flow-builder.html',
  styleUrl: './wa-flow-builder.scss',
})
export class WaFlowBuilder {
  private readonly api = inject(WhatsAppFlowsService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly editor = viewChild(WaJsonEditor);

  readonly STATUS = WF_STATUS;
  readonly CATALOG = COMPONENT_CATALOG;
  readonly GROUPS = ['Text', 'Input', 'Selection', 'Media', 'Action'] as const;
  readonly ACTIONS: FlowAction['name'][] = ['navigate', 'complete', 'data_exchange', 'open_url'];

  readonly canManage = computed(() => this.auth.hasActionAccess('manage-whatsapp-flows'));
  readonly canPublish = computed(() => this.auth.hasActionAccess('publish-whatsapp-flows'));
  readonly canSend = computed(() => this.auth.hasActionAccess('send-whatsapp-messages'));

  readonly id = Number(this.route.snapshot.paramMap.get('id'));
  readonly flow = signal<WfDetail | null>(null);
  readonly options = signal<WfOptions | null>(null);
  readonly loading = signal(true);
  readonly busy = signal<string | null>(null);
  readonly tab = signal<Tab>('builder');
  readonly bottom = signal<BottomTab>('errors');
  readonly bottomOpen = signal(true);
  readonly mode = signal<Mode>('json');
  readonly previewOpen = signal(true);
  readonly previewWidth = signal(340);
  readonly menuOpen = signal(false);

  // ---- the Flow JSON
  readonly text = signal('');
  readonly savedText = signal('');
  readonly name = signal('');
  readonly categories = signal<string[]>([]);
  readonly dirty = computed(() => this.text() !== this.savedText() || this.name() !== (this.flow()?.flow_name ?? '')
    || this.categories().join() !== (this.flow()?.categories ?? []).join());
  readonly editable = computed(() => !!this.flow()?.editable && this.canManage());
  readonly parsed = computed(() => parseJsonWithLines(this.text()));
  readonly doc = computed<FlowDoc | null>(() => (isFlowDoc(this.parsed().value) ? (this.parsed().value as FlowDoc) : null));
  /** The preview keeps the last good Flow while the JSON is being typed. */
  readonly previewDoc = signal<FlowDoc | null>(null);
  readonly serverErrors = signal<WfError[]>([]);
  readonly checked = signal(false);

  readonly errors = computed<(WfError & { lineNo: number | null })[]>(() => {
    const p = this.parsed();
    if (p.error) return [{ message: `Syntax error: ${p.error.message} (line ${p.error.line}, column ${p.error.column})`, path: '', source: 'local', lineNo: p.error.line }];
    return this.serverErrors().map(e => ({ ...e, lineNo: e.line ?? (e.path ? lineOfPath(p.lines, e.path) : null) }));
  });
  readonly editorErrors = computed(() => this.errors().filter(e => e.lineNo).map(e => ({ line: e.lineNo!, message: e.message })));
  readonly actions = computed(() => listActions(this.doc()));

  // ---- visual builder selection
  readonly screenId = signal<string | null>(null);
  readonly selected = signal<number | null>(null);
  readonly screen = computed<FlowScreen | null>(() => this.doc()?.screens.find(s => s.id === this.screenId()) ?? null);
  readonly component = computed<FlowComponent | null>(() => {
    const i = this.selected();
    return i === null ? null : this.screen()?.layout?.children?.[i] ?? null;
  });
  readonly screenIds = computed(() => this.doc()?.screens.map(s => s.id) ?? []);
  readonly screenInputs = computed(() => (this.screen()?.layout?.children ?? []).filter(c => INPUT_TYPES.has(c.type) && c.name));

  // ---- other tabs
  readonly analytics = signal<WfAnalytics | null>(null);
  readonly submissions = signal<WfPage<WfSubmission> | null>(null);
  readonly subPage = signal(1);
  readonly openSubmission = signal<WfSubmission | null>(null);
  readonly sent = signal<WfSentMessage[]>([]);
  readonly versions = signal<WfVersion[]>([]);
  readonly viewVersion = signal<WfVersion | null>(null);
  readonly keyStatus = signal<Record<number, string | null>>({});

  // ---- send dialog
  readonly sending = signal(false);
  readonly sendOpen = signal(false);
  readonly sendForm = { phone_number_id: null as number | null, to: '', header: '', body: 'Get early access to our Mega Sales Day deals.', footer: '', cta: 'Join now', screen: '' };
  readonly sendResult = signal<{ ok: boolean; text: string } | null>(null);

  private validateTimer: ReturnType<typeof setTimeout> | null = null;
  private resizing = false;

  constructor() {
    this.api.options().subscribe({ next: o => this.options.set(o) });
    this.load();

    // keep a valid preview, pick a screen, and re-check the JSON on the server a moment after typing stops
    effect(() => {
      const doc = this.doc();
      untracked(() => {
        if (doc) {
          this.previewDoc.set(doc);
          if (!this.screenId() || !doc.screens.some(s => s.id === this.screenId())) {
            this.screenId.set(doc.screens[0]?.id ?? null);
            this.selected.set(null);
          }
        }
      });
    });
    effect(() => {
      const text = this.text();
      untracked(() => {
        if (this.validateTimer) clearTimeout(this.validateTimer);
        if (!this.parsed().error && text) this.validateTimer = setTimeout(() => this.runChecks(false), 700);
      });
    });
    effect(() => {
      const t = this.tab();
      untracked(() => this.loadTab(t));
    });
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(e: BeforeUnloadEvent): void {
    if (this.dirty()) e.preventDefault();
  }

  @HostListener('window:keydown', ['$event'])
  shortcuts(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.save(); }
  }

  // ------------------------------------------------------------------ load / save

  load(): void {
    this.loading.set(true);
    this.api.get(this.id).subscribe({
      next: f => this.apply(f, true),
      error: err => { this.loading.set(false); this.toast.error('Flow not found', flowError(err)); this.router.navigate(['/app/whatsapp/flows']); },
    });
  }

  private apply(f: WfDetail, resetText: boolean): void {
    this.flow.set(f);
    this.name.set(f.flow_name);
    this.categories.set(f.categories);
    const pretty = this.pretty(f.flow_json);
    if (resetText) this.text.set(pretty);
    this.savedText.set(resetText ? pretty : this.text());
    this.serverErrors.set(f.validation_errors ?? []);
    this.sendForm.phone_number_id ??= f.phone_numbers[0]?.id ?? null;
    this.loading.set(false);
  }

  private pretty(json: string): string {
    try { return formatJson(JSON.parse(json)); } catch { return json; }
  }

  save(): void {
    if (!this.editable() || this.busy()) return;
    if (this.parsed().error) { this.toast.error('Not saved', 'Fix the JSON syntax error first.'); this.bottom.set('errors'); return; }
    this.busy.set('save');
    this.api.save(this.id, { flow_name: this.name().trim(), categories: this.categories(), flow_json: this.text() }).subscribe({
      next: r => {
        this.busy.set(null);
        this.apply(r.data, false);
        this.savedText.set(this.text());
        const metaErrors = (r.data.validation_errors ?? []).filter(e => e.source === 'meta').length;
        if (r.data.last_error) this.toast.error('Saved here only', r.data.last_error);
        else if (metaErrors) { this.toast.error('Saved, but Meta found errors', `${metaErrors} error(s): see Flow JSON Errors.`); this.bottom.set('errors'); this.bottomOpen.set(true); }
        else this.toast.success('Draft saved', r.data.meta_flow_id ? 'Uploaded to Meta.' : undefined);
      },
      error: err => { this.busy.set(null); this.toast.error('Not saved', flowError(err)); },
    });
  }

  /** Run: validates on the server (our rules) and restarts the preview. */
  runChecks(announce = true): void {
    if (this.parsed().error) {
      if (announce) { this.bottom.set('errors'); this.bottomOpen.set(true); }
      return;
    }
    this.api.validate(this.text()).subscribe({
      next: r => {
        const meta = (this.flow()?.validation_errors ?? []).filter(e => e.source === 'meta' && this.text() === this.savedText());
        this.serverErrors.set([...meta, ...r.errors.map(e => ({ ...e, source: 'local' as const }))]);
        this.checked.set(true);
        if (announce) {
          this.bottom.set('errors'); this.bottomOpen.set(true);
          r.valid ? this.toast.success('Flow JSON is valid', 'Try it in the preview, then Save to send it to Meta.') : this.toast.error('The Flow has errors', `${r.errors.length} error(s) listed below.`);
          this.previewKey.update(n => n + 1);
        }
      },
      error: err => announce && this.toast.error('Could not check the JSON', flowError(err)),
    });
  }

  /** Bumped by Run so the preview restarts from the first screen. */
  readonly previewKey = signal(0);

  async publish(): Promise<void> {
    const f = this.flow();
    if (!f || this.busy()) return;
    if (this.dirty()) { this.toast.error('Save first', 'Publish uses the saved Flow. Save your changes, then publish.'); return; }
    if (!(await this.toast.confirm(`Publish "${f.flow_name}"?`, 'Once published, Meta does not allow any change. You can still duplicate it into a new draft.', 'Publish'))) return;
    this.run('publish', this.api.publish(this.id), 'Flow published');
  }

  async deprecate(): Promise<void> {
    if (!(await this.toast.confirm('Deprecate this Flow?', 'It can no longer be sent to customers.', 'Deprecate'))) return;
    this.run('deprecate', this.api.deprecate(this.id), 'Flow deprecated');
  }

  refresh(): void { this.menuOpen.set(false); this.run('refresh', this.api.refresh(this.id), 'Status refreshed'); }
  upload(): void { this.menuOpen.set(false); this.run('upload', this.api.upload(this.id), 'Sent to Meta'); }

  duplicate(): void {
    this.menuOpen.set(false);
    this.busy.set('duplicate');
    this.api.duplicate(this.id).subscribe({
      next: r => { this.busy.set(null); this.toast.success('Copied as a new draft'); this.router.navigate(['/app/whatsapp/flows', r.data.id]).then(() => location.reload()); },
      error: err => { this.busy.set(null); this.toast.error('Not copied', flowError(err)); },
    });
  }

  openMetaPreview(): void {
    this.menuOpen.set(false);
    this.api.preview(this.id).subscribe({
      next: p => (p.preview_url ? window.open(p.preview_url, '_blank', 'noopener') : this.toast.error('No preview', 'Meta returned no preview link.')),
      error: err => this.toast.error('No Meta preview', flowError(err)),
    });
  }

  private run(key: string, call: ReturnType<WhatsAppFlowsService['refresh']>, done: string): void {
    this.busy.set(key);
    call.subscribe({
      next: r => { this.busy.set(null); this.apply(r.data, !this.dirty()); this.toast.success(done, r.message ?? undefined); },
      error: err => { this.busy.set(null); this.toast.error('Not done', flowError(err)); },
    });
  }

  // ------------------------------------------------------------------ JSON tools

  setText(v: string): void { if (this.editable()) this.text.set(v); }

  format(): void {
    const p = this.parsed();
    if (p.error) { this.toast.error('Cannot format', p.error.message); return; }
    this.text.set(formatJson(p.value));
  }

  async copy(): Promise<void> {
    try { await navigator.clipboard.writeText(this.text()); this.toast.success('Flow JSON copied'); } catch { this.toast.error('Copy failed', 'The browser did not allow the clipboard.'); }
  }

  export(): void {
    this.menuOpen.set(false);
    const blob = new Blob([this.text()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(this.name() || 'flow').replace(/[^\w-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  import(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 500_000) { this.toast.error('File too large', 'A Flow JSON is at most 500 KB.'); return; }
    file.text().then(t => {
      const p = parseJsonWithLines(t);
      if (p.error || !isFlowDoc(p.value)) { this.toast.error('Not a Flow JSON', p.error?.message ?? 'The file has no "screens".'); return; }
      this.text.set(formatJson(p.value));
      this.toast.success('Imported', 'Save to keep it.');
    });
  }

  async reset(): Promise<void> {
    this.menuOpen.set(false);
    if (!this.dirty() || await this.toast.confirm('Discard your changes?', 'The editor goes back to the last saved Flow.', 'Discard')) {
      this.text.set(this.savedText());
      this.name.set(this.flow()?.flow_name ?? '');
    }
  }

  goToError(e: { lineNo: number | null }): void {
    if (!e.lineNo) return;
    this.mode.set('json');
    setTimeout(() => this.editor()?.goToLine(e.lineNo!));
  }

  // ------------------------------------------------------------------ visual builder (edits the JSON)

  private mutate(fn: (doc: FlowDoc) => void): void {
    const current = this.doc();
    if (!current || !this.editable()) return;
    const copy: FlowDoc = JSON.parse(JSON.stringify(current));
    fn(copy);
    this.text.set(formatJson(copy));
  }

  private currentScreen(doc: FlowDoc): FlowScreen | undefined {
    return doc.screens.find(s => s.id === this.screenId());
  }

  selectScreen(id: string): void { this.screenId.set(id); this.selected.set(null); }

  addScreen(): void {
    const ids = new Set(this.screenIds());
    let n = ids.size + 1;
    while (ids.has(`SCREEN_${this.letters(n)}`)) n++;
    const id = `SCREEN_${this.letters(n)}`;
    this.mutate(doc => doc.screens.push({ id, title: 'New screen', data: {}, layout: { type: 'SingleColumnLayout', children: [] } }));
    this.selectScreen(id);
  }

  /** Screen ids may only use letters and underscores: 1 -> A, 27 -> AA. */
  private letters(n: number): string {
    let s = '';
    for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }

  async removeScreen(id: string): Promise<void> {
    if (this.screenIds().length <= 1) return;
    if (!(await this.toast.confirm(`Delete screen ${id}?`, 'Buttons that navigate to it will need a new target.', 'Delete'))) return;
    this.mutate(doc => { doc.screens = doc.screens.filter(s => s.id !== id); });
    this.screenId.set(this.screenIds()[0] ?? null);
  }

  moveScreen(id: string, by: number): void {
    this.mutate(doc => {
      const i = doc.screens.findIndex(s => s.id === id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= doc.screens.length) return;
      [doc.screens[i], doc.screens[j]] = [doc.screens[j], doc.screens[i]];
    });
  }

  /** Renames a screen and every navigate / routing reference to it. */
  renameScreen(newId: string): void {
    const old = this.screenId();
    const id = newId.toUpperCase().replace(/[^A-Z_]/g, '_');
    if (!old || !id || id === old || this.screenIds().includes(id)) return;
    this.mutate(doc => {
      const rewrite = (items: FlowComponent[] = []) => items.forEach(c => {
        for (const key of ['on-click-action', 'on-select-action', 'on-unselect-action']) {
          const a = c[key] as FlowAction | undefined;
          if (a?.next?.name === old) a.next.name = id;
        }
        rewrite(c.children); rewrite(c['then'] as FlowComponent[]); rewrite(c['else'] as FlowComponent[]);
      });
      doc.screens.forEach(s => { if (s.id === old) s.id = id; rewrite(s.layout?.children); });
      if (doc.routing_model) {
        doc.routing_model = Object.fromEntries(Object.entries(doc.routing_model).map(([k, v]) => [k === old ? id : k, v.map(x => (x === old ? id : x))]));
      }
    });
    this.screenId.set(id);
  }

  setScreen(key: 'title' | 'terminal' | 'success', value: string | boolean): void {
    this.mutate(doc => {
      const s = this.currentScreen(doc);
      if (!s) return;
      if (value === false && key !== 'title') delete s[key]; else (s as Record<string, unknown>)[key] = value;
    });
  }

  addComponent(type: string): void {
    const entry = COMPONENT_CATALOG.find(c => c.type === type);
    if (!entry || !this.screen()) return;
    const count = this.doc()!.screens.reduce((n, s) => n + (s.layout?.children?.length ?? 0), 0) + 1;
    let at = 0;
    this.mutate(doc => {
      const items = this.currentScreen(doc)!.layout.children;
      const footer = items.findIndex(c => c.type === 'Footer');
      if (type === 'Footer' && footer >= 0) return;          // one Footer per screen
      at = footer >= 0 && type !== 'Footer' ? footer : items.length; // keep the Footer last
      items.splice(at, 0, entry.make(count));
    });
    this.selected.set(at);
    this.mode.set('visual');
  }

  removeComponent(i: number): void {
    this.mutate(doc => this.currentScreen(doc)!.layout.children.splice(i, 1));
    this.selected.set(null);
  }

  moveComponent(i: number, by: number): void {
    const j = i + by;
    this.mutate(doc => {
      const items = this.currentScreen(doc)!.layout.children;
      if (j < 0 || j >= items.length) return;
      [items[i], items[j]] = [items[j], items[i]];
    });
    if (j >= 0 && j < (this.screen()?.layout.children.length ?? 0)) this.selected.set(j);
  }

  /** Sets one property of the selected component; '' / null removes optional ones. */
  setProp(key: string, value: unknown): void {
    const i = this.selected();
    if (i === null) return;
    this.mutate(doc => {
      const c = this.currentScreen(doc)!.layout.children[i] as Record<string, unknown>;
      if (value === '' || value === null || value === undefined || (value === false && key !== 'required')) delete c[key];
      else c[key] = value;
    });
  }

  setNumberProp(key: string, value: string): void { this.setProp(key, value === '' ? null : Number(value)); }

  /** Field names end up in ${form.<name>}: letters, digits and underscores only. */
  setFieldName(value: string): void {
    const name = value.trim().replace(/\W/g, '_');
    if (name) this.setProp('name', name);
  }

  setOption(o: number, key: 'id' | 'title' | 'description', value: string): void {
    const i = this.selected();
    this.mutate(doc => {
      const list = (this.currentScreen(doc)!.layout.children[i!]['data-source'] ?? []) as { id: string; title: string; description?: string }[];
      if (!Array.isArray(list) || !list[o]) return;
      if (value === '' && key === 'description') delete list[o].description; else list[o][key] = value;
    });
  }

  addOption(): void {
    const i = this.selected();
    this.mutate(doc => {
      const c = this.currentScreen(doc)!.layout.children[i!];
      const list = Array.isArray(c['data-source']) ? c['data-source'] : [];
      list.push({ id: String(list.length + 1), title: `Option ${list.length + 1}` });
      c['data-source'] = list;
    });
  }

  removeOption(o: number): void {
    const i = this.selected();
    this.mutate(doc => {
      const list = this.currentScreen(doc)!.layout.children[i!]['data-source'];
      if (Array.isArray(list)) list.splice(o, 1);
    });
  }

  setActionName(name: FlowAction['name']): void {
    const action: FlowAction = name === 'navigate' ? { name, next: { type: 'screen', name: this.screenIds().find(s => s !== this.screenId()) ?? '' }, payload: {} }
      : name === 'open_url' ? { name, url: 'https://' } : { name, payload: this.formPayload() };
    this.setProp('on-click-action', action);
  }

  setActionTarget(target: string): void {
    const a = this.component()?.['on-click-action'];
    if (a) this.setProp('on-click-action', { ...a, next: { type: 'screen', name: target } });
  }

  setActionUrl(url: string): void {
    const a = this.component()?.['on-click-action'];
    if (a) this.setProp('on-click-action', { ...a, url });
  }

  /** The payload of complete / data_exchange: every field of the screen as ${form.<name>}. */
  fillPayload(): void {
    const a = this.component()?.['on-click-action'];
    if (a) this.setProp('on-click-action', { ...a, payload: this.formPayload() });
  }

  private formPayload(): Record<string, string> {
    return Object.fromEntries(this.screenInputs().map(c => [c.name!, `\${form.${c.name}}`]));
  }

  imageFile(e: Event): void {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 300_000) { this.toast.error('Image too large', 'Keep images under 300 KB (the whole Flow JSON is limited).'); return; }
    const reader = new FileReader();
    reader.onload = () => this.setProp('src', String(reader.result).replace(/^data:[^,]+,/, ''));
    reader.readAsDataURL(file);
  }

  /** Endpoint Flows need data_api_version and a routing_model; this adds both from the navigate actions. */
  addEndpointFields(): void {
    this.mutate(doc => {
      doc.data_api_version = this.options()?.data_api_version ?? '3.0';
      const model: Record<string, string[]> = {};
      doc.screens.forEach(s => { model[s.id] = []; });
      listActions(doc).filter(a => a.action === 'navigate').forEach(a => {
        const to = a.target.replace('→ ', '');
        if (model[a.screen] && !model[a.screen].includes(to) && model[to]) model[a.screen].push(to);
      });
      doc.routing_model = model;
    });
  }

  useEndpoint(uri: string | null): void {
    this.run('endpoint', this.api.endpoint(this.id, uri), 'Endpoint saved');
  }

  checkKey(phoneId: number): void {
    this.api.encryption(phoneId).subscribe({
      next: r => this.keyStatus.update(m => ({ ...m, [phoneId]: r.status ?? 'not uploaded' })),
      error: err => this.toast.error('Could not read the key status', flowError(err)),
    });
  }

  uploadKey(phoneId: number): void {
    this.api.uploadKey(phoneId).subscribe({
      next: r => { this.keyStatus.update(m => ({ ...m, [phoneId]: r.data.status ?? 'uploaded' })); this.toast.success('Public key uploaded'); },
      error: err => this.toast.error('Key not uploaded', flowError(err)),
    });
  }

  // ------------------------------------------------------------------ panels

  startResize(e: PointerEvent): void {
    this.resizing = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  @HostListener('pointermove', ['$event'])
  onResize(e: PointerEvent): void {
    if (!this.resizing) return;
    this.previewWidth.set(Math.min(520, Math.max(300, window.innerWidth - e.clientX - 24)));
  }

  @HostListener('pointerup')
  endResize(): void { this.resizing = false; }

  // ------------------------------------------------------------------ other tabs

  private loadTab(t: Tab): void {
    if (t === 'analytics') this.api.analytics(this.id).subscribe({ next: a => this.analytics.set(a), error: err => this.toast.error('Could not load analytics', flowError(err)) });
    if (t === 'submissions') this.loadSubmissions();
    if (t === 'messages') this.api.messages(this.id).subscribe({ next: m => this.sent.set(m), error: err => this.toast.error('Could not load messages', flowError(err)) });
    if (t === 'versions') this.api.versions(this.id).subscribe({ next: v => this.versions.set(v), error: err => this.toast.error('Could not load versions', flowError(err)) });
  }

  loadSubmissions(): void {
    this.api.submissions(this.id, this.subPage()).subscribe({ next: s => this.submissions.set(s), error: err => this.toast.error('Could not load submissions', flowError(err)) });
  }

  async restore(v: WfVersion): Promise<void> {
    if (!(await this.toast.confirm(`Restore version ${v.version_number}?`, 'It becomes the draft (saved as a new version) and is sent to Meta.', 'Restore'))) return;
    this.busy.set('restore');
    this.api.restore(this.id, v.id).subscribe({
      next: r => { this.busy.set(null); this.apply(r.data, true); this.tab.set('builder'); this.toast.success('Version restored'); },
      error: err => { this.busy.set(null); this.toast.error('Not restored', flowError(err)); },
    });
  }

  // ------------------------------------------------------------------ send

  openSend(): void {
    this.menuOpen.set(false);
    this.sendResult.set(null);
    this.sendForm.screen = this.doc()?.screens[0]?.id ?? '';
    this.sendOpen.set(true);
  }

  send(): void {
    const f = this.sendForm;
    if (!f.phone_number_id || !f.to.trim() || !f.body.trim() || !f.cta.trim()) return;
    this.sending.set(true);
    this.sendResult.set(null);
    this.api.send(this.id, {
      phone_number_id: f.phone_number_id, to: f.to.trim(), body: f.body.trim(), cta: f.cta.trim(),
      header: f.header.trim() || null, footer: f.footer.trim() || null, screen: f.screen || null, client_uid: crypto.randomUUID(),
    }).subscribe({
      next: r => { this.sending.set(false); this.sendResult.set({ ok: true, text: `Sent (status: ${r.data.status}). Delivery and read receipts show under Sent messages.` }); },
      error: err => { this.sending.set(false); this.sendResult.set({ ok: false, text: flowError(err) }); },
    });
  }

  // ------------------------------------------------------------------ view helpers

  toggleCategory(c: string): void {
    if (!this.editable()) return;
    this.categories.update(list => (list.includes(c) ? (list.length > 1 ? list.filter(x => x !== c) : list) : [...list, c]));
  }

  componentTitle(c: FlowComponent): string {
    const text = c.label ?? (Array.isArray(c.text) ? c.text[0] : c.text) ?? c.name ?? '';
    return String(text).slice(0, 48);
  }

  icon(type: string): string { return COMPONENT_CATALOG.find(c => c.type === type)?.icon ?? 'bi-puzzle'; }

  isInput(c: FlowComponent): boolean { return INPUT_TYPES.has(c.type); }

  hasOptions(c: FlowComponent): boolean { return ['CheckboxGroup', 'RadioButtonsGroup', 'Dropdown', 'ChipsSelector'].includes(c.type); }

  optionsOf(c: FlowComponent): { id: string; title: string; description?: string }[] { return Array.isArray(c['data-source']) ? c['data-source'] : []; }

  catalog(group: string) { return COMPONENT_CATALOG.filter(c => c.group === group); }

  categoryLabel(c: string): string { return c.replace(/_/g, ' ').toLowerCase().replace(/^\w/, x => x.toUpperCase()); }

  pct(n: number | null | undefined, of: number | null | undefined): string {
    return n === null || n === undefined || !of ? '—' : `${Math.round((n * 100) / of)}%`;
  }
}
