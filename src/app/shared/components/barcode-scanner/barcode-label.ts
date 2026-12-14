/**
 * Barcode + QR code labels for products / batches, drawn in the browser and printed on any printer
 * (label roll printers such as TSC / Zebra / Xprinter, or an A4 label sheet). No desktop program needed.
 *
 * What goes on a label (the scan bar of the purchase forms reads both):
 *   Code 128 barcode   "<product code>-<batch no>"   e.g. PRD-0002-B-2026-0007-01   (like the old iwbarcode label "<barcode>-<batchno>");
 *                      on a label too narrow for that (bars under 0.19 mm) only the batch no, which is unique per product
 *   QR code            "<product code>-<batch no>" (short text = bigger squares = easier to scan on small labels)
 */

export interface LabelItem {
  productCode: string;
  productName: string;
  /** Empty for a product label without a batch. */
  batchNo: string;
  expiryDate?: string | null;
  mfgDate?: string | null;
  sellingPrice?: number | null;
  /** Number of labels to print for this row. */
  copies: number;
}

export type LabelContent = 'both' | 'barcode' | 'qr';
/**
 * What the Code 128 barcode holds: auto (product code + batch when it fits the label, else batch no), product code + batch,
 * batch no only (shorter: fits small labels), or product code only.
 */
export type BarcodeMode = 'auto' | 'full' | 'batch' | 'code';

/** Narrowest bar that still scans from a 203 dpi thermal label printer (0.125 mm per dot). */
export const MIN_BAR_MM = 0.19;

export interface LabelSize {
  key: string;
  label: string;
  widthMm: number;
  heightMm: number;
  /** Set for a sheet of labels (A4): labels per row; the page is filled row by row. */
  sheet?: { cols: number; pageWidthMm: number; pageHeightMm: number };
}

export interface LabelOptions {
  content: LabelContent;
  barcodeMode: BarcodeMode;
  size: LabelSize;
  showPrice: boolean;
  showExpiry: boolean;
}

export const LABEL_SIZES: LabelSize[] = [
  { key: '50x25', label: 'Label roll 50 × 25 mm', widthMm: 50, heightMm: 25 },
  { key: '38x25', label: 'Label roll 38 × 25 mm', widthMm: 38, heightMm: 25 },
  { key: '75x38', label: 'Label roll 75 × 38 mm', widthMm: 75, heightMm: 38 },
  { key: '100x50', label: 'Label roll 100 × 50 mm', widthMm: 100, heightMm: 50 },
  { key: 'a4-24', label: 'A4 sheet · 24 labels (70 × 37 mm)', widthMm: 70, heightMm: 37, sheet: { cols: 3, pageWidthMm: 210, pageHeightMm: 297 } },
  { key: 'a4-65', label: 'A4 sheet · 65 labels (38 × 21 mm)', widthMm: 38.1, heightMm: 21.2, sheet: { cols: 5, pageWidthMm: 210, pageHeightMm: 297 } },
];

/** Most labels one print job may hold (keeps the browser responsive). */
export const MAX_LABELS = 2000;

/** Text inside the Code 128 barcode. */
export function barcodeValue(item: Pick<LabelItem, 'productCode' | 'batchNo'>, mode: BarcodeMode = 'full'): string {
  const code = clean(item.productCode);
  const batch = clean(item.batchNo);
  if (mode === 'batch' && batch) return batch;
  if (mode === 'code' && code) return code;
  return batch && code ? `${code}-${batch}` : code || batch;
}

/** Quiet zone (blank) each side of the bars, in modules: Code 128 needs 10. */
const QUIET_MODULES = 10;

/** Narrowest bar on the printed label in mm (thermal printers: 203 dpi = 0.125 mm per dot; below ~0.19 mm scans badly). */
export async function barcodeModuleMm(value: string, size: LabelSize): Promise<number> {
  const svg = await drawBarcode(value);
  const modules = parseFloat(svg.getAttribute('width') ?? '0') / 2; // drawn 2 px per module, quiet zone included
  return modules ? (size.widthMm - labelPadding(size) * 2) / modules : 0;
}

async function drawBarcode(value: string): Promise<SVGSVGElement> {
  const mod = await import('jsbarcode');
  // CommonJS package: the function is `default` with esModuleInterop, else the module itself.
  const JsBarcode = ((mod as unknown as { default?: typeof mod }).default ?? mod) as unknown as typeof import('jsbarcode');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(svg, value, {
    format: 'CODE128', displayValue: false, width: 2, height: 60, background: '#ffffff', lineColor: '#000000',
    marginTop: 0, marginBottom: 0, marginLeft: QUIET_MODULES * 2, marginRight: QUIET_MODULES * 2,
  });
  return svg;
}

function labelPadding(size: LabelSize): number {
  return size.heightMm <= 22 ? 0.8 : 1.3;
}

/** Text inside the QR code: product code + batch no (the scan bar splits it back). */
export function qrValue(item: Pick<LabelItem, 'productCode' | 'batchNo'>): string {
  return barcodeValue(item, 'full');
}

/** 'auto' -> 'full' when product code + batch fits the label with bars of at least MIN_BAR_MM, else 'batch'. */
export async function resolveBarcodeMode(item: Pick<LabelItem, 'productCode' | 'batchNo'>, mode: BarcodeMode, size: LabelSize): Promise<Exclude<BarcodeMode, 'auto'>> {
  if (mode !== 'auto') return mode;
  if (!clean(item.batchNo) || !clean(item.productCode)) return 'full';
  return (await barcodeModuleMm(barcodeValue(item, 'full'), size)) >= MIN_BAR_MM ? 'full' : 'batch';
}

/** Code 128 barcode as SVG markup (bars only; the readable text is printed beside it). */
export async function barcodeSvg(value: string): Promise<string> {
  const svg = await drawBarcode(value);
  // Stretch to the box on the label; a barcode can be stretched in both directions and still scans.
  const w = svg.getAttribute('width');
  const h = svg.getAttribute('height');
  svg.setAttribute('viewBox', `0 0 ${parseFloat(w ?? '0')} ${parseFloat(h ?? '0')}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.removeAttribute('style');
  return svg.outerHTML;
}

/** QR code as SVG markup. */
export async function qrSvg(value: string): Promise<string> {
  const QRCode = await import('qrcode');
  return QRCode.toString(value, { type: 'svg', errorCorrectionLevel: 'M', margin: 0 });
}

/** One label's markup; `codes` holds the SVGs made for this item. */
function labelBody(item: LabelItem, opts: LabelOptions, codes: { barcode: string; qr: string; text: string }): string {
  const lines: string[] = [`<div class="zl-name">${esc(item.productName)}</div>`];
  lines.push(`<div class="zl-code">${esc(codes.text)}</div>`);
  const meta: string[] = [];
  if (opts.showExpiry && item.expiryDate) meta.push(`EXP ${esc(shortDate(item.expiryDate))}`);
  if (opts.showPrice && item.sellingPrice != null && Number(item.sellingPrice) > 0) meta.push(`<b>₹${esc(money(Number(item.sellingPrice)))}</b>`);
  if (meta.length) lines.push(`<div class="zl-meta">${meta.join(' · ')}</div>`);
  const text = `<div class="zl-txt">${lines.join('')}</div>`;

  const barcode = opts.content !== 'qr' ? `<div class="zl-bc">${codes.barcode}</div>` : '';
  const qr = opts.content !== 'barcode' ? `<div class="zl-qr">${codes.qr}</div>` : '';
  return `<div class="zl">${barcode}<div class="zl-row">${qr}${text}</div></div>`;
}

/** Full HTML document of every label (copies included), sized for the printer. */
export async function labelDocument(items: LabelItem[], opts: LabelOptions, title = 'Labels'): Promise<string> {
  const parts: string[] = [];
  for (const item of items) {
    const copies = Math.max(0, Math.floor(Number(item.copies) || 0));
    if (!copies) continue;
    const mode = opts.content === 'qr' ? 'full' : await resolveBarcodeMode(item, opts.barcodeMode, opts.size);
    const codes = {
      barcode: opts.content !== 'qr' ? await barcodeSvg(barcodeValue(item, mode)) : '',
      qr: opts.content !== 'barcode' ? await qrSvg(qrValue(item)) : '',
      // the readable line always shows code + batch, so a person can read both even when the bars hold the batch only
      text: barcodeValue(item, 'full'),
    };
    const one = labelBody(item, opts, codes);
    for (let i = 0; i < copies; i++) parts.push(one);
  }
  const body = opts.size.sheet ? `<div class="zl-sheet">${parts.join('')}</div>` : parts.join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${labelCss(opts)}</style></head><body>${body}</body></html>`;
}

function labelCss(opts: LabelOptions): string {
  const { widthMm: w, heightMm: h, sheet } = opts.size;
  const pad = labelPadding(opts.size);
  /** Name lines that fit beside the QR code / under the barcode. */
  const nameLines = h >= 35 ? 2 : 1;
  const inner = h - pad * 2;
  const font = Math.max(5, Math.min(11, h * 0.22)); // pt
  const bcHeight = opts.content === 'barcode' ? inner * 0.55 : opts.content === 'both' ? inner * 0.4 : 0;
  const page = sheet
    ? `@page { size: ${sheet.pageWidthMm}mm ${sheet.pageHeightMm}mm; margin: 0; }
       .zl-sheet { display: grid; grid-template-columns: repeat(${sheet.cols}, ${w}mm); grid-auto-rows: ${h}mm;
                   justify-content: center; padding-top: ${Math.max(0, (sheet.pageHeightMm - Math.floor(sheet.pageHeightMm / h) * h) / 2)}mm; }
       .zl { break-inside: avoid; }`
    : `@page { size: ${w}mm ${h}mm; margin: 0; }
       .zl { break-after: page; page-break-after: always; }
       .zl:last-child { break-after: auto; page-break-after: auto; }`;
  return `${page}
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .zl { width: ${w}mm; height: ${h}mm; box-sizing: border-box; padding: ${pad}mm; overflow: hidden;
          display: flex; flex-direction: column; gap: 0.5mm; }
    .zl-bc { height: ${bcHeight.toFixed(2)}mm; flex: none; }
    .zl-bc svg { display: block; width: 100%; height: 100%; }
    .zl-row { flex: 1; min-height: 0; display: flex; gap: 1mm; align-items: stretch; }
    .zl-qr { height: 100%; aspect-ratio: 1 / 1; flex: none; }
    .zl-qr svg { display: block; width: 100%; height: 100%; }
    .zl-txt { flex: 1; min-width: 0; overflow: hidden; display: flex; flex-direction: column; justify-content: center; gap: 0.2mm;
              font-size: ${font.toFixed(1)}pt; line-height: 1.12; }
    .zl-name { font-weight: 700; overflow: hidden; display: -webkit-box; -webkit-line-clamp: ${nameLines}; flex: none; -webkit-box-orient: vertical; word-break: break-word; }
    .zl-code, .zl-meta { flex: none; }
    .zl-code { font-family: 'Courier New', monospace; font-size: 0.86em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .zl-meta { font-size: 0.86em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`;
}

/** Prints the document through a hidden frame, so the ERP page itself is not printed. */
export function printDocument(html: string): Promise<void> {
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(frame);
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      frame.remove();
    };
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      const win = frame.contentWindow!;
      win.addEventListener('afterprint', () => setTimeout(remove, 500), { once: true });
      win.focus();
      win.print();
      // Fallback for browsers that never fire afterprint on a frame.
      setTimeout(remove, 120_000);
      resolve();
    }, 300);
  });
}

function clean(v: unknown): string {
  return String(v ?? '').trim().toUpperCase();
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function money(v: number): string {
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** yyyy-mm-dd -> mm/yyyy (expiry on a small label). */
function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  return m ? `${m[2]}/${m[1]}` : iso;
}
