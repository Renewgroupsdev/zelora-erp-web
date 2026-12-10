/** WhatsApp Flows (Meta's native forms): types shared by the dashboard, builder, JSON editor and phone preview. */

export type WfStatus = 'LOCAL' | 'DRAFT' | 'PUBLISHED' | 'DEPRECATED' | 'BLOCKED' | 'THROTTLED';

export const WF_STATUS: Record<WfStatus, { label: string; pill: string; hint: string }> = {
  LOCAL: { label: 'Not on Meta', pill: 'orange', hint: 'Saved here only. Saving again sends it to Meta.' },
  DRAFT: { label: 'Draft', pill: 'blue', hint: 'On Meta, editable. Can be sent for testing.' },
  PUBLISHED: { label: 'Published', pill: 'green', hint: 'Live. Meta does not allow changes: duplicate it to edit.' },
  DEPRECATED: { label: 'Deprecated', pill: 'plain', hint: 'Can no longer be sent.' },
  BLOCKED: { label: 'Blocked', pill: 'red', hint: 'Blocked by Meta (endpoint health). Check the endpoint.' },
  THROTTLED: { label: 'Throttled', pill: 'orange', hint: 'Meta limits sends because of endpoint errors.' },
};

export interface WfError { message: string; path: string; line?: number | null; column?: number | null; source?: 'meta' | 'local' }

export interface WfSummary {
  id: number;
  flow_name: string;
  meta_flow_id: string | null;
  account: { id: number; name: string; waba_id: string } | null;
  status: WfStatus;
  archived: boolean;
  categories: string[];
  validation_status: 'unchecked' | 'valid' | 'invalid';
  error_count: number;
  submissions_count: number;
  editable: boolean;
  last_error: string | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  published_at: string | null;
  last_synced_at: string | null;
}

export interface WfDetail extends WfSummary {
  flow_json: string;
  json_version: string | null;
  endpoint_uri: string | null;
  create_lead: boolean;
  validation_errors: WfError[];
  preview_url: string | null;
  health_status: { alerts?: { event: string; message: string; at: string }[] } | null;
  phone_numbers: { id: number; label: string }[];
}

export interface WfOptions {
  categories: string[];
  json_version: string;
  data_api_version: string;
  templates: { key: string; label: string; categories: string[]; flow_json: string }[];
  components: string[];
  input_types: string[];
  endpoint_uri: string;
  encryption_key_configured: boolean;
}

export interface WfAnalytics {
  messages_sent: number; delivered: number; read: number; failed: number;
  flow_starts: number | null; completed: number; abandoned: number | null; conversion_rate: number | null;
  terms_accepted: number; marketing_consent: number; leads_created: number;
}

export interface WfSubmission {
  id: number; wa_id: string | null; name: string | null; screen_id: string | null; submission_data: Record<string, unknown>;
  terms_accepted: boolean | null; marketing_consent: boolean | null; customer_lead_id: number | null; lead_outcome: string | null; submitted_at: string;
}

export interface WfSentMessage {
  id: number; to: string | null; name: string | null; status: string; error: string | null;
  sent_at: string | null; delivered_at: string | null; read_at: string | null; completed: boolean;
}

export interface WfVersion { id: number; version_number: number; change_summary: string | null; created_by: string | null; created_at: string; flow_json: string }

export interface WfPage<T> { data: T[]; pagination: { page: number; per_page: number; total: number; last_page: number } }

// ------------------------------------------------------------------ Flow JSON shapes

export interface FlowAction { name: 'navigate' | 'complete' | 'data_exchange' | 'update_data' | 'open_url'; next?: { type: 'screen'; name: string }; payload?: Record<string, unknown>; url?: string }

export interface FlowComponent {
  type: string;
  name?: string;
  text?: string | string[];
  label?: string;
  'helper-text'?: string;
  'input-type'?: string;
  required?: boolean;
  'min-chars'?: number;
  'max-chars'?: number;
  'data-source'?: { id: string; title: string; description?: string }[] | string;
  'on-click-action'?: FlowAction;
  src?: string;
  height?: number;
  'scale-type'?: string;
  'alt-text'?: string;
  'init-value'?: unknown;
  visible?: boolean | string;
  children?: FlowComponent[];
  [key: string]: unknown;
}

export interface FlowScreen {
  id: string;
  title?: string;
  terminal?: boolean;
  success?: boolean;
  data?: Record<string, unknown>;
  layout: { type: 'SingleColumnLayout'; children: FlowComponent[] };
  [key: string]: unknown;
}

export interface FlowDoc { version: string; screens: FlowScreen[]; data_api_version?: string; routing_model?: Record<string, string[]>; [key: string]: unknown }

/** The components the visual builder offers, with a sensible starting shape (Meta's Flow JSON reference). */
export const COMPONENT_CATALOG: { type: string; label: string; icon: string; group: 'Text' | 'Input' | 'Selection' | 'Media' | 'Action'; make: (n: number) => FlowComponent }[] = [
  { type: 'TextHeading', label: 'Heading', icon: 'bi-type-h1', group: 'Text', make: () => ({ type: 'TextHeading', text: 'Heading' }) },
  { type: 'TextSubheading', label: 'Subheading', icon: 'bi-type-h2', group: 'Text', make: () => ({ type: 'TextSubheading', text: 'Subheading' }) },
  { type: 'TextBody', label: 'Body text', icon: 'bi-text-paragraph', group: 'Text', make: () => ({ type: 'TextBody', text: 'Body text' }) },
  { type: 'TextCaption', label: 'Caption', icon: 'bi-fonts', group: 'Text', make: () => ({ type: 'TextCaption', text: 'Caption' }) },
  { type: 'TextInput', label: 'Text input', icon: 'bi-input-cursor-text', group: 'Input', make: n => ({ type: 'TextInput', name: `field_${n}`, label: 'Label', 'input-type': 'text', required: false }) },
  { type: 'TextArea', label: 'Text area', icon: 'bi-textarea-t', group: 'Input', make: n => ({ type: 'TextArea', name: `text_${n}`, label: 'Label', required: false }) },
  { type: 'DatePicker', label: 'Date picker', icon: 'bi-calendar-event', group: 'Input', make: n => ({ type: 'DatePicker', name: `date_${n}`, label: 'Date', required: false }) },
  { type: 'CheckboxGroup', label: 'Checkbox group', icon: 'bi-ui-checks', group: 'Selection', make: n => ({ type: 'CheckboxGroup', name: `choices_${n}`, label: 'Choose', required: false, 'data-source': [{ id: '1', title: 'Option 1' }, { id: '2', title: 'Option 2' }] }) },
  { type: 'RadioButtonsGroup', label: 'Radio buttons', icon: 'bi-ui-radios', group: 'Selection', make: n => ({ type: 'RadioButtonsGroup', name: `choice_${n}`, label: 'Choose one', required: false, 'data-source': [{ id: '1', title: 'Option 1' }, { id: '2', title: 'Option 2' }] }) },
  { type: 'Dropdown', label: 'Dropdown', icon: 'bi-menu-button-wide', group: 'Selection', make: n => ({ type: 'Dropdown', name: `select_${n}`, label: 'Select', required: false, 'data-source': [{ id: '1', title: 'Option 1' }, { id: '2', title: 'Option 2' }] }) },
  { type: 'OptIn', label: 'Opt-in checkbox', icon: 'bi-check2-square', group: 'Selection', make: n => ({ type: 'OptIn', name: `opt_in_${n}`, label: 'I agree', required: false }) },
  { type: 'Image', label: 'Image', icon: 'bi-image', group: 'Media', make: () => ({ type: 'Image', src: '', height: 120, 'scale-type': 'contain' }) },
  { type: 'EmbeddedLink', label: 'Link', icon: 'bi-link-45deg', group: 'Action', make: () => ({ type: 'EmbeddedLink', text: 'Read more', 'on-click-action': { name: 'navigate', next: { type: 'screen', name: '' }, payload: {} } }) },
  { type: 'Footer', label: 'Footer button', icon: 'bi-box-arrow-in-right', group: 'Action', make: () => ({ type: 'Footer', label: 'Continue', 'on-click-action': { name: 'complete', payload: {} } }) },
];

/** Components that collect a value (the name goes into ${form.<name>}). */
export const INPUT_TYPES = new Set(['TextInput', 'TextArea', 'CheckboxGroup', 'RadioButtonsGroup', 'Dropdown', 'DatePicker', 'CalendarPicker', 'OptIn', 'ChipsSelector', 'PhotoPicker', 'DocumentPicker']);

// ------------------------------------------------------------------ JSON text helpers

export interface JsonParseResult { value: unknown; error: { message: string; line: number; column: number } | null; lines: Map<string, number> }

/**
 * Parses JSON text and records the line of every JSON pointer ("/screens/0/layout/children/2" -> 41), so errors that
 * name a path (ours and Meta's) can point at a line. Syntax errors come back with their line and column.
 */
export function parseJsonWithLines(text: string): JsonParseResult {
  const lines = new Map<string, number>();
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const fail = (message: string): never => { throw { message, line, column: i - lineStart + 1 }; };
  const ws = () => {
    while (i < text.length) {
      const c = text[i];
      if (c === '\n') { line++; i++; lineStart = i; } else if (c === ' ' || c === '\t' || c === '\r') { i++; } else { break; }
    }
  };
  const str = (): string => {
    if (text[i] !== '"') fail('Expected a string');
    let out = '';
    i++;
    while (i < text.length) {
      const c = text[i];
      if (c === '"') { i++; return out; }
      if (c === '\n') fail('Unterminated string');
      if (c === '\\') {
        const n = text[i + 1];
        const map: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (n === 'u') { out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16)); i += 6; continue; }
        if (!(n in map)) fail('Bad escape in string');
        out += map[n]; i += 2; continue;
      }
      out += c; i++;
    }
    return fail('Unterminated string');
  };
  const value = (path: string): unknown => {
    ws();
    lines.set(path, line);
    const c = text[i];
    if (c === '{') {
      i++; const obj: Record<string, unknown> = {}; ws();
      if (text[i] === '}') { i++; return obj; }
      for (;;) {
        ws(); const keyLine = line; const key = str(); ws();
        if (text[i] !== ':') fail(`Expected ':' after "${key}"`);
        i++;
        const child = `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
        obj[key] = value(child);
        lines.set(child, keyLine);
        ws();
        if (text[i] === ',') { i++; ws(); if (text[i] === '}') fail('Trailing comma'); continue; }
        if (text[i] === '}') { i++; return obj; }
        fail("Expected ',' or '}'");
      }
    }
    if (c === '[') {
      i++; const arr: unknown[] = []; ws();
      if (text[i] === ']') { i++; return arr; }
      for (let k = 0; ; k++) {
        arr.push(value(`${path}/${k}`)); ws();
        if (text[i] === ',') { i++; ws(); if (text[i] === ']') fail('Trailing comma'); continue; }
        if (text[i] === ']') { i++; return arr; }
        fail("Expected ',' or ']'");
      }
    }
    if (c === '"') return str();
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
    if (m) { i += m[0].length; return Number(m[0]); }
    for (const [word, v] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, i)) { i += word.length; return v; }
    }
    return fail(i >= text.length ? 'Unexpected end of JSON' : `Unexpected character '${c}'`);
  };

  try {
    const v = value('');
    ws();
    if (i < text.length) fail('Unexpected text after the JSON');
    return { value: v, error: null, lines };
  } catch (e: any) {
    return { value: null, error: { message: e?.message ?? 'Invalid JSON', line: e?.line ?? 1, column: e?.column ?? 1 }, lines };
  }
}

/** The line of a JSON pointer, walking up to the nearest known parent. */
export function lineOfPath(lines: Map<string, number>, path: string): number | null {
  let p = path;
  while (p !== '' && !lines.has(p)) p = p.slice(0, p.lastIndexOf('/'));
  return lines.get(p) ?? (p === '' ? 1 : null);
}

export const formatJson = (value: unknown): string => JSON.stringify(value, null, 2);

/** HTML of the JSON text with token classes (keys, strings, numbers, literals). Input is escaped first. */
export function highlightJson(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/("(?:\\.|[^"\\\n])*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g,
    (_m, s: string | undefined, colon: string | undefined, lit: string | undefined, num: string | undefined) => {
      if (s) return colon ? `<span class="k">${s}</span>${colon}` : `<span class="s">${s}</span>`;
      if (lit) return `<span class="l">${lit}</span>`;
      return `<span class="n">${num}</span>`;
    });
}

/** Every action in the Flow (for the "Actions" tab): where it is and where it goes. */
export function listActions(doc: FlowDoc | null): { screen: string; component: string; action: string; target: string }[] {
  const out: { screen: string; component: string; action: string; target: string }[] = [];
  const walk = (screen: string, items: FlowComponent[] = []) => {
    for (const c of items) {
      for (const key of ['on-click-action', 'on-select-action', 'on-unselect-action']) {
        const a = c[key] as FlowAction | undefined;
        if (a?.name) {
          const target = a.name === 'navigate' ? `→ ${a.next?.name ?? '?'}` : a.name === 'open_url' ? (a.url ?? '') : Object.keys(a.payload ?? {}).join(', ') || '—';
          out.push({ screen, component: `${c.type}${c.label ? ` “${c.label}”` : c.text ? ` “${String(c.text).slice(0, 30)}”` : ''}`, action: a.name, target });
        }
      }
      walk(screen, c.children);
      walk(screen, c['then'] as FlowComponent[] | undefined);
      walk(screen, c['else'] as FlowComponent[] | undefined);
    }
  };
  for (const s of doc?.screens ?? []) walk(s.id, s.layout?.children);
  return out;
}

export function isFlowDoc(v: unknown): v is FlowDoc {
  return !!v && typeof v === 'object' && Array.isArray((v as FlowDoc).screens);
}
