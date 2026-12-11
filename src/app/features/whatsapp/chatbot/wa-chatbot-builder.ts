import { DatePipe, LowerCasePipe, TitleCasePipe } from '@angular/common';
import { Component, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { templatePreview } from '../templates/wa-templates';
import { WaPreviewModel, WaTemplatePreview } from '../templates/wa-template-preview';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { WaTemplate } from '../whatsapp.models';
import {
  CB_STATUS, CB_TRIGGER, CbButton, CbFlowDetail, CbIssue, CbNode, CbNodeParams, CbPreview, CbSavePayload, CbTrigger, RESERVED_VARIABLES,
  TEXT_PORT, VARIABLE_PATTERN, templateButtons,
} from './chatbot.models';
import { WaChatbotSimulator } from './wa-chatbot-simulator';
import { firstError } from './wa-chatbot';
import { WhatsAppChatbotService, WhatsAppTemplateService } from './whatsapp-chatbot.service';

/** Canvas geometry: fixed section heights, so connection anchors are computed without measuring the DOM. */
const NODE_W = 280;
const HEADER_H = 46;
const INFO_H = 50;
const PORT_H = 32;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.6;

type LineStyle = 'wire' | 'curve' | 'straight';
interface Advanced { lineStyle: LineStyle; showLabels: boolean; animate: boolean; snap: boolean; grid: boolean; }
const ADV_KEY = 'wa-chatbot-advanced';
const GRID = 20;
/** button_index TEXT_PORT (-1) = the template's typed reply. */
interface Edge { source: string; button_index: number; target: string; }
type Selection = { kind: 'node'; key: string } | { kind: 'edge'; index: number } | null;
type Drag =
  | { mode: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { mode: 'node'; key: string; dx: number; dy: number; moved: boolean }
  | { mode: 'connect'; from: string; index: number };
interface PortView extends CbButton { y: number; connectable: boolean; target: string | null; edgeIndex: number; idle: string; }

/**
 * Chat Bot flow builder.
 *   left    available templates (search, language / approval filters), dragged onto the canvas
 *   middle  canvas: template nodes, a port per quick-reply button and one for a typed reply, each dragged onto the next
 *           template; pan, zoom, auto arrange
 *   right   flow settings (answer variables + sample answers), or the selected template: details, preview with the sample
 *           answers filled in, send values ({name}, {city} ...), the variable its answer is saved as, a destination per port
 * Saving sends the whole graph to Laravel (one transaction). Nothing is sent to customers until the flow is activated.
 */
@Component({
  selector: 'app-wa-chatbot-builder',
  standalone: true,
  imports: [FormsModule, DatePipe, LowerCasePipe, TitleCasePipe, WaTemplatePreview, WaChatbotSimulator],
  templateUrl: './wa-chatbot-builder.html',
  styleUrl: './wa-chatbot-builder.scss',
})
export class WaChatbotBuilder implements OnInit {
  private readonly bot = inject(WhatsAppChatbotService);
  private readonly tplApi = inject(WhatsAppTemplateService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly ctx = inject(WhatsAppContextService);

  @ViewChild('viewport') viewport?: ElementRef<HTMLDivElement>;

  readonly NODE_W = NODE_W;
  readonly HEADER_H = HEADER_H;
  readonly INFO_H = INFO_H;
  readonly PORT_H = PORT_H;
  readonly STATUS = CB_STATUS;
  readonly TRIGGERS = Object.entries(CB_TRIGGER) as [CbTrigger, string][];
  readonly TEXT_PORT = TEXT_PORT;
  readonly Math = Math;

  readonly flow = signal<CbFlowDetail | null>(null);
  readonly templates = signal<WaTemplate[]>([]);
  readonly nodes = signal<CbNode[]>([]);
  readonly edges = signal<Edge[]>([]);
  readonly selection = signal<Selection>(null);
  readonly view = signal({ x: 40, y: 40, zoom: 1 });
  readonly loading = signal(true);
  readonly dirty = signal(false);
  readonly saving = signal(false);
  readonly syncing = signal(false);
  readonly busy = signal(false);
  readonly connecting = signal<{ from: string; index: number; x: number; y: number } | null>(null);
  readonly issues = signal<{ errors: CbIssue[]; warnings: CbIssue[] } | null>(null);
  readonly simulation = signal<CbPreview | null>(null);
  /** Sample answers for the previews ({city} -> "Madurai"); view only, not saved. */
  readonly sampleAnswers = signal<Record<string, string>>({});

  /** Advanced canvas options (view only, remembered in this browser; not part of the saved flow). */
  readonly advanced = signal<Advanced>(this.loadAdvanced());
  readonly advancedOpen = signal(false);

  // settings
  readonly flowName = signal('');
  readonly description = signal('');
  readonly phoneNumberId = signal<number | null>(null);
  readonly startTemplateId = signal<number | null>(null);
  readonly trigger = signal<CbTrigger>('manual');
  readonly keywords = signal('');

  // sidebar filters
  readonly query = signal('');
  readonly language = signal('');
  readonly approval = signal<'APPROVED' | 'PENDING' | 'REJECTED' | ''>('');

  // send to customer
  readonly sendOpen = signal(false);
  sendPhoneId: number | null = null;
  sendTo = '';
  sendName = '';

  readonly canEdit = computed(() => this.auth.hasActionAccess('manage-whatsapp-chatbot'));
  readonly canActivate = computed(() => this.auth.hasActionAccess('activate-whatsapp-chatbot'));
  readonly canSend = computed(() => this.canEdit() && this.auth.hasActionAccess('send-whatsapp-messages'));

  readonly templateById = computed(() => new Map(this.templates().map(t => [t.id, t])));
  readonly nodeByKey = computed(() => new Map(this.nodes().map(n => [n.key, n])));
  readonly onCanvas = computed(() => new Set(this.nodes().map(n => n.template_id)));
  readonly languages = computed(() => [...new Set(this.templates().map(t => t.language))].sort());
  readonly accountNumbers = computed(() => this.ctx.accounts().find(a => a.id === this.flow()?.account_id)?.phone_numbers ?? []);
  readonly startKey = computed(() => this.nodes().find(n => n.template_id === this.startTemplateId())?.key ?? null);

  /** Answer variables of the flow, each with the template that saves it. */
  readonly variables = computed(() => {
    const out = new Map<string, string[]>();
    for (const n of this.nodes()) if (n.answer_variable) out.set(n.answer_variable, [...(out.get(n.answer_variable) ?? []), n.template_name]);
    return [...out.entries()].map(([name, savedBy]) => ({ name, savedBy }));
  });
  /** Chips under a send value: the customer's own values, then the flow's answers. */
  readonly placeholders = computed(() => ['{name}', '{phone}', ...this.variables().map(v => `{${v.name}}`)]);
  /** {variables} used in send values that no template saves (activation refuses them too). */
  readonly unknownVariables = computed(() => {
    const known = new Set([...RESERVED_VARIABLES, ...this.variables().map(v => v.name)]);
    const out = new Map<string, string[]>();
    for (const n of this.nodes()) {
      for (const v of JSON.stringify(n.parameters ?? {}).match(/\{([a-z][a-z0-9_]{0,39})\}/g) ?? []) {
        const name = v.slice(1, -1);
        if (!known.has(name)) out.set(n.key, [...new Set([...(out.get(n.key) ?? []), name])]);
      }
    }
    return out;
  });

  readonly sidebar = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.templates()
      .filter(t => t.category !== 'AUTHENTICATION')
      .filter(t => !q || t.name.toLowerCase().includes(q) || (t.body ?? '').toLowerCase().includes(q))
      .filter(t => !this.language() || t.language === this.language())
      .filter(t => !this.approval() || (this.approval() === 'PENDING' ? ['PENDING', 'IN_APPEAL'].includes(t.status) : t.status === this.approval()))
      .sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || a.name.localeCompare(b.name));
  });

  readonly selectedNode = computed(() => {
    const s = this.selection();
    return s?.kind === 'node' ? this.nodeByKey().get(s.key) ?? null : null;
  });
  readonly selectedTemplate = computed(() => this.templateOf(this.selectedNode()));
  readonly selectedEdge = computed(() => {
    const s = this.selection();
    return s?.kind === 'edge' ? this.edges()[s.index] ?? null : null;
  });

  readonly ports = computed(() => {
    const out = new Map<string, PortView[]>();
    const edges = this.edges();
    for (const n of this.nodes()) {
      const buttons = templateButtons(this.templateOf(n));
      const quick = buttons.some(b => b.type === 'QUICK_REPLY');
      // a typed reply ends the flow on a question without buttons; on a button question it is left for staff
      const typed: CbButton = { index: TEXT_PORT, type: 'TEXT', text: 'Typed reply', url: null, phone_number: null };
      out.set(n.key, [...buttons, typed].map((b, i) => {
        const edgeIndex = edges.findIndex(e => e.source === n.key && e.button_index === b.index);
        return {
          ...b, y: HEADER_H + INFO_H + i * PORT_H + PORT_H / 2, connectable: b.type === 'QUICK_REPLY' || b.type === 'TEXT',
          target: edgeIndex >= 0 ? edges[edgeIndex].target : null, edgeIndex,
          idle: b.type === 'TEXT' ? (quick ? 'to staff' : n.answer_variable ? 'save · ends' : 'ends') : 'ends',
        };
      }));
    }
    return out;
  });

  readonly paths = computed(() => {
    const byKey = this.nodeByKey();
    const ports = this.ports();
    const focus = this.focus();
    const lanes = new Map<string, number>();
    const out = this.edges().map((e, index) => {
      const a = byKey.get(e.source);
      const b = byKey.get(e.target);
      const p = ports.get(e.source)?.find(x => x.index === e.button_index);
      if (!a || !b || !p) return null;
      const x1 = a.x + NODE_W, y1 = a.y + p.y, x2 = b.x, y2 = b.y + HEADER_H / 2;
      const lane = lanes.get(e.source) ?? 0;
      lanes.set(e.source, lane + 1);
      const route = this.wire(x1, y1, x2, y2, lane, a, b);
      const dir: 'out' | 'in' | null = !focus ? null : focus.out.has(index) ? 'out' : focus.in.has(index) ? 'in' : focus.edge === index ? 'out' : null;
      return { index, d: route.d, label: p.text, mx: route.lx, my: route.ly, dir, dim: !!focus && !dir };
    }).filter((p): p is NonNullable<typeof p> => p !== null);
    // highlighted wires are drawn last, on top
    return out.sort((x, y) => Number(!!x.dir) - Number(!!y.dir));
  });

  /** What is lit up: the selected template's wires (out = it sends, in = leads to it) and the templates on the other end. */
  readonly focus = computed(() => {
    const s = this.selection();
    const edges = this.edges();
    if (!s) return null;
    const out = new Set<number>(), inn = new Set<number>(), nodes = new Set<string>();
    if (s.kind === 'node') {
      nodes.add(s.key);
      edges.forEach((e, i) => {
        if (e.source === s.key) { out.add(i); nodes.add(e.target); }
        else if (e.target === s.key) { inn.add(i); nodes.add(e.source); }
      });
      return { out, in: inn, nodes, edge: -1 };
    }
    const e = edges[s.index];
    if (!e) return null;
    return { out, in: inn, nodes: new Set([e.source, e.target]), edge: s.index };
  });

  readonly connectPath = computed(() => {
    const c = this.connecting();
    if (!c) return null;
    const a = this.nodeByKey().get(c.from);
    const p = this.ports().get(c.from)?.find(x => x.index === c.index);
    return a && p ? this.curve(a.x + NODE_W, a.y + p.y, c.x, c.y) : null;
  });

  readonly errorsByNode = computed(() => {
    const out = new Map<string, string[]>();
    for (const e of this.issues()?.errors ?? []) if (e.node_key) out.set(e.node_key, [...(out.get(e.node_key) ?? []), e.message]);
    return out;
  });

  readonly preview = computed<WaPreviewModel | null>(() => {
    const t = this.selectedTemplate();
    const n = this.selectedNode();
    if (!t || !n) return null;
    const model = templatePreview(t, this.flow()?.account?.name);
    const body = n.parameters?.body ?? [];
    model.body = (model.body ?? '').replace(/\{\{(\d+)\}\}/g, (all, i) => this.withAnswers(body[Number(i) - 1]?.trim() ?? '') || all);
    if (model.header && n.parameters?.header?.link) model.header.mediaUrl = n.parameters.header.link;
    if (model.header?.format === 'TEXT' && n.parameters?.header?.text) model.header.text = (model.header.text ?? '').replace('{{1}}', this.withAnswers(n.parameters.header.text));
    return model;
  });

  private flowId = 0;
  private drag: Drag | null = null;

  ngOnInit(): void {
    this.flowId = Number(this.route.snapshot.paramMap.get('id'));
    this.ctx.load();
    this.load();
  }

  // ------------------------------------------------------------------ loading / saving

  private load(): void {
    this.loading.set(true);
    this.bot.getFlowById(this.flowId).subscribe({
      next: f => {
        this.apply(f);
        this.loadTemplates(f.account_id, () => { this.loading.set(false); setTimeout(() => this.fit()); this.refreshIssues(); });
      },
      error: err => {
        this.loading.set(false);
        this.toast.error('Could not open the flow', err?.error?.message);
        this.router.navigate(['/app/whatsapp/chatbot']);
      },
    });
  }

  private loadTemplates(accountId: number, done?: () => void): void {
    this.tplApi.getTemplates({ account_id: accountId }).subscribe({
      next: r => {
        // templates already on the canvas but missing from the list (deleted / another page) keep their saved copy
        const list = r.page?.data ?? [];
        const extra = this.nodes().map(n => n.template).filter((t): t is WaTemplate => !!t && !list.some(x => x.id === t.id));
        this.templates.set([...list, ...extra]);
        done?.();
      },
      error: err => { done?.(); this.toast.error('Could not load the templates', err?.error?.message); },
    });
  }

  private apply(f: CbFlowDetail): void {
    this.flow.set(f);
    this.nodes.set(f.nodes.map(n => ({ ...n, parameters: n.parameters ?? null, answer_variable: n.answer_variable ?? null })));
    this.edges.set(f.connections.map(c => ({ source: c.source, button_index: c.trigger === 'text' ? TEXT_PORT : c.button_index, target: c.target })));
    this.flowName.set(f.flow_name);
    this.description.set(f.description ?? '');
    this.phoneNumberId.set(f.phone_number_id);
    this.startTemplateId.set(f.start_template_id);
    this.trigger.set(f.start_trigger);
    this.keywords.set((f.trigger_keywords ?? []).join(', '));
    this.dirty.set(false);
  }

  private payload(): CbSavePayload {
    return {
      flow_name: this.flowName().trim(),
      description: this.description().trim() || null,
      phone_number_id: this.phoneNumberId(),
      start_template_id: this.startTemplateId() && this.onCanvas().has(this.startTemplateId()!) ? this.startTemplateId() : null,
      start_trigger: this.trigger(),
      trigger_keywords: this.keywords().split(',').map(k => k.trim()).filter(Boolean),
      nodes: this.nodes().map(n => ({
        key: n.key, template_id: n.template_id, x: Math.round(n.x), y: Math.round(n.y), parameters: n.parameters, answer_variable: n.answer_variable || null,
      })),
      connections: this.edges().map(e => (e.button_index === TEXT_PORT
        ? { source: e.source, trigger: 'text' as const, button_index: null, target: e.target }
        : { source: e.source, trigger: 'button' as const, button_index: e.button_index, target: e.target })),
    };
  }

  changed(): void {
    this.dirty.set(true);
  }

  /** Save as draft (also saves a live flow; Laravel refuses a change that would break it). */
  save(then?: () => void): void {
    if (!this.canEdit()) { then?.(); return; }
    if (!this.flowName().trim()) { this.toast.warning('Name the flow first'); return; }
    const bad = this.nodes().find(n => n.answer_variable && (!VARIABLE_PATTERN.test(n.answer_variable) || RESERVED_VARIABLES.includes(n.answer_variable)));
    if (bad) { this.selectNode(bad.key); this.toast.warning('Check the variable name', `"${bad.answer_variable}" on ${bad.template_name}: small letters, digits and _, not name / phone.`); return; }
    this.saving.set(true);
    this.bot.saveFlow(this.flowId, this.payload()).subscribe({
      next: r => {
        this.saving.set(false);
        const sel = this.selection();
        this.apply(r.data);
        this.selection.set(sel);
        if (!then) this.toast.success('Flow saved');
        this.refreshIssues();
        then?.();
      },
      error: err => { this.saving.set(false); this.toast.error('Not saved', firstError(err, true)); },
    });
  }

  private saveIfDirty(then: () => void): void {
    this.dirty() ? this.save(then) : then();
  }

  /** Validation (errors block activation, warnings inform), shown on the nodes and in the settings panel. */
  refreshIssues(): void {
    this.bot.previewFlow(this.flowId).subscribe({
      next: p => this.issues.set({ errors: p.errors, warnings: p.warnings }),
      error: () => undefined,
    });
  }

  activate(): void {
    this.busy.set(true);
    this.saveIfDirty(() => this.bot.activateFlow(this.flowId).subscribe({
      next: r => { this.busy.set(false); this.apply(r.data); this.refreshIssues(); this.toast.success('Flow activated', r.message); },
      error: err => { this.busy.set(false); this.refreshIssues(); this.toast.error('Not activated', firstError(err, true)); },
    }));
  }

  async deactivate(): Promise<void> {
    if (!(await this.toast.confirm('Deactivate this flow?', 'Customers in it stop receiving its templates.', 'Deactivate'))) return;
    this.busy.set(true);
    this.bot.deactivateFlow(this.flowId).subscribe({
      next: r => { this.busy.set(false); this.apply(r.data); this.toast.success(r.message); },
      error: err => { this.busy.set(false); this.toast.error('Not changed', firstError(err)); },
    });
  }

  openSimulator(): void {
    this.saveIfDirty(() => this.bot.previewFlow(this.flowId).subscribe({
      next: p => { this.issues.set({ errors: p.errors, warnings: p.warnings }); this.simulation.set(p); },
      error: err => this.toast.error('Could not build the preview', firstError(err)),
    }));
  }

  syncTemplates(): void {
    const f = this.flow();
    if (!f) return;
    this.syncing.set(true);
    this.tplApi.syncTemplates(f.account_id).subscribe({
      next: r => { this.syncing.set(false); this.toast.success('Templates synced', r.message); this.loadTemplates(f.account_id, () => this.refreshIssues()); },
      error: err => { this.syncing.set(false); this.toast.error('Sync failed', firstError(err)); },
    });
  }

  openSend(): void {
    this.sendPhoneId = this.phoneNumberId() ?? this.accountNumbers().find(p => p.is_default)?.id ?? this.accountNumbers()[0]?.id ?? null;
    this.sendTo = '';
    this.sendName = '';
    this.sendOpen.set(true);
  }

  send(): void {
    if (!this.sendPhoneId || !this.sendTo.trim()) return;
    this.busy.set(true);
    this.bot.startFlow(this.flowId, { phone_number_id: this.sendPhoneId, to: this.sendTo.trim(), name: this.sendName.trim() || null }).subscribe({
      next: r => { this.busy.set(false); this.sendOpen.set(false); this.toast.success(r.message); },
      error: err => { this.busy.set(false); this.toast.error('Not sent', firstError(err)); },
    });
  }

  async back(): Promise<void> {
    if (this.dirty() && this.canEdit() && !(await this.toast.confirm('Leave without saving?', 'Your changes to the canvas will be lost.', 'Leave'))) return;
    this.router.navigate(['/app/whatsapp/chatbot']);
  }

  // ------------------------------------------------------------------ editing

  addTemplate(templateId: number, at?: { x: number; y: number }): string | null {
    if (!this.canEdit()) return null;
    const existing = this.nodes().find(n => n.template_id === templateId);
    if (existing) {
      this.selectNode(existing.key);
      this.toast.warning('Already on the canvas', 'A template appears once per flow: connect more buttons to it instead.');
      return existing.key;
    }
    const t = this.templateById().get(templateId);
    if (!t) return null;
    if (t.status !== 'APPROVED') this.toast.warning('Not approved yet', `"${t.name}" is ${t.status}. The flow can be saved, but only activated once Meta approves it.`);
    const pos = at ?? this.centre();
    const node: CbNode = {
      key: `n_${Math.random().toString(36).slice(2, 9)}`, template_id: t.id, template_name: t.name, template_language: t.language,
      x: Math.round(pos.x - NODE_W / 2), y: Math.round(pos.y - 40), parameters: this.defaultParams(t), template: t,
    };
    this.nodes.update(list => [...list, node]);
    if (!this.startTemplateId() || !this.onCanvas().has(this.startTemplateId()!)) this.startTemplateId.set(t.id);
    this.selection.set({ kind: 'node', key: node.key });
    this.changed();
    return node.key;
  }

  /** Body values start from {name} for a first variable (most templates greet the customer), else empty. */
  private defaultParams(t: WaTemplate): CbNodeParams | null {
    const count = t.parameters?.body ?? 0;
    return count ? { body: Array.from({ length: count }, (_, i) => (i === 0 ? '{name}' : t.parameters?.body_examples?.[i] ?? '')) } : null;
  }

  deleteSelected(): void {
    const s = this.selection();
    if (!s || !this.canEdit()) return;
    if (s.kind === 'edge') {
      this.edges.update(list => list.filter((_, i) => i !== s.index));
    } else {
      this.nodes.update(list => list.filter(n => n.key !== s.key));
      this.edges.update(list => list.filter(e => e.source !== s.key && e.target !== s.key));
    }
    this.selection.set(null);
    this.changed();
  }

  removeNode(key: string): void {
    this.selection.set({ kind: 'node', key });
    this.deleteSelected();
  }

  /** One destination per button; null disconnects. */
  connect(source: string, index: number, target: string | null): void {
    if (!this.canEdit()) return;
    const rest = this.edges().filter(e => !(e.source === source && e.button_index === index));
    this.edges.set(target ? [...rest, { source, button_index: index, target }] : rest);
    this.changed();
  }

  /** Destination picked in the panel: a node on the canvas, or "tpl:<id>" = add that template next to this node, then connect. */
  pickDestination(source: CbNode, index: number, value: string): void {
    if (!value) return this.connect(source.key, index, null);
    if (value.startsWith('tpl:')) {
      const at = { x: source.x + NODE_W + 160 + NODE_W / 2, y: source.y + 40 + index * 150 };
      const key = this.addTemplate(Number(value.slice(4)), at);
      this.selection.set({ kind: 'node', key: source.key });
      if (key) this.connect(source.key, index, key);
      return;
    }
    this.connect(source.key, index, value);
  }

  setStart(n: CbNode): void {
    this.startTemplateId.set(n.template_id);
    this.changed();
  }

  setParam(part: 'body' | 'header' | 'buttons', index: number | string, value: string): void {
    const n = this.selectedNode();
    if (!n || !this.canEdit()) return;
    const p: CbNodeParams = structuredClone(n.parameters ?? {});
    if (part === 'body') { const body = [...(p.body ?? [])]; body[Number(index)] = value; p.body = body; }
    else if (part === 'header') p.header = { ...(p.header ?? {}), [index]: value };
    else p.buttons = { ...(p.buttons ?? {}), [String(index)]: value };
    this.nodes.update(list => list.map(x => (x.key === n.key ? { ...x, parameters: p } : x)));
    this.changed();
  }

  /** "Save the answer as": typed as a variable name (City Name -> city_name). */
  setAnswerVariable(value: string): void {
    const n = this.selectedNode();
    if (!n || !this.canEdit()) return;
    const name = value.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 40);
    this.nodes.update(list => list.map(x => (x.key === n.key ? { ...x, answer_variable: name || null } : x)));
    this.changed();
  }

  setSampleAnswer(name: string, value: string): void {
    this.sampleAnswers.update(a => ({ ...a, [name]: value }));
  }

  /** A send value as the customer would see it: {city} becomes the sample answer, else [city]. */
  withAnswers(value: string): string {
    const samples = this.sampleAnswers();
    return value.replace(/\{([a-z][a-z0-9_]{0,39})\}/g, (all, name) => (RESERVED_VARIABLES.includes(name) ? all : samples[name]?.trim() || `[${name}]`));
  }

  asPlaceholders(names: string[]): string {
    return names.map(n => `{${n}}`).join(', ');
  }

  hasQuickReplies(n: CbNode): boolean {
    return templateButtons(this.templateOf(n)).some(b => b.type === 'QUICK_REPLY');
  }

  portLabel(source: string, index: number): string {
    return index === TEXT_PORT ? 'Typed reply' : (this.ports().get(source) ?? []).find(p => p.index === index)?.text ?? `#${index + 1}`;
  }

  addPlaceholder(i: number, token: string): void {
    const cur = this.selectedNode()?.parameters?.body?.[i] ?? '';
    this.setParam('body', i, `${cur}${cur && !cur.endsWith(' ') ? ' ' : ''}${token}`);
  }

  /** Lays the flow out left to right by steps from the starting template; unreachable templates go in a last column. */
  autoArrange(): void {
    if (!this.canEdit() || !this.nodes().length) return;
    const start = this.startKey() ?? this.nodes()[0].key;
    const depth = new Map<string, number>([[start, 0]]);
    const queue = [start];
    while (queue.length) {
      const k = queue.shift()!;
      const outs = this.edges().filter(e => e.source === k).sort((a, b) => a.button_index - b.button_index);
      for (const e of outs) if (!depth.has(e.target)) { depth.set(e.target, depth.get(k)! + 1); queue.push(e.target); }
    }
    const maxDepth = Math.max(0, ...depth.values());
    const columns = new Map<number, string[]>();
    for (const n of this.nodes()) {
      const d = depth.get(n.key) ?? maxDepth + 1;
      columns.set(d, [...(columns.get(d) ?? []), n.key]);
    }
    const pos = new Map<string, { x: number; y: number }>();
    for (const [d, keys] of columns) {
      let y = 0;
      for (const k of keys) {
        pos.set(k, { x: d * (NODE_W + 140), y });
        y += this.nodeHeight(this.nodeByKey().get(k)!) + 50;
      }
    }
    this.nodes.update(list => list.map(n => ({ ...n, ...pos.get(n.key)! })));
    this.changed();
    setTimeout(() => this.fit());
  }

  // ------------------------------------------------------------------ canvas: pointer, zoom, drop

  onViewportDown(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    this.selection.set(null);
    const v = this.view();
    this.drag = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, vx: v.x, vy: v.y };
  }

  onNodeDown(ev: PointerEvent, n: CbNode): void {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    this.selection.set({ kind: 'node', key: n.key });
    if (!this.canEdit() || (ev.target as HTMLElement).closest('button')) return;
    const p = this.toWorld(ev.clientX, ev.clientY);
    this.drag = { mode: 'node', key: n.key, dx: p.x - n.x, dy: p.y - n.y, moved: false };
  }

  onPortDown(ev: PointerEvent, n: CbNode, index: number): void {
    ev.stopPropagation();
    ev.preventDefault();
    if (!this.canEdit() || ev.button !== 0) return;
    const p = this.toWorld(ev.clientX, ev.clientY);
    this.drag = { mode: 'connect', from: n.key, index };
    this.connecting.set({ from: n.key, index, x: p.x, y: p.y });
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
      this.nodes.update(list => list.map(n => (n.key === d.key ? { ...n, x: this.snap(p.x - d.dx), y: this.snap(p.y - d.dy) } : n)));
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
    if (d.mode === 'node' && d.moved) this.changed();
    if (d.mode === 'connect') {
      this.connecting.set(null);
      const target = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-node]')?.getAttribute('data-node');
      if (target) this.connect(d.from, d.index, target);
    }
  }

  onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    this.zoomAt(this.view().zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1), ev.clientX, ev.clientY);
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

  fit(): void {
    const r = this.viewport?.nativeElement.getBoundingClientRect();
    const nodes = this.nodes();
    if (!r || !nodes.length) return;
    const minX = Math.min(...nodes.map(n => n.x)), minY = Math.min(...nodes.map(n => n.y));
    const maxX = Math.max(...nodes.map(n => n.x + NODE_W)), maxY = Math.max(...nodes.map(n => n.y + this.nodeHeight(n)));
    const pad = 60;
    const z = Math.min(1, Math.max(MIN_ZOOM, Math.min((r.width - pad * 2) / (maxX - minX || 1), (r.height - pad * 2) / (maxY - minY || 1))));
    this.view.set({ zoom: z, x: (r.width - (maxX - minX) * z) / 2 - minX * z, y: (r.height - (maxY - minY) * z) / 2 - minY * z });
  }

  onTemplateDrag(ev: DragEvent, t: WaTemplate): void {
    ev.dataTransfer?.setData('application/x-wa-template', String(t.id));
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
  }

  onDragOver(ev: DragEvent): void {
    if (ev.dataTransfer?.types.includes('application/x-wa-template')) {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
    }
  }

  onDrop(ev: DragEvent): void {
    const id = Number(ev.dataTransfer?.getData('application/x-wa-template'));
    if (!id) return;
    ev.preventDefault();
    this.addTemplate(id, this.toWorld(ev.clientX, ev.clientY));
  }

  @HostListener('document:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); this.save(); return; }
    if ((ev.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return;
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && this.selection()) { ev.preventDefault(); this.deleteSelected(); }
    else if (ev.key === 'Escape') { this.selection.set(null); this.connecting.set(null); this.drag = null; }
  }

  @HostListener('window:beforeunload', ['$event'])
  onUnload(ev: BeforeUnloadEvent): void {
    if (this.dirty() && this.canEdit()) ev.preventDefault();
  }

  // ------------------------------------------------------------------ advanced options

  private loadAdvanced(): Advanced {
    const def: Advanced = { lineStyle: 'wire', showLabels: true, animate: false, snap: false, grid: true };
    try {
      const a = { ...def, ...JSON.parse(localStorage.getItem(ADV_KEY) ?? '{}') };
      return ['wire', 'curve', 'straight'].includes(a.lineStyle) ? a : { ...a, lineStyle: 'wire' };
    } catch { return def; }
  }

  setAdvanced<K extends keyof Advanced>(key: K, value: Advanced[K]): void {
    this.advanced.update(a => ({ ...a, [key]: value }));
    try { localStorage.setItem(ADV_KEY, JSON.stringify(this.advanced())); } catch { /* storage blocked */ }
  }

  private snap(v: number): number {
    return this.advanced().snap ? Math.round(v / GRID) * GRID : Math.round(v);
  }

  /** Removes every connection of the flow (after confirming). */
  async clearConnections(): Promise<void> {
    if (!this.canEdit() || !this.edges().length) return;
    if (!(await this.toast.confirm('Remove all connections?', 'Templates stay on the canvas; every button will end the conversation.', 'Remove'))) return;
    this.edges.set([]);
    this.selection.set(null);
    this.changed();
  }

  // ------------------------------------------------------------------ view helpers

  templateOf(n: CbNode | null | undefined): WaTemplate | null {
    return n ? this.templateById().get(n.template_id) ?? n.template ?? null : null;
  }

  nodeHeight(n: CbNode): number {
    return HEADER_H + INFO_H + Math.max(1, this.ports().get(n.key)?.length ?? 0) * PORT_H + 8;
  }

  templateButtonsCount(t: WaTemplate): string {
    const quick = templateButtons(t).filter(b => b.type === 'QUICK_REPLY').length;
    return quick ? `${quick} quick repl${quick === 1 ? 'y' : 'ies'}` : 'no quick replies';
  }

  hasStaticButtons(key: string): boolean {
    return (this.ports().get(key) ?? []).some(p => !p.connectable);
  }

  nodeLabel(key: string | null): string {
    return key ? this.nodeByKey().get(key)?.template_name ?? '' : '';
  }

  /** Templates a button can lead to that are not on the canvas yet (approved first). */
  addable(): WaTemplate[] {
    return this.templates().filter(t => !this.onCanvas().has(t.id) && t.category !== 'AUTHENTICATION')
      .sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || a.name.localeCompare(b.name));
  }

  statusPill(status: string | undefined): string {
    return status === 'APPROVED' ? 'green' : status === 'REJECTED' || status === 'DISABLED' ? 'red' : status === 'PAUSED' ? 'orange' : 'blue';
  }

  headerInfo(t: WaTemplate | null): { format: string; text?: string; link?: string | null } | null {
    const h = (t?.components ?? []).find((c: any) => String(c.type).toUpperCase() === 'HEADER');
    if (!h) return null;
    const format = String(h.format ?? 'TEXT').toUpperCase();
    return { format, text: h.text, link: h.example?.header_url?.[0] ?? h.example?.header_handle?.[0] ?? null };
  }

  buttonIcon(type: string): string {
    return type === 'TEXT' ? 'bi-keyboard' : type === 'URL' ? 'bi-box-arrow-up-right' : type === 'PHONE_NUMBER' ? 'bi-telephone-fill' : type === 'COPY_CODE' ? 'bi-copy' : type === 'QUICK_REPLY' ? 'bi-reply-fill' : 'bi-ui-checks';
  }

  buttonKind(type: string): string {
    return ({ TEXT: 'Typed reply', QUICK_REPLY: 'Quick reply', URL: 'Website', PHONE_NUMBER: 'Call', COPY_CODE: 'Copy code', FLOW: 'WhatsApp Flow', OTP: 'OTP' } as Record<string, string>)[type] ?? type;
  }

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

  private curve(x1: number, y1: number, x2: number, y2: number): string {
    // a button pointing back (loop) bends around instead of crossing its own node
    if (x2 < x1 + 20) {
      const dy = Math.max(80, Math.abs(y2 - y1) / 2);
      return `M ${x1} ${y1} C ${x1 + 120} ${y1 + dy}, ${x2 - 120} ${y2 + dy}, ${x2} ${y2}`;
    }
    const style = this.advanced().lineStyle;
    if (style === 'straight') return `M ${x1} ${y1} L ${x2} ${y2}`;
    if (style === 'wire') { const mx = (x1 + x2) / 2; return this.rounded([[x1, y1], [mx, y1], [mx, y2], [x2, y2]]); }
    const dx = Math.max(60, Math.abs(x2 - x1) / 2);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  /**
   * Wire for one connection. "wire" = circuit-board routing: horizontal out of the button, a vertical run in its own lane (so
   * wires of one template do not sit on each other), horizontal into the target, rounded corners. A wire going back
   * (loop) leaves below both templates. Curved / straight keep the older look.
   */
  private wire(x1: number, y1: number, x2: number, y2: number, lane: number, a: CbNode, b: CbNode): { d: string; lx: number; ly: number } {
    const style = this.advanced().lineStyle;
    if (style !== 'wire') return { d: this.curve(x1, y1, x2, y2), lx: (x1 + x2) / 2, ly: (y1 + y2) / 2 };
    const stub = 26;
    if (x2 >= x1 + stub * 2) {
      const mx = Math.min(x2 - stub, x1 + stub + lane * 12);
      return { d: this.rounded([[x1, y1], [mx, y1], [mx, y2], [x2, y2]]), lx: mx, ly: (y1 + y2) / 2 };
    }
    const yc = Math.max(a.y + this.nodeHeight(a), b.y + this.nodeHeight(b)) + 30 + lane * 12;
    const pts: [number, number][] = [[x1, y1], [x1 + stub + lane * 6, y1], [x1 + stub + lane * 6, yc], [x2 - stub, yc], [x2 - stub, y2], [x2, y2]];
    return { d: this.rounded(pts), lx: (x1 + x2) / 2, ly: yc };
  }

  /** Polyline with rounded corners. */
  private rounded(pts: number[][], r = 12): string {
    let d = `M ${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i - 1], [cx, cy] = pts[i], [nx, ny] = pts[i + 1];
      const l1 = Math.hypot(cx - px, cy - py), l2 = Math.hypot(nx - cx, ny - cy);
      const k = Math.min(r, l1 / 2, l2 / 2);
      if (k < 1) { d += ` L ${cx} ${cy}`; continue; }
      d += ` L ${cx + ((px - cx) / l1) * k} ${cy + ((py - cy) / l1) * k} Q ${cx} ${cy} ${cx + ((nx - cx) / l2) * k} ${cy + ((ny - cy) / l2) * k}`;
    }
    const last = pts[pts.length - 1];
    return `${d} L ${last[0]} ${last[1]}`;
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
}
