import { signal } from '@angular/core';

/**
 * Turns one scanned value (hardware barcode scanner, camera barcode or QR code) into a product code and / or batch no,
 * and finds the matching rows of a form.
 *
 * Accepted values (upper / lower case does not matter):
 *   PRD-0002                         product code (the barcode printed for a product)
 *   B-2026-0007-01                   batch no
 *   PRD-0002-B-2026-0007-01          product code + batch no (reference label: "<barcode>-<batchno>"; also ~ | / or space)
 *   {"code":"PRD-0002","batch":"B-2026-0007-01"}         QR code holding JSON (productCode / batchNo also accepted)
 *   https://.../scan?code=PRD-0002&batch=B-2026-0007-01  QR code holding a link (product_code / batch_no also accepted)
 */

export interface ParsedScan {
  /** The whole value, trimmed and upper-cased. */
  text: string;
  /** Product code when the value says which part is the code (JSON / link QR codes). */
  code: string | null;
  /** Batch no when the value says which part is the batch (JSON / link QR codes). */
  batch: string | null;
}

export type ScanMatchKind = 'batch' | 'code';

export interface ScanMatch<T> {
  /** 'batch' = one exact batch row; 'code' = every row of the product. */
  kind: ScanMatchKind;
  items: T[];
}

/** Shown in the scan bar / camera window after each scan. */
export interface ScanOutcome {
  ok: boolean;
  message: string;
}

export type ScanHandler = (value: string) => ScanOutcome | Promise<ScanOutcome>;

const SEPARATORS = ['-', '~', '|', '/', ' ', '_'];
const CODE_KEYS = ['code', 'productcode', 'product_code', 'barcode', 'sku'];
const BATCH_KEYS = ['batch', 'batchno', 'batch_no'];

const norm = (v: unknown): string => String(v ?? '').trim().toUpperCase();

export function parseScan(raw: string): ParsedScan {
  // Scanners can send GS (FNC1) / other control characters around the data.
  const clean = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const text = norm(clean);
  return fromJson(clean) ?? fromUrl(clean) ?? { text, code: null, batch: null };
}

function pick(source: Record<string, unknown>, keys: string[]): string | null {
  for (const [k, v] of Object.entries(source)) {
    if (keys.includes(k.toLowerCase()) && v !== null && v !== undefined && String(v).trim()) return norm(v);
  }
  return null;
}

function fromJson(clean: string): ParsedScan | null {
  if (!clean.startsWith('{')) return null;
  try {
    const obj = JSON.parse(clean) as Record<string, unknown>;
    const code = pick(obj, CODE_KEYS);
    const batch = pick(obj, BATCH_KEYS);
    return code || batch ? { text: code ?? batch ?? '', code, batch } : null;
  } catch {
    return null;
  }
}

function fromUrl(clean: string): ParsedScan | null {
  if (!/^https?:\/\//i.test(clean)) return null;
  try {
    const params: Record<string, string> = {};
    new URL(clean).searchParams.forEach((v, k) => (params[k] = v));
    const code = pick(params, CODE_KEYS);
    const batch = pick(params, BATCH_KEYS);
    return code || batch ? { text: code ?? batch ?? '', code, batch } : null;
  } catch {
    return null;
  }
}

/**
 * Rows matching the scan: an exact batch first, then the product code, then "<code><sep><batch>".
 * `codeOf` / `batchOf` read the product code and batch no of a row (batchOf may be omitted when rows have no batch).
 */
export function matchScan<T>(
  raw: string,
  items: readonly T[],
  codeOf: (item: T) => string | null | undefined,
  batchOf?: (item: T) => string | null | undefined,
): ScanMatch<T> | null {
  const scan = parseScan(raw);
  if (!scan.text) return null;
  const code = (i: T) => norm(codeOf(i));
  const batch = (i: T) => (batchOf ? norm(batchOf(i)) : '');

  if (scan.batch) {
    const hits = items.filter(i => batch(i) === scan.batch && (!scan.code || code(i) === scan.code));
    if (hits.length) return { kind: 'batch', items: hits };
  }
  if (scan.code) {
    const hits = items.filter(i => code(i) === scan.code);
    return hits.length ? { kind: 'code', items: hits } : null;
  }

  if (batchOf) {
    const hits = items.filter(i => batch(i) && batch(i) === scan.text);
    if (hits.length) return { kind: 'batch', items: hits };
  }
  const byCode = items.filter(i => code(i) && code(i) === scan.text);
  if (byCode.length) return { kind: 'code', items: byCode };

  // "<code><sep><batch>": the longest product code the value starts with wins (codes such as PRD-0002 hold a dash).
  const prefixed = items
    .filter(i => {
      const c = code(i);
      return c && scan.text.length > c.length + 1 && scan.text.startsWith(c) && SEPARATORS.includes(scan.text[c.length]);
    })
    .sort((a, b) => code(b).length - code(a).length);
  if (!prefixed.length) return null;
  const best = code(prefixed[0]);
  const rest = scan.text.slice(best.length + 1).trim();
  const sameCode = prefixed.filter(i => code(i) === best);
  const exact = batchOf ? sameCode.filter(i => batch(i) === rest) : [];
  return exact.length ? { kind: 'batch', items: exact } : { kind: 'code', items: sameCode };
}

/**
 * Marks the row a scan just changed (`.scan-hit` in erp-dialog.scss) and scrolls it into view.
 *   readonly hit = new ScanHighlight(inject(ElementRef).nativeElement);   <tr [class.scan-hit]="hit.key() === rowKey">
 */
export class ScanHighlight {
  readonly key = signal<string | null>(null);

  constructor(private readonly host: HTMLElement) {}

  flash(key: string): void {
    // Cleared first so the animation replays when the same row is scanned again.
    this.key.set(null);
    setTimeout(() => {
      this.key.set(key);
      setTimeout(() => this.host.querySelector('.scan-hit')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30);
    }, 20);
  }
}

/** Short beep + vibration so the user knows the scan landed without looking at the screen. */
export function scanFeedback(ok: boolean): void {
  try {
    navigator.vibrate?.(ok ? 60 : [80, 60, 80]);
  } catch { /* not supported */ }
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = ok ? 1250 : 260;
    gain.gain.value = 0.05;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.22));
    osc.onended = () => void ctx.close();
  } catch { /* audio blocked */ }
}
