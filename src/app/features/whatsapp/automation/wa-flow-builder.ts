import { DatePipe, KeyValuePipe, TitleCasePipe } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, Subscription, debounceTime } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { BranchOptionsService } from '../../../shared/common-services/branch-options.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { templatePreview } from '../templates/wa-templates';
import { WaPreviewModel, WaTemplatePreview } from '../templates/wa-template-preview';
import { WhatsAppApiService } from '../whatsapp-api.service';
import {
  ACTION_PORTS, AutoCatalog, AutoCatalogTemplate, AutoConditionRule, AutoEdge, AutoFlowDetail, AutoGraph, AutoNode, AutoNodeType,
  AutoValidation, AutoVersion, CONDITION_FIELDS, CONDITION_OPS, NODE_META,
} from './automation.models';

/** Canvas geometry. Node sections have fixed heights so connection anchors can be computed without measuring the DOM. */
const NODE_W = 264;
const HEADER_H = 44;
const INFO_H = 42;
const PORT_H = 34;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.6;

type Selection = { kind: 'node'; key: string } | { kind: 'edge'; index: number } | null;
type Drag =
  | { mode: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { mode: 'node'; key: string; dx: number; dy: number; moved: boolean }
  | { mode: 'connect'; from: string; port: string };

interface PortView { port: string; label: string; y: number; edgeIndex: number; target: string | null; enabled: boolean; }

/**
 * Visual automation builder: palette (left), canvas (middle), properties with a live WhatsApp preview (right).
 *
 * Templates and actions are nodes; each quick-reply button / action outcome is a port on the node's right side, dragged
 * onto another node to connect it. The draft is saved automatically (any state, finished or not); Validate shows what
 * blocks publishing on the steps themselves, and Publish freezes the draft as a new version.
 */
@Component({
  selector: 'app-wa-flow-builder',
  standalone: true,
  imports: [FormsModule, DatePipe, KeyValuePipe, TitleCasePipe, RouterLink, WaTemplatePreview],
  templateUrl: './wa-flow-builder.html',
  styleUrl: './wa-flow-builder.scss',
})
export class WaFlowBuilder implements OnInit, OnDestroy {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly branches = inject(BranchOptionsService);

  @ViewChild('viewport', { static: false }) viewport?: ElementRef<HTMLDivElement>;

  readonly META = NODE_META;
  readonly CONDITION_FIELDS = CONDITION_FIELDS;
  readonly CONDITION_OPS = CONDITION_OPS;
  readonly NODE_W = NODE_W;
  readonly HEADER_H = HEADER_H;
  readonly INFO_H = INFO_H;
  readonly PORT_H = PORT_H;
  readonly ACTIONS: AutoNodeType[] = ['payment', 'appointment', 'delay', 'condition', 'end'];
  readonly PLACEHOLDERS = ['{name}', '{phone}', '{context.treatment}', '{context.appointment_date}', '{context.appointment_time}', '{context.branch}'];
  readonly Math = Math;

  readonly flow = signal<AutoFlowDetail | null>(null);
  readonly catalog = signal<AutoCatalog | null>(null);
  readonly nodes = signal<AutoNode[]>([]);
  readonly edges = signal<AutoEdge[]>([]);
  readonly selection = signal<Selection>(null);
  readonly view = signal({ x: 40, y: 40, zoom: 1 });
  readonly loading = signal(true);
  readonly saveState = signal<'saved' | 'saving' | 'dirty' | 'error'>('saved');
  readonly validation = signal<AutoValidation | null>(null);
  readonly publishing = signal(false);
  readonly paletteQuery = signal('');
  readonly connecting = signal<{ from: string; port: string; x: number; y: number } | null>(null);
  readonly versions = signal<AutoVersion[] | null>(null);
  readonly testOpen = signal(false);
  readonly settingsOpen = signal(false);
  readonly sendOpen = signal(false);
  readonly sending = signal(false);
  readonly sendResults = signal<{ customer: string; started: boolean; journey_id: number | null; error: string | null }[] | null>(null);
  sendList = '';
  sendOptIn = false;
  sendContext: { key: string; value: string }[] = [{ key: 'treatment', value: '' }];
  testPhone = '';
  testContext: { key: string; value: string }[] = [{ key: 'treatment', value: '' }];
  settingsDraft: Partial<AutoFlowDetail> & { keywords?: string } = {};

  readonly canEdit = computed(() => this.auth.hasActionAccess('manage-whatsapp-automation'));
  readonly templates = computed(() => new Map((this.catalog()?.templates ?? []).map(t => [t.id, t])));
  readonly paletteTemplates = computed(() => {
    const q = this.paletteQuery().trim().toLowerCase();
    return (this.catalog()?.templates ?? []).filter(t => !q || t.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.approved) - Number(a.approved) || a.name.localeCompare(b.name));
  });
  readonly hasStart = computed(() => this.nodes().some(n => n.type === 'start'));
  readonly nodeByKey = computed(() => new Map(this.nodes().map(n => [n.key, n])));
  readonly selectedNode = computed(() => {
    const s = this.selection();
    return s?.kind === 'node' ? this.nodeByKey().get(s.key) ?? null : null;
  });
  readonly selectedEdge = computed(() => {
    const s = this.selection();
    return s?.kind === 'edge' ? this.edges()[s.index] ?? null : null;
  });

  /** Ports of every node, with where they lead and their y position (relative to the node). */
  readonly ports = computed(() => {
    const out = new Map<string, PortView[]>();
    const edges = this.edges();
    for (const n of this.nodes()) {
      const list = n.type === 'template' ? (this.templates().get(n.template_id ?? 0)?.ports ?? []) : (ACTION_PORTS[n.type] ?? []);
      out.set(n.key, list.map((p, i) => {
        const edgeIndex = edges.findIndex(e => e.from === n.key && e.port === p.port);
        return { ...p, y: HEADER_H + INFO_H + i * PORT_H + PORT_H / 2, edgeIndex, target: edgeIndex >= 0 ? edges[edgeIndex].to : null, enabled: edgeIndex >= 0 ? edges[edgeIndex].enabled !== false : true };
      }));
    }
    return out;
  });

  /** SVG paths of the connections, from the port on the right of a node to the input on the left of the next. */
  readonly paths = computed(() => {
    const byKey = this.nodeByKey();
    const ports = this.ports();
    return this.edges().map((e, index) => {
      const a = byKey.get(e.from);
      const b = byKey.get(e.to);
      const p = ports.get(e.from)?.find(x => x.port === e.port);
      if (!a || !b || !p) return null;
      const x1 = a.x + NODE_W, y1 = a.y + p.y, x2 = b.x, y2 = b.y + HEADER_H / 2;
      return { index, d: this.curve(x1, y1, x2, y2), enabled: e.enabled !== false, label: p.label, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
    }).filter((p): p is NonNullable<typeof p> => p !== null);
  });

  readonly connectPath = computed(() => {
    const c = this.connecting();
    if (!c) return null;
    const a = this.nodeByKey().get(c.from);
    const p = this.ports().get(c.from)?.find(x => x.port === c.port);
    return a && p ? this.curve(a.x + NODE_W, a.y + p.y, c.x, c.y) : null;
  });

  /** Validation errors by node key / edge index, and the ones that belong to no step. */
  readonly errorsByNode = computed(() => {
    const out = new Map<string, string[]>();
    for (const [k, v] of Object.entries(this.validation()?.errors ?? {})) {
      const m = /^nodes\.([^.]+)/.exec(k);
      if (m) out.set(m[1], [...(out.get(m[1]) ?? []), v]);
    }
    return out;
  });
  readonly errorsByEdge = computed(() => {
    const out = new Map<number, string>();
    for (const [k, v] of Object.entries(this.validation()?.errors ?? {})) {
      const m = /^edges\.(\d+)/.exec(k);
      if (m) out.set(Number(m[1]), v);
    }
    return out;
  });
  readonly generalErrors = computed(() => Object.entries(this.validation()?.errors ?? {}).filter(([k]) => !/^(nodes|edges)\./.test(k)).map(([, v]) => v));
  readonly errorCount = computed(() => Object.keys(this.validation()?.errors ?? {}).length);

  readonly preview = computed<WaPreviewModel | null>(() => {
    const n = this.selectedNode();
    const id = n?.type === 'template' ? n.template_id : n?.type === 'end' ? n.config?.template_id : null;
    const t = id ? this.templates().get(id) : null;
    if (!t) return null;
    const model = templatePreview(t as any, this.flow()?.account?.name);
    const body = n?.config?.values?.body ?? [];
    model.body = (model.body ?? '').replace(/\{\{(\d+)\}\}/g, (all, i) => (body[Number(i) - 1]?.trim() ? body[Number(i) - 1] : all));
    return model;
  });

  private flowId = 0;
  private drag: Drag | null = null;
  private readonly save$ = new Subject<void>();
  private readonly subs = new Subscription();
  private history: string[] = [];
  private future: string[] = [];

  ngOnInit(): void {
    this.flowId = Number(this.route.snapshot.paramMap.get('id'));
    this.branches.load().subscribe({ error: () => undefined });
    this.subs.add(this.save$.pipe(debounceTime(900)).subscribe(() => this.saveDraft()));
    this.load();
  }

  ngOnDestroy(): void {
    if (this.saveState() === 'dirty') this.saveDraft();
    this.subs.unsubscribe();
  }

  // ------------------------------------------------------------------ loading / saving

  private load(): void {
    this.loading.set(true);
    this.api.automation(this.flowId).subscribe({
      next: f => {
        this.flow.set(f);
        this.nodes.set(structuredClone(f.draft?.nodes ?? []));
        this.edges.set(structuredClone(f.draft?.edges ?? []));
        this.resetSettings();
        this.api.automationCatalog(f.account_id).subscribe({
          next: c => { this.catalog.set(c); this.loading.set(false); setTimeout(() => this.fit()); },
          error: err => { this.loading.set(false); this.toast.error('Could not load the templates', err?.error?.message); },
        });
      },
      error: err => {
        this.loading.set(false);
        this.toast.error('Could not open the automation', err?.error?.message);
        this.router.navigate(['/whatsapp/automation']);
      },
    });
  }

  private graph(): AutoGraph {
    return { nodes: this.nodes(), edges: this.edges() };
  }

  /** Every change: remember the previous state for undo, mark dirty, save in a moment. */
  private changed(): void {
    this.saveState.set('dirty');
    this.validation.set(null);
    this.save$.next();
  }

  private snapshot(): void {
    this.history.push(JSON.stringify(this.graph()));
    if (this.history.length > 60) this.history.shift();
    this.future = [];
  }

  undo(): void {
    const prev = this.history.pop();
    if (!prev || !this.canEdit()) return;
    this.future.push(JSON.stringify(this.graph()));
    this.restore(prev);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next || !this.canEdit()) return;
    this.history.push(JSON.stringify(this.graph()));
    this.restore(next);
  }

  get canUndo(): boolean { return this.history.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  private restore(json: string): void {
    const g = JSON.parse(json) as AutoGraph;
    this.nodes.set(g.nodes);
    this.edges.set(g.edges);
    this.selection.set(null);
    this.changed();
  }

  saveDraft(): void {
    if (!this.canEdit() || this.saveState() === 'saved') return;
    this.saveState.set('saving');
    this.api.updateAutomation(this.flowId, { graph: this.graph() }).subscribe({
      next: r => { this.flow.set({ ...r.data, draft: this.graph() }); if (this.saveState() === 'saving') this.saveState.set('saved'); },
      error: err => { this.saveState.set('error'); this.toast.error('Draft not saved', this.firstError(err)); },
    });
  }

  validate(): void {
    this.saveDraftNow(() => this.api.validateAutomation(this.flowId).subscribe({
      next: v => {
        this.validation.set(v);
        if (v.publishable) this.toast.success('Ready to publish', v.warnings.length ? `${v.warnings.length} note(s) to check.` : undefined);
      },
      error: err => this.toast.error('Could not check the flow', this.firstError(err)),
    }));
  }

  publish(activate: boolean): void {
    this.publishing.set(true);
    this.saveDraftNow(() => this.api.publishAutomation(this.flowId, activate).subscribe({
      next: r => {
        this.publishing.set(false);
        this.flow.set({ ...r.data, draft: this.graph() });
        this.validation.set({ errors: {}, warnings: r.data.warnings ?? [], publishable: true });
        this.versions.set(null);
        this.toast.success(r.message);
      },
      error: err => {
        this.publishing.set(false);
        const errors = err?.error?.errors;
        if (errors) {
          this.validation.set({ errors: Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, (v as string[])[0]])), warnings: [], publishable: false });
          this.toast.error('Not published', `${Object.keys(errors).length} problem(s) are marked on the flow.`);
        } else {
          this.toast.error('Not published', err?.error?.message);
        }
      },
    }));
  }

  setStatus(status: 'active' | 'paused'): void {
    this.api.setAutomationStatus(this.flowId, status).subscribe({
      next: r => { this.flow.set({ ...r.data, draft: this.graph() }); this.toast.success(r.message); },
      error: err => this.toast.error('Not changed', this.firstError(err)),
    });
  }

  /** Saves a pending draft first, then runs $then (validate / publish must see the latest draft). */
  private saveDraftNow(then: () => void): void {
    if (this.saveState() === 'saved' || !this.canEdit()) {
      then();
      return;
    }
    this.saveState.set('saving');
    this.api.updateAutomation(this.flowId, { graph: this.graph() }).subscribe({
      next: () => { this.saveState.set('saved'); then(); },
      error: err => { this.saveState.set('error'); this.publishing.set(false); this.toast.error('Draft not saved', this.firstError(err)); },
    });
  }

  // ------------------------------------------------------------------ settings / versions / test

  private resetSettings(): void {
    const f = this.flow();
    if (!f) return;
    this.settingsDraft = {
      name: f.name, description: f.description, phone_number_id: f.phone_number_id, trigger_type: f.trigger_type,
      start_on_template_click: f.start_on_template_click, restart_policy: f.restart_policy, keywords: (f.trigger_config?.keywords ?? []).join(', '),
    };
  }

  openSettings(): void {
    this.resetSettings();
    this.settingsOpen.set(true);
  }

  saveSettings(): void {
    const s = this.settingsDraft;
    this.api.updateAutomation(this.flowId, {
      name: s.name, description: s.description || null, phone_number_id: s.phone_number_id ?? null, trigger_type: s.trigger_type,
      start_on_template_click: s.start_on_template_click, restart_policy: s.restart_policy,
      trigger_config: { keywords: (s.keywords ?? '').split(',').map(k => k.trim()).filter(Boolean) },
    }).subscribe({
      next: r => { this.flow.set({ ...r.data, draft: this.graph() }); this.settingsOpen.set(false); this.toast.success('Settings saved'); },
      error: err => this.toast.error('Settings not saved', this.firstError(err)),
    });
  }

  toggleVersions(): void {
    if (this.versions()) {
      this.versions.set(null);
      return;
    }
    this.api.automationVersions(this.flowId).subscribe({ next: v => this.versions.set(v), error: err => this.toast.error('Could not load versions', err?.error?.message) });
  }

  /** "Send to customers": one line per customer - "+91 98400 11111, Priya" (the name is optional). */
  sendToCustomers(): void {
    const recipients = this.sendList.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const [phone, ...name] = l.split(',');
      return { phone: phone.trim(), name: name.join(',').trim() || undefined };
    });
    if (!recipients.length) return;
    const context = Object.fromEntries(this.sendContext.filter(c => c.key.trim() && c.value.trim()).map(c => [c.key.trim(), c.value.trim()]));
    this.sending.set(true);
    this.api.startAutomation(this.flowId, { recipients, context, confirm_opt_in: this.sendOptIn }).subscribe({
      next: r => { this.sending.set(false); this.sendResults.set(r.data); this.toast.success(r.message); },
      error: err => { this.sending.set(false); this.toast.error('Not sent', this.firstError(err)); },
    });
  }

  openSend(): void {
    this.sendResults.set(null);
    this.sendOpen.set(true);
  }

  sendTest(): void {
    const context = Object.fromEntries(this.testContext.filter(c => c.key.trim() && c.value.trim()).map(c => [c.key.trim(), c.value.trim()]));
    this.api.testAutomation(this.flowId, this.testPhone, context).subscribe({
      next: r => { this.testOpen.set(false); this.toast.success('Test sent', r.message); },
      error: err => this.toast.error('Test not sent', this.firstError(err)),
    });
  }

  // ------------------------------------------------------------------ editing the graph

  addNode(type: AutoNodeType, templateId: number | null = null, at?: { x: number; y: number }): void {
    if (!this.canEdit() || (type === 'start' && this.hasStart())) return;
    const t = templateId ? this.templates().get(templateId) : null;
    if (t && !t.approved) {
      this.toast.warning('Template not approved', `"${t.name}" is ${t.status}. Only approved templates can be sent.`);
    }
    const pos = at ?? this.centre();
    const node: AutoNode = {
      key: `${type.slice(0, 3)}_${Math.random().toString(36).slice(2, 8)}`,
      type,
      template_id: type === 'template' ? templateId : null,
      label: t?.name ?? NODE_META[type].label,
      config: this.defaults(type),
      x: Math.round(pos.x - NODE_W / 2),
      y: Math.round(pos.y - 40),
    };
    this.snapshot();
    this.nodes.update(list => [...list, node]);
    this.selection.set({ kind: 'node', key: node.key });
    this.changed();
  }

  private defaults(type: AutoNodeType): AutoNode['config'] {
    switch (type) {
      case 'template': return { values: { body: [], header: {}, buttons: {} } };
      case 'payment': return { amount: null, description: '', expire_minutes: 1440 };
      case 'appointment': return { branch_type: null, branch_id: null, days_ahead: 7 };
      case 'delay': return { minutes: 60 };
      case 'condition': return { match: 'all', rules: [{ field: 'payment_status', op: 'eq', value: 'paid' }] };
      case 'end': return { template_id: null, values: { body: [], header: {}, buttons: {} } };
      default: return {};
    }
  }

  duplicateSelected(): void {
    const n = this.selectedNode();
    if (!n || n.type === 'start' || !this.canEdit()) return;
    this.snapshot();
    const copy: AutoNode = { ...structuredClone(n), key: `${n.type.slice(0, 3)}_${Math.random().toString(36).slice(2, 8)}`, x: n.x + 40, y: n.y + 40, label: `${n.label ?? ''} (copy)`.trim() };
    this.nodes.update(list => [...list, copy]);
    this.selection.set({ kind: 'node', key: copy.key });
    this.changed();
  }

  deleteSelected(): void {
    const s = this.selection();
    if (!s || !this.canEdit()) return;
    this.snapshot();
    if (s.kind === 'edge') {
      this.edges.update(list => list.filter((_, i) => i !== s.index));
    } else {
      const n = this.nodeByKey().get(s.key);
      if (!n || n.type === 'start') return;
      this.nodes.update(list => list.filter(x => x.key !== s.key));
      this.edges.update(list => list.filter(e => e.from !== s.key && e.to !== s.key));
    }
    this.selection.set(null);
    this.changed();
  }

  /** Connects a port to a node (one destination per port: an existing connection is replaced). null disconnects. */
  connect(from: string, port: string, to: string | null): void {
    if (!this.canEdit()) return;
    if (to && this.nodeByKey().get(to)?.type === 'start') {
      this.toast.warning('Not connected', 'Nothing can lead back to Start. Connect to the first template instead.');
      return;
    }
    this.snapshot();
    this.edges.update(list => {
      const rest = list.filter(e => !(e.from === from && e.port === port));
      return to ? [...rest, { from, port, to, enabled: true }] : rest;
    });
    this.changed();
  }

  toggleEdge(index: number): void {
    if (!this.canEdit()) return;
    this.snapshot();
    this.edges.update(list => list.map((e, i) => (i === index ? { ...e, enabled: e.enabled === false } : e)));
    this.changed();
  }

  /** Any property of the selected node. */
  patchNode(patch: Partial<AutoNode>): void {
    const n = this.selectedNode();
    if (!n || !this.canEdit()) return;
    this.snapshot();
    this.nodes.update(list => list.map(x => (x.key === n.key ? { ...x, ...patch } : x)));
    this.changed();
  }

  patchConfig(patch: Partial<NonNullable<AutoNode['config']>>): void {
    const n = this.selectedNode();
    if (n) this.patchNode({ config: { ...(n.config ?? {}), ...patch } });
  }

  setTemplate(templateId: number | null): void {
    const n = this.selectedNode();
    if (!n) return;
    const t = templateId ? this.templates().get(templateId) : null;
    const label = !n.label || n.label === this.templates().get(n.template_id ?? 0)?.name || n.label === NODE_META.template.label ? (t?.name ?? n.label) : n.label;
    this.patchNode({ template_id: templateId, label, config: { ...(n.config ?? {}), values: { body: [], header: {}, buttons: {} } } });
    // connections from buttons the new template does not have are dropped
    const valid = new Set((t?.ports ?? []).map(p => p.port));
    this.edges.update(list => list.filter(e => e.from !== n.key || valid.has(e.port)));
  }

  setValue(part: 'body' | 'header' | 'buttons', index: number | string, value: string): void {
    const n = this.selectedNode();
    if (!n) return;
    const values = structuredClone(n.config?.values ?? {});
    if (part === 'body') {
      const body = [...(values.body ?? [])];
      body[Number(index)] = value;
      values.body = body;
    } else if (part === 'header') {
      values.header = { ...(values.header ?? {}), [index]: value };
    } else {
      values.buttons = { ...(values.buttons ?? {}), [Number(index)]: value };
    }
    this.patchConfig({ values });
  }

  insertPlaceholder(index: number, token: string): void {
    const current = this.selectedNode()?.config?.values?.body?.[index] ?? '';
    this.setValue('body', index, `${current}${current && !current.endsWith(' ') ? ' ' : ''}${token}`);
  }

  setRule(i: number, patch: Partial<AutoConditionRule>): void {
    const rules = [...(this.selectedNode()?.config?.rules ?? [])];
    rules[i] = { ...rules[i], ...patch };
    this.patchConfig({ rules });
  }

  addRule(): void {
    this.patchConfig({ rules: [...(this.selectedNode()?.config?.rules ?? []), { field: 'context', key: '', op: 'eq', value: '' }] });
  }

  removeRule(i: number): void {
    this.patchConfig({ rules: (this.selectedNode()?.config?.rules ?? []).filter((_, x) => x !== i) });
  }

  delayValue(n: AutoNode): { amount: number; unit: number } {
    const m = n.config?.minutes ?? 60;
    const unit = m % 1440 === 0 ? 1440 : m % 60 === 0 ? 60 : 1;
    return { amount: m / unit, unit };
  }

  setDelay(amount: number, unit: number): void {
    this.patchConfig({ minutes: Math.max(1, Math.round((Number(amount) || 1) * unit)) });
  }

  setBranch(key: string): void {
    const [type, id] = key.split(':');
    this.patchConfig({ branch_type: (type as 'branch' | 'franchise') || null, branch_id: id ? Number(id) : null });
  }

  // ------------------------------------------------------------------ canvas: pointer, zoom, drop

  onViewportDown(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    this.selection.set(null);
    const v = this.view();
    this.drag = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, vx: v.x, vy: v.y };
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
  }

  onNodeDown(ev: PointerEvent, n: AutoNode): void {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    this.selection.set({ kind: 'node', key: n.key });
    if (!this.canEdit()) return;
    const p = this.toWorld(ev.clientX, ev.clientY);
    this.snapshot();
    this.drag = { mode: 'node', key: n.key, dx: p.x - n.x, dy: p.y - n.y, moved: false };
  }

  onPortDown(ev: PointerEvent, n: AutoNode, port: string): void {
    ev.stopPropagation();
    ev.preventDefault();
    if (!this.canEdit() || ev.button !== 0) return;
    const p = this.toWorld(ev.clientX, ev.clientY);
    this.drag = { mode: 'connect', from: n.key, port };
    this.connecting.set({ from: n.key, port, x: p.x, y: p.y });
  }

  onEdgeDown(ev: PointerEvent, index: number): void {
    ev.stopPropagation();
    this.selection.set({ kind: 'edge', index });
  }

  @HostListener('document:pointermove', ['$event'])
  onMove(ev: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    if (d.mode === 'pan') {
      this.view.update(v => ({ ...v, x: d.vx + ev.clientX - d.sx, y: d.vy + ev.clientY - d.sy }));
    } else if (d.mode === 'node') {
      const p = this.toWorld(ev.clientX, ev.clientY);
      d.moved = true;
      this.nodes.update(list => list.map(n => (n.key === d.key ? { ...n, x: Math.round(p.x - d.dx), y: Math.round(p.y - d.dy) } : n)));
    } else {
      const p = this.toWorld(ev.clientX, ev.clientY);
      this.connecting.update(c => (c ? { ...c, x: p.x, y: p.y } : c));
    }
  }

  @HostListener('document:pointerup', ['$event'])
  onUp(ev: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'node') {
      if (d.moved) this.changed();
      else this.history.pop(); // a click, not a move: no undo step
    } else if (d.mode === 'connect') {
      this.connecting.set(null);
      const target = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-node]')?.getAttribute('data-node');
      if (target) this.connect(d.from, d.port, target);
    }
  }

  onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.zoomAt(this.view().zoom * factor, ev.clientX, ev.clientY);
  }

  zoomBy(factor: number): void {
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    if (r) this.zoomAt(this.view().zoom * factor, r.left + r.width / 2, r.top + r.height / 2);
  }

  private zoomAt(zoom: number, clientX: number, clientY: number): void {
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    if (!r) return;
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const v = this.view();
    const wx = (clientX - r.left - v.x) / v.zoom;
    const wy = (clientY - r.top - v.y) / v.zoom;
    this.view.set({ zoom: z, x: clientX - r.left - wx * z, y: clientY - r.top - wy * z });
  }

  /** Fits every step on screen. */
  fit(): void {
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    const nodes = this.nodes();
    if (!r || !nodes.length) return;
    const minX = Math.min(...nodes.map(n => n.x)), minY = Math.min(...nodes.map(n => n.y));
    const maxX = Math.max(...nodes.map(n => n.x + NODE_W)), maxY = Math.max(...nodes.map(n => n.y + this.nodeHeight(n)));
    const pad = 60;
    const z = Math.min(1, MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((r.width - pad * 2) / (maxX - minX || 1), (r.height - pad * 2) / (maxY - minY || 1))));
    this.view.set({ zoom: z, x: (r.width - (maxX - minX) * z) / 2 - minX * z, y: (r.height - (maxY - minY) * z) / 2 - minY * z });
  }

  onPaletteDrag(ev: DragEvent, type: AutoNodeType, templateId: number | null = null): void {
    ev.dataTransfer?.setData('application/x-wa-node', JSON.stringify({ type, templateId }));
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
  }

  onDragOver(ev: DragEvent): void {
    if (ev.dataTransfer?.types.includes('application/x-wa-node')) {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
    }
  }

  onDrop(ev: DragEvent): void {
    const raw = ev.dataTransfer?.getData('application/x-wa-node');
    if (!raw) return;
    ev.preventDefault();
    const { type, templateId } = JSON.parse(raw);
    this.addNode(type, templateId, this.toWorld(ev.clientX, ev.clientY));
  }

  @HostListener('document:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    const typing = (ev.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]');
    if (typing) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && this.selection()) { ev.preventDefault(); this.deleteSelected(); }
    else if (ev.key === 'Escape') { this.selection.set(null); this.connecting.set(null); this.drag = null; }
    else if (mod && ev.key.toLowerCase() === 'z' && !ev.shiftKey) { ev.preventDefault(); this.undo(); }
    else if (mod && (ev.key.toLowerCase() === 'y' || (ev.key.toLowerCase() === 'z' && ev.shiftKey))) { ev.preventDefault(); this.redo(); }
    else if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); this.duplicateSelected(); }
  }

  // ------------------------------------------------------------------ view helpers

  nodeHeight(n: AutoNode): number {
    return HEADER_H + INFO_H + Math.max(1, this.ports().get(n.key)?.length ?? 0) * PORT_H + 6;
  }

  nodeInfo(n: AutoNode): string {
    switch (n.type) {
      case 'start': {
        const f = this.flow();
        return f?.trigger_type === 'keyword' ? `Keyword: ${(f.trigger_config?.keywords ?? []).join(', ') || '-'}` : f?.trigger_type === 'new_conversation' ? 'A new conversation' : 'Started by staff or a template click';
      }
      case 'template': {
        const t = this.templates().get(n.template_id ?? 0);
        return t ? `${t.name} · ${t.language}${t.approved ? '' : ' · ' + t.status}` : 'Choose a template';
      }
      case 'payment': return n.config?.amount ? `₹${Number(n.config.amount).toLocaleString('en-IN')} · ${n.config.description || 'payment link'}` : 'Set the amount';
      case 'appointment': return n.config?.branch_id ? `${this.branchName(n)} · next ${n.config.days_ahead ?? 7} days` : 'Choose the branch';
      case 'delay': { const d = this.delayValue(n); return `Wait ${d.amount} ${d.unit === 1440 ? 'day(s)' : d.unit === 60 ? 'hour(s)' : 'minute(s)'}`; }
      case 'condition': return `${(n.config?.rules ?? []).length} rule(s), ${n.config?.match === 'any' ? 'any' : 'all'} must match`;
      case 'end': { const t = this.templates().get(n.config?.template_id ?? 0); return t ? `Sends ${t.name}` : 'Completes the journey'; }
    }
  }

  branchName(n: AutoNode): string {
    return this.branches.options().find(b => b.type === n.config?.branch_type && b.id === n.config?.branch_id)?.name ?? `#${n.config?.branch_id}`;
  }

  branchKey(n: AutoNode): string {
    return n.config?.branch_type && n.config?.branch_id ? `${n.config.branch_type}:${n.config.branch_id}` : '';
  }

  /** Steps a port may lead to (anything but Start). */
  targets(except?: string): AutoNode[] {
    return this.nodes().filter(n => n.type !== 'start' && n.key !== except);
  }

  nodeLabel(key: string | null): string {
    const n = key ? this.nodeByKey().get(key) : null;
    return n ? n.label || NODE_META[n.type].label : '';
  }

  approvedTemplates(): AutoCatalogTemplate[] {
    return (this.catalog()?.templates ?? []).filter(t => t.approved);
  }

  templateOf(n: AutoNode | null): AutoCatalogTemplate | undefined {
    if (!n) return undefined;
    return this.templates().get((n.type === 'end' ? n.config?.template_id : n.template_id) ?? 0);
  }

  /** "{{1}}" - built here: the braces cannot be written inside a template interpolation. */
  varLabel(i: number): string {
    return `{{${i + 1}}}`;
  }

  range(n: number): number[] {
    return Array.from({ length: n }, (_, i) => i);
  }

  selectNode(key: string): void {
    this.selection.set({ kind: 'node', key });
    const n = this.nodeByKey().get(key);
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    if (n && r) {
      const z = this.view().zoom;
      this.view.set({ zoom: z, x: r.width / 2 - (n.x + NODE_W / 2) * z, y: r.height / 2 - (n.y + 60) * z });
    }
  }

  back(): void {
    this.router.navigate(['/whatsapp/automation']);
  }

  private curve(x1: number, y1: number, x2: number, y2: number): string {
    const dx = Math.max(60, Math.abs(x2 - x1) / 2);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    const v = this.view();
    return r ? { x: (clientX - r.left - v.x) / v.zoom, y: (clientY - r.top - v.y) / v.zoom } : { x: 0, y: 0 };
  }

  private centre(): { x: number; y: number } {
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    const offset = (this.nodes().length % 6) * 24;
    return r ? this.toWorld(r.left + r.width / 2 + offset, r.top + r.height / 2 + offset) : { x: 300 + offset, y: 200 + offset };
  }

  private firstError(err: any): string | undefined {
    const errors = err?.error?.errors;
    return errors ? (Object.values(errors).flat()[0] as string) : err?.error?.message;
  }
}
