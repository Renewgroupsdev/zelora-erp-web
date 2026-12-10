import { JsonPipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FlowAction, FlowComponent, FlowDoc, FlowScreen, INPUT_TYPES } from './flows.models';

type FormValue = string | boolean | string[] | null;

/**
 * WhatsApp-style phone that runs the Flow JSON itself: every screen, input, selection and button is drawn from the
 * definition. Required fields and input types (email, number, phone, min / max chars) are checked the way WhatsApp
 * does, so the Footer stays disabled until the screen is complete. navigate moves between screens (with Back),
 * complete shows the payload WhatsApp would send back, data_exchange is described (it needs the live endpoint).
 */
@Component({
  selector: 'app-wa-flow-preview',
  standalone: true,
  imports: [FormsModule, JsonPipe, NgTemplateOutlet],
  template: `
    <div class="phone" role="region" aria-label="WhatsApp Flow preview">
      <div class="notch"></div>
      <div class="sheet">
        <header class="bar">
          @if (stack().length > 1) {
            <button type="button" class="icon" (click)="back()" aria-label="Back"><i class="bi bi-arrow-left"></i></button>
          } @else {
            <button type="button" class="icon" (click)="restart()" aria-label="Close"><i class="bi bi-x-lg"></i></button>
          }
          <strong>{{ screen()?.title ?? screen()?.id ?? 'Flow' }}</strong>
          <span class="icon"><i class="bi bi-three-dots-vertical"></i></span>
        </header>

        @if (completed(); as done) {
          <div class="body done">
            <div class="tick"><i class="bi bi-check2-circle"></i></div>
            <h4>Flow completed</h4>
            <p>WhatsApp closes the form and sends this response to your number (nfm_reply):</p>
            <pre class="payload">{{ done | json }}</pre>
            <button type="button" class="restart" (click)="restart()"><i class="bi bi-arrow-counterclockwise"></i> Run again</button>
          </div>
        } @else if (!screen()) {
          <div class="body empty"><i class="bi bi-phone"></i><p>{{ doc() ? 'This Flow has no screens.' : 'Fix the JSON to see the preview.' }}</p></div>
        } @else {
          <div class="body">
            @for (c of screen()!.layout.children; track $index) {
              <ng-container [ngTemplateOutlet]="node" [ngTemplateOutletContext]="{ $implicit: c }" />
            }
            @if (notice()) { <div class="notice"><i class="bi bi-info-circle"></i> {{ notice() }}</div> }
          </div>
          @if (footer(); as f) {
            <footer class="foot">
              <button type="button" class="cta" [disabled]="!screenValid()" (click)="run(f['on-click-action'])">{{ f.label }}</button>
              <small>Managed by the business. <span class="lnk">Learn more</span></small>
            </footer>
          }
        }
      </div>
    </div>

    <ng-template #node let-c>
      @if (visible(c)) {
        @switch (c.type) {
          @case ('TextHeading') { <h3 class="t-h">{{ txt(c.text) }}</h3> }
          @case ('TextSubheading') { <h4 class="t-sh">{{ txt(c.text) }}</h4> }
          @case ('TextBody') { <p class="t-b" [class.bold]="c['font-weight'] === 'bold'" [class.strike]="c.strikethrough">{{ txt(c.text) }}</p> }
          @case ('RichText') { <p class="t-b">{{ txt(c.text) }}</p> }
          @case ('TextCaption') { <p class="t-c">{{ txt(c.text) }}</p> }
          @case ('TextInput') {
            <label class="fld" [class.bad]="showError(c)">
              <input [type]="htmlInputType(c)" [placeholder]="txt(c.label) + (c.required ? '' : ' (optional)')" [ngModel]="form()[c.name] ?? ''" (ngModelChange)="set(c.name, $event)" (blur)="touch(c.name)" />
              @if (showError(c)) { <small>{{ fieldError(c) }}</small> } @else if (c['helper-text']) { <small class="help">{{ txt(c['helper-text']) }}</small> }
            </label>
          }
          @case ('TextArea') {
            <label class="fld" [class.bad]="showError(c)">
              <textarea rows="3" [placeholder]="txt(c.label) + (c.required ? '' : ' (optional)')" [ngModel]="form()[c.name] ?? ''" (ngModelChange)="set(c.name, $event)" (blur)="touch(c.name)"></textarea>
              @if (showError(c)) { <small>{{ fieldError(c) }}</small> }
            </label>
          }
          @case ('DatePicker') {
            <label class="fld" [class.bad]="showError(c)"><span class="cap">{{ txt(c.label) }}</span>
              <input type="date" [ngModel]="form()[c.name] ?? ''" (ngModelChange)="set(c.name, $event)" (blur)="touch(c.name)" />
            </label>
          }
          @case ('CalendarPicker') {
            <label class="fld"><span class="cap">{{ txt(c.label) }}</span><input type="date" [ngModel]="form()[c.name] ?? ''" (ngModelChange)="set(c.name, $event)" /></label>
          }
          @case ('Dropdown') {
            <label class="fld" [class.bad]="showError(c)"><span class="cap">{{ txt(c.label) }}{{ c.required ? '' : ' (optional)' }}</span>
              <select [ngModel]="form()[c.name] ?? ''" (ngModelChange)="set(c.name, $event)">
                <option value="" disabled>Select</option>
                @for (o of options(c); track o.id) { <option [value]="o.id">{{ o.title }}</option> }
              </select>
            </label>
          }
          @case ('RadioButtonsGroup') {
            <fieldset class="grp"><legend>{{ txt(c.label) }}{{ c.required ? '' : ' (optional)' }}</legend>
              @for (o of options(c); track o.id) {
                <label class="opt"><span><b>{{ o.title }}</b>@if (o.description) { <small>{{ o.description }}</small> }</span>
                  <input type="radio" [name]="screenId() + c.name" [checked]="form()[c.name] === o.id" (change)="set(c.name, o.id)" /></label>
              }
            </fieldset>
          }
          @case ('CheckboxGroup') {
            <fieldset class="grp"><legend>{{ txt(c.label) }}{{ c.required ? '' : ' (optional)' }}</legend>
              @for (o of options(c); track o.id) {
                <label class="opt"><span><b>{{ o.title }}</b>@if (o.description) { <small>{{ o.description }}</small> }</span>
                  <input type="checkbox" [checked]="checked(c.name, o.id)" (change)="toggle(c.name, o.id)" /></label>
              }
            </fieldset>
          }
          @case ('ChipsSelector') {
            <fieldset class="grp"><legend>{{ txt(c.label) }}</legend>
              <div class="chips">@for (o of options(c); track o.id) { <button type="button" class="chip" [class.on]="checked(c.name, o.id)" (click)="toggle(c.name, o.id)">{{ o.title }}</button> }</div>
            </fieldset>
          }
          @case ('OptIn') {
            <label class="optin">
              <input type="checkbox" [checked]="form()[c.name] === true" (change)="set(c.name, $any($event.target).checked)" />
              <span>{{ txt(c.label) }}
                @if (c['on-click-action']) { <button type="button" class="lnk" (click)="run(c['on-click-action'])">Read more</button> }
              </span>
            </label>
          }
          @case ('EmbeddedLink') { <button type="button" class="lnk block" (click)="run(c['on-click-action'])">{{ txt(c.text) }}</button> }
          @case ('Image') {
            @if (imageSrc(c); as src) { <img class="img" [src]="src" [alt]="c['alt-text'] ?? ''" [style.height.px]="c.height ?? null" [style.object-fit]="c['scale-type'] === 'cover' ? 'cover' : 'contain'" /> }
            @else { <div class="img ph"><i class="bi bi-image"></i> Image (base64 src)</div> }
          }
          @case ('PhotoPicker') { <div class="pick"><i class="bi bi-camera"></i> {{ txt(c.label) }}</div> }
          @case ('DocumentPicker') { <div class="pick"><i class="bi bi-file-earmark-arrow-up"></i> {{ txt(c.label) }}</div> }
          @case ('NavigationList') { <div class="pick"><i class="bi bi-list-ul"></i> {{ txt(c.label ?? c.name) }}</div> }
          @case ('Form') { @for (k of c.children ?? []; track $index) { <ng-container [ngTemplateOutlet]="node" [ngTemplateOutletContext]="{ $implicit: k }" /> } }
          @case ('If') { @for (k of ifBranch(c); track $index) { <ng-container [ngTemplateOutlet]="node" [ngTemplateOutletContext]="{ $implicit: k }" /> } }
          @case ('Footer') { }
          @default { <div class="unknown">{{ c.type }}</div> }
        }
      }
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .phone { position: relative; width: 300px; max-width: 100%; height: 600px; margin: 0 auto; padding: 12px; border-radius: 36px;
      background: #1f2a2a; box-shadow: 0 20px 40px -18px rgba(0,0,0,.45); }
    .notch { position: absolute; top: 12px; left: 50%; width: 90px; height: 18px; transform: translateX(-50%); border-radius: 0 0 12px 12px; background: #1f2a2a; z-index: 2; }
    .sheet { display: flex; flex-direction: column; height: 100%; border-radius: 26px; overflow: hidden; background: #fff; color: #111b21;
      font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
    .bar { display: flex; align-items: center; gap: 8px; padding: 26px 10px 10px; border-bottom: 1px solid #e9edef;
      strong { flex: 1; text-align: center; font-size: 14px; } }
    .icon { display: grid; place-items: center; width: 28px; height: 28px; border: 0; background: none; color: #54656f; font-size: 15px; cursor: pointer; border-radius: 50%; }
    button.icon:hover { background: #f0f2f5; }
    .body { flex: 1; overflow-y: auto; padding: 14px 14px 18px; display: flex; flex-direction: column; gap: 12px; }
    .body.empty, .body.done { align-items: center; justify-content: center; text-align: center; color: #667781; i { font-size: 34px; } }
    .t-h { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.3; }
    .t-sh { margin: 0; font-size: 15px; font-weight: 700; }
    .t-b { margin: 0; font-size: 13.5px; line-height: 1.45; white-space: pre-line; &.bold { font-weight: 700; } &.strike { text-decoration: line-through; } }
    .t-c { margin: 0; font-size: 12px; color: #667781; }
    .fld { display: flex; flex-direction: column; gap: 4px;
      input, textarea, select { width: 100%; padding: 12px 12px; border: 1px solid #d1d7db; border-radius: 8px; font: inherit; font-size: 13.5px; background: #fff; color: #111b21; }
      input:focus, textarea:focus, select:focus { outline: none; border-color: #008069; box-shadow: 0 0 0 1px #008069; }
      small { color: #d64545; font-size: 11.5px; } small.help { color: #667781; }
      &.bad input, &.bad textarea, &.bad select { border-color: #d64545; } }
    .cap { font-size: 12px; color: #667781; }
    .grp { margin: 0; padding: 0; border: 0; display: flex; flex-direction: column;
      legend { padding: 0 0 6px; font-size: 13px; font-weight: 600; } }
    .opt { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 2px; border-bottom: 1px solid #f0f2f5; font-size: 13.5px; cursor: pointer;
      span { display: flex; flex-direction: column; } small { color: #667781; font-size: 12px; } b { font-weight: 500; }
      input { width: 18px; height: 18px; accent-color: #008069; } }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { padding: 6px 12px; border: 1px solid #d1d7db; border-radius: 999px; background: #fff; font-size: 12.5px; cursor: pointer; &.on { background: #d9fdd3; border-color: #008069; } }
    .optin { display: flex; gap: 10px; align-items: flex-start; font-size: 12.5px; color: #3b4a54; line-height: 1.45; cursor: pointer;
      input { width: 17px; height: 17px; margin: 1px 0 0; accent-color: #008069; flex: none; } }
    .lnk { padding: 0; border: 0; background: none; color: #008069; font: inherit; cursor: pointer; &:hover { text-decoration: underline; } &.block { align-self: flex-start; font-size: 13.5px; } }
    .img { width: 100%; border-radius: 8px; max-height: 220px; }
    .img.ph, .pick, .unknown { display: flex; align-items: center; gap: 8px; padding: 14px; border: 1px dashed #d1d7db; border-radius: 8px; color: #667781; font-size: 12.5px; }
    .notice { padding: 8px 10px; border-radius: 8px; background: #fff7e0; color: #8a5300; font-size: 12px; }
    .foot { padding: 10px 14px 14px; border-top: 1px solid #e9edef; display: flex; flex-direction: column; align-items: center; gap: 6px;
      small { color: #667781; font-size: 11px; } }
    .cta { width: 100%; min-height: 40px; border: 0; border-radius: 999px; background: #008069; color: #fff; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
      &:disabled { background: #e9edef; color: #8696a0; cursor: not-allowed; } }
    .tick { color: #008069; i { font-size: 44px; } }
    .done h4 { margin: 4px 0; color: #111b21; }
    .done p { margin: 0; font-size: 12.5px; }
    .payload { width: 100%; max-height: 220px; overflow: auto; margin: 6px 0; padding: 10px; border-radius: 8px; background: #f0f2f5; color: #111b21; text-align: left; font-size: 11.5px; }
    .restart { display: inline-flex; gap: 6px; align-items: center; padding: 8px 14px; border: 1px solid #d1d7db; border-radius: 999px; background: #fff; cursor: pointer; font: inherit; font-size: 13px; }
  `],
})
export class WaFlowPreview {
  readonly doc = input<FlowDoc | null>(null);
  /** The screen picked in the toolbar's screen selector. */
  readonly startScreen = input<string | null>(null);
  /** Bumped by the builder's Run button: the preview starts over from the first screen. */
  readonly restartToken = input(0);
  readonly screenChange = output<string>();

  readonly stack = signal<string[]>([]);
  readonly form = signal<Record<string, FormValue>>({});
  readonly touched = signal<Set<string>>(new Set());
  readonly attempted = signal(false);
  readonly completed = signal<Record<string, unknown> | null>(null);
  readonly notice = signal<string | null>(null);

  readonly screenId = computed(() => this.stack().at(-1) ?? null);
  readonly screen = computed<FlowScreen | null>(() => this.doc()?.screens?.find(s => s.id === this.screenId()) ?? null);
  readonly footer = computed(() => this.findFooter(this.screen()?.layout?.children ?? []));
  /** The value-collecting components of the current screen (Form / If children included). */
  readonly inputs = computed(() => this.collectInputs(this.screen()?.layout?.children ?? []));
  readonly screenValid = computed(() => this.inputs().every(c => this.fieldError(c) === null));

  constructor() {
    effect(() => {
      if (this.restartToken()) untracked(() => this.restart());
    });
    effect(() => {
      const doc = this.doc();
      const start = this.startScreen();
      untracked(() => {
        const ids = doc?.screens?.map(s => s.id) ?? [];
        const wanted = start && ids.includes(start) ? start : ids[0] ?? null;
        if (wanted !== this.screenId() || !ids.includes(this.screenId() ?? '')) {
          this.stack.set(wanted ? [wanted] : []);
          this.completed.set(null);
          this.notice.set(null);
        }
      });
    });
  }

  restart(): void {
    const first = this.startScreen() ?? this.doc()?.screens?.[0]?.id ?? null;
    this.stack.set(first ? [first] : []);
    this.form.set({});
    this.touched.set(new Set());
    this.attempted.set(false);
    this.completed.set(null);
    this.notice.set(null);
  }

  back(): void {
    this.stack.update(s => (s.length > 1 ? s.slice(0, -1) : s));
    this.notice.set(null);
    this.screenChange.emit(this.screenId() ?? '');
  }

  set(name: string | undefined, value: FormValue): void {
    if (!name) return;
    this.form.update(f => ({ ...f, [name]: value }));
  }

  touch(name: string | undefined): void {
    if (name) this.touched.update(t => new Set(t).add(name));
  }

  toggle(name: string | undefined, id: string): void {
    if (!name) return;
    const current = Array.isArray(this.form()[name]) ? (this.form()[name] as string[]) : [];
    this.set(name, current.includes(id) ? current.filter(x => x !== id) : [...current, id]);
  }

  checked(name: string | undefined, id: string): boolean {
    const v = name ? this.form()[name] : null;
    return Array.isArray(v) && v.includes(id);
  }

  run(action: FlowAction | undefined): void {
    if (!action) return;
    this.notice.set(null);
    const footerAction = action === this.footer()?.['on-click-action'];
    if (footerAction && !this.screenValid()) {
      this.attempted.set(true);
      return;
    }
    switch (action.name) {
      case 'navigate': {
        const next = action.next?.name;
        if (next && this.doc()?.screens?.some(s => s.id === next)) {
          this.stack.update(s => [...s, next]);
          this.screenChange.emit(next);
        } else {
          this.notice.set(`navigate goes to "${next ?? '?'}", which is not a screen of this Flow.`);
        }
        break;
      }
      case 'complete':
        this.completed.set(this.resolve(action.payload ?? {}) as Record<string, unknown>);
        break;
      case 'data_exchange': {
        const payload = this.resolve(action.payload ?? {}) as Record<string, unknown>;
        const next = typeof payload['next_screen'] === 'string' ? (payload['next_screen'] as string) : null;
        if (next && this.doc()?.screens?.some(s => s.id === next)) {
          this.stack.update(s => [...s, next]);
          this.screenChange.emit(next);
        } else {
          this.notice.set('data_exchange sends this screen to your endpoint; the endpoint decides the next screen. Test it with a real send.');
        }
        break;
      }
      case 'open_url':
        this.notice.set(`Opens ${action.url ?? 'a link'} in the browser.`);
        break;
      default:
        this.notice.set(`${action.name} updates the screen's data.`);
    }
  }

  // ------------------------------------------------------------------ validation (as WhatsApp does it)

  fieldError(c: FlowComponent): string | null {
    const v = c.name ? this.form()[c.name] : null;
    const empty = v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length);
    if (c.required === true && empty) return c.type === 'OptIn' ? 'Required' : 'This field is required';
    if (empty || typeof v !== 'string') return null;
    if (c.type === 'TextInput') {
      const type = c['input-type'] ?? 'text';
      if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Enter a valid email';
      if (type === 'number' && Number.isNaN(Number(v))) return 'Enter a number';
      if (type === 'phone' && !/^\+?[\d\s-]{6,20}$/.test(v)) return 'Enter a valid phone number';
      if (type === 'passcode' && !/^\d+$/.test(v)) return 'Digits only';
    }
    if (typeof c['min-chars'] === 'number' && v.length < c['min-chars']) return `At least ${c['min-chars']} characters`;
    if (typeof c['max-chars'] === 'number' && v.length > c['max-chars']) return `At most ${c['max-chars']} characters`;
    return null;
  }

  showError(c: FlowComponent): boolean {
    return !!c.name && (this.attempted() || this.touched().has(c.name)) && this.fieldError(c) !== null;
  }

  htmlInputType(c: FlowComponent): string {
    return ({ email: 'email', number: 'number', password: 'password', passcode: 'password', phone: 'tel' } as Record<string, string>)[String(c['input-type'] ?? '')] ?? 'text';
  }

  // ------------------------------------------------------------------ rendering helpers

  /** "${data.x}" / "${form.x}" placeholders: form values, else the screen's __example__ data. */
  txt(v: unknown): string {
    const s = Array.isArray(v) ? v.join('\n') : String(v ?? '');
    return s.replace(/\$\{(form|data)\.([\w.]+)\}/g, (_m, src: string, key: string) => {
      const value = src === 'form' ? this.form()[key] : this.exampleData()[key];
      return value === undefined || value === null ? '' : String(value);
    });
  }

  options(c: FlowComponent): { id: string; title: string; description?: string }[] {
    const ds = c['data-source'];
    if (Array.isArray(ds)) return ds;
    if (typeof ds === 'string') {
      const key = /\$\{data\.(\w+)\}/.exec(ds)?.[1];
      const example = key ? this.exampleData()[key] : null;
      return Array.isArray(example) ? (example as { id: string; title: string }[]) : [];
    }
    return [];
  }

  visible(c: FlowComponent): boolean {
    const v = c.visible;
    if (v === undefined || v === true) return true;
    if (v === false) return false;
    const m = /^\$\{form\.(\w+)\}$/.exec(String(v));
    return m ? !!this.form()[m[1]] : true;
  }

  ifBranch(c: FlowComponent): FlowComponent[] {
    const cond = String(c['condition'] ?? '');
    const m = /\$\{form\.(\w+)\}/.exec(cond);
    const truthy = m ? !!this.form()[m[1]] : true;
    return ((truthy ? c['then'] : c['else']) as FlowComponent[] | undefined) ?? [];
  }

  imageSrc(c: FlowComponent): string | null {
    const src = typeof c.src === 'string' ? c.src.trim() : '';
    if (!src || src.startsWith('${')) return null;
    return src.startsWith('data:') ? src : `data:image/png;base64,${src}`;
  }

  private exampleData(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, spec] of Object.entries(this.screen()?.data ?? {})) {
      if (spec && typeof spec === 'object' && '__example__' in (spec as object)) out[k] = (spec as { __example__: unknown }).__example__;
    }
    return out;
  }

  private resolve(value: unknown): unknown {
    if (typeof value === 'string') {
      const whole = /^\$\{(form|data)\.(\w+)\}$/.exec(value);
      if (whole) {
        const v = whole[1] === 'form' ? this.form()[whole[2]] : this.exampleData()[whole[2]];
        return v === undefined ? null : v;
      }
      return this.txt(value);
    }
    if (Array.isArray(value)) return value.map(v => this.resolve(v));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.resolve(v)]));
    return value;
  }

  private findFooter(items: FlowComponent[]): FlowComponent | null {
    for (const c of items) {
      if (c.type === 'Footer') return c;
      const inner = this.findFooter([...(c.children ?? []), ...this.ifBranchSafe(c)]);
      if (inner) return inner;
    }
    return null;
  }

  private ifBranchSafe(c: FlowComponent): FlowComponent[] {
    return c.type === 'If' ? this.ifBranch(c) : [];
  }

  private collectInputs(items: FlowComponent[]): FlowComponent[] {
    return items.flatMap(c => [
      ...(INPUT_TYPES.has(c.type) && this.visible(c) ? [c] : []),
      ...this.collectInputs([...(c.children ?? []), ...this.ifBranchSafe(c)]),
    ]);
  }
}
