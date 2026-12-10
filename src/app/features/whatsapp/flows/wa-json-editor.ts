import { Component, ElementRef, computed, effect, input, output, signal, viewChild } from '@angular/core';
import { highlightJson } from './flows.models';

/**
 * A small code editor for Flow JSON (no third-party editor): a transparent <textarea> over a highlighted <pre>, a
 * line-number gutter that marks error lines, Tab / Shift+Tab indentation and auto-indent on Enter. The parent owns the
 * text (`value` in, `valueChange` out).
 */
@Component({
  selector: 'app-wa-json-editor',
  standalone: true,
  template: `
    <div class="ed" [class.readonly]="readonly()">
      <div class="gutter" #gutter aria-hidden="true">
        @for (n of lineNumbers(); track n) {
          <div class="ln" [class.err]="errorLines().has(n)" [class.focus]="n === focusLine()" [title]="errorLines().get(n) ?? ''">{{ n }}</div>
        }
      </div>
      <div class="code">
        <pre class="hl" #pre aria-hidden="true"><code [innerHTML]="html()"></code></pre>
        <div class="marks" #marks aria-hidden="true">
          @for (m of markTops(); track m.line) { <div class="mark" [class.focus]="m.line === focusLine()" [style.top.px]="m.top"></div> }
        </div>
        <textarea #area class="area" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off"
          [attr.aria-label]="label()" [readOnly]="readonly()" [value]="value()"
          (input)="onInput($event)" (keydown)="onKey($event)" (scroll)="sync()"></textarea>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; min-height: 0; height: 100%; }
    .ed { --lh: 19px; --pad: 10px; display: flex; height: 100%; min-height: 0; border-radius: 0 0 12px 12px; overflow: hidden;
      background: var(--app-surface-solid); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
    .gutter { flex: none; width: 46px; padding: var(--pad) 0; overflow: hidden; background: var(--border-soft, #f3f5f4); color: var(--text-muted);
      text-align: right; user-select: none; border-right: 1px solid var(--card-border); }
    .ln { height: var(--lh); line-height: var(--lh); padding-right: 8px; font-size: 11px; }
    .ln.err { color: #fff; background: #d64545; font-weight: 700; cursor: help; }
    .ln.focus:not(.err) { color: var(--text-dark); font-weight: 700; }
    .code { position: relative; flex: 1; min-width: 0; }
    .hl, .area { position: absolute; inset: 0; margin: 0; padding: var(--pad) 12px; border: 0; line-height: var(--lh); font: inherit;
      white-space: pre; tab-size: 2; overflow: auto; }
    .hl { pointer-events: none; color: var(--text-dark); overflow: hidden; }
    .area { resize: none; background: transparent; color: transparent; caret-color: var(--text-dark); outline: none; z-index: 2; }
    .area::selection { background: color-mix(in srgb, #128c7e 30%, transparent); color: transparent; }
    .marks { position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 1; }
    .mark { position: absolute; left: 0; right: 0; height: var(--lh); background: color-mix(in srgb, #d64545 12%, transparent); border-left: 3px solid #d64545; }
    .mark.focus { background: color-mix(in srgb, #d64545 22%, transparent); }
    .readonly .area { caret-color: transparent; }
    :host ::ng-deep .hl .k { color: #7a3e9d; }
    :host ::ng-deep .hl .s { color: #0b7a4b; }
    :host ::ng-deep .hl .n { color: #b35c00; }
    :host ::ng-deep .hl .l { color: #2456b8; font-weight: 600; }
    :host-context(.dark-theme) ::ng-deep .hl .k { color: #d0a3ff; }
    :host-context(.dark-theme) ::ng-deep .hl .s { color: #7fd8a8; }
  `],
})
export class WaJsonEditor {
  readonly value = input.required<string>();
  readonly errors = input<{ line: number; message: string }[]>([]);
  readonly readonly = input(false);
  readonly label = input('Flow JSON');
  readonly valueChange = output<string>();

  private readonly area = viewChild.required<ElementRef<HTMLTextAreaElement>>('area');
  private readonly pre = viewChild.required<ElementRef<HTMLPreElement>>('pre');
  private readonly gutter = viewChild.required<ElementRef<HTMLDivElement>>('gutter');
  private readonly marks = viewChild.required<ElementRef<HTMLDivElement>>('marks');

  readonly focusLine = signal<number | null>(null);
  private readonly lineHeight = 19;

  readonly lineNumbers = computed(() => Array.from({ length: this.value().split('\n').length }, (_, i) => i + 1));
  // a trailing newline keeps the <pre> as tall as the textarea's last empty line
  readonly html = computed(() => highlightJson(this.value()) + '\n');
  readonly errorLines = computed(() => {
    const m = new Map<number, string>();
    for (const e of this.errors()) m.set(e.line, m.has(e.line) ? `${m.get(e.line)}\n${e.message}` : e.message);
    return m;
  });
  readonly markTops = computed(() => [...this.errorLines().keys()].map(line => ({ line, top: 10 + (line - 1) * this.lineHeight })));

  constructor() {
    // keep the overlay aligned when the text changes from outside (visual builder, format, import)
    effect(() => { this.value(); queueMicrotask(() => this.sync()); });
  }

  onInput(e: Event): void {
    this.valueChange.emit((e.target as HTMLTextAreaElement).value);
  }

  sync(): void {
    const a = this.area().nativeElement;
    this.pre().nativeElement.scrollTop = a.scrollTop;
    this.pre().nativeElement.scrollLeft = a.scrollLeft;
    this.gutter().nativeElement.scrollTop = a.scrollTop;
    this.marks().nativeElement.scrollTop = a.scrollTop;
  }

  /** Scrolls to a line and puts the caret on it (clicking an error in the errors tab). */
  goToLine(line: number): void {
    const a = this.area().nativeElement;
    const lines = a.value.split('\n');
    const pos = lines.slice(0, Math.max(0, line - 1)).reduce((n, l) => n + l.length + 1, 0);
    a.focus();
    a.setSelectionRange(pos, pos + (lines[line - 1]?.length ?? 0));
    a.scrollTop = Math.max(0, (line - 4) * this.lineHeight);
    this.focusLine.set(line);
    this.sync();
  }

  onKey(e: KeyboardEvent): void {
    if (this.readonly()) return;
    const a = this.area().nativeElement;
    const { selectionStart: s, selectionEnd: end, value } = a;

    if (e.key === 'Tab') {
      e.preventDefault();
      const lineStart = value.lastIndexOf('\n', s - 1) + 1;
      if (s === end && !e.shiftKey) {
        this.replace(s, end, '  ', s + 2);
        return;
      }
      // indent / outdent every selected line
      const block = value.slice(lineStart, end);
      const changed = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
      this.replace(lineStart, end, changed, lineStart + changed.length, lineStart);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const lineStart = value.lastIndexOf('\n', s - 1) + 1;
      const indent = /^\s*/.exec(value.slice(lineStart, s))?.[0] ?? '';
      const before = value[s - 1];
      const after = value[end];
      if ((before === '{' && after === '}') || (before === '[' && after === ']')) {
        const inner = `\n${indent}  `;
        this.replace(s, end, `${inner}\n${indent}`, s + inner.length);
      } else {
        const extra = before === '{' || before === '[' ? '  ' : '';
        this.replace(s, end, `\n${indent}${extra}`, s + 1 + indent.length + extra.length);
      }
      return;
    }

    const pairs: Record<string, string> = { '{': '}', '[': ']', '"': '"' };
    if (pairs[e.key] && s === end && !(e.key === '"' && value[s] === '"')) {
      e.preventDefault();
      this.replace(s, end, e.key + pairs[e.key], s + 1);
      return;
    }
    if ((e.key === '}' || e.key === ']' || e.key === '"') && s === end && value[s] === e.key) {
      e.preventDefault();
      a.setSelectionRange(s + 1, s + 1);
    }
  }

  /** Edits through execCommand when possible so the browser's undo history keeps working. */
  private replace(from: number, to: number, text: string, caret: number, selectFrom?: number): void {
    const a = this.area().nativeElement;
    a.setSelectionRange(from, to);
    const done = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
    if (!done) {
      a.setRangeText(text, from, to, 'end');
    }
    a.setSelectionRange(selectFrom ?? caret, caret);
    this.valueChange.emit(a.value);
  }
}
