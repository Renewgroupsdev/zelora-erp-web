import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { GoodsInward, StockBatch } from '../../models/purchase.model';
import { BarcodeMode, LABEL_SIZES, LabelContent, LabelItem, LabelOptions, MAX_LABELS, MIN_BAR_MM, barcodeModuleMm, barcodeValue, labelDocument, printDocument, resolveBarcodeMode } from './barcode-label';

export interface BarcodeLabelData {
  /** e.g. "GRN-2026-0012" or "Central Store · PRD-0002". */
  title: string;
  items: LabelItem[];
}

const PREFS_KEY = 'erp_label_prefs';

/**
 * Print barcode / QR code labels (Purchase Inward, Stock). Choose what goes on the label, the label size of the
 * printer, and how many labels per batch (defaults to the units received / in stock); a live preview shows one label.
 */
@Component({
  selector: 'app-barcode-label-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule],
  templateUrl: './barcode-label-dialog.html',
  styleUrls: ['../../styles/erp-dialog.scss', './barcode-label-dialog.scss'],
})
export class BarcodeLabelDialog {
  private readonly dialogRef = inject(MatDialogRef<BarcodeLabelDialog>);
  private readonly sanitizer = inject(DomSanitizer);
  readonly data = inject<BarcodeLabelData>(MAT_DIALOG_DATA);

  readonly sizes = LABEL_SIZES;
  readonly maxLabels = MAX_LABELS;
  readonly contents: { value: LabelContent; label: string }[] = [
    { value: 'both', label: 'Barcode + QR code' },
    { value: 'barcode', label: 'Barcode only' },
    { value: 'qr', label: 'QR code only' },
  ];
  readonly modes: { value: BarcodeMode; label: string }[] = [
    { value: 'auto', label: 'Auto: code + batch if it fits, else batch no' },
    { value: 'full', label: 'Product code + batch no' },
    { value: 'batch', label: 'Batch no only (shorter, for small labels)' },
    { value: 'code', label: 'Product code only (no batch tracking)' },
  ];
  readonly barcodeValue = barcodeValue;
  /** Narrowest bar of the previewed label in mm; under MIN_BAR_MM a 203 dpi label printer prints it too thin to scan. */
  readonly moduleMm = signal(0);
  readonly tooDense = computed(() => this.content() !== 'qr' && this.moduleMm() > 0 && this.moduleMm() < MIN_BAR_MM);

  private readonly saved = loadPrefs();
  readonly content = signal<LabelContent>(this.saved.content ?? 'both');
  readonly barcodeMode = signal<BarcodeMode>(this.saved.barcodeMode ?? 'auto');
  readonly sizeKey = signal<string>(this.saved.sizeKey ?? LABEL_SIZES[0].key);
  readonly showPrice = signal<boolean>(this.saved.showPrice ?? true);
  readonly showExpiry = signal<boolean>(this.saved.showExpiry ?? true);

  readonly items = signal<LabelItem[]>(this.data.items.map(i => ({ ...i, copies: Math.max(0, Math.floor(Number(i.copies) || 0)) })));
  /** Row shown in the preview. */
  readonly previewIndex = signal(0);
  readonly preview = signal<SafeHtml | null>(null);
  readonly printing = signal(false);

  readonly size = computed(() => LABEL_SIZES.find(s => s.key === this.sizeKey()) ?? LABEL_SIZES[0]);
  readonly options = computed<LabelOptions>(() => ({ content: this.content(), barcodeMode: this.barcodeMode(), size: this.size(), showPrice: this.showPrice(), showExpiry: this.showExpiry() }));
  readonly total = computed(() => this.items().reduce((s, i) => s + (Number(i.copies) || 0), 0));
  /** Preview frame size in px (1 mm = 3.78 px on screen), scaled to fit the dialog. */
  readonly frame = computed(() => {
    const { widthMm, heightMm } = this.size();
    const scale = Math.min(2.2, 300 / (widthMm * 3.78));
    return { width: widthMm * 3.78, height: heightMm * 3.78, scale };
  });

  constructor() {
    // Re-draw the preview whenever the options or the previewed row change.
    effect(() => {
      const item = this.items()[this.previewIndex()];
      const opts = this.options();
      void this.renderPreview(item, opts);
    });
  }

  private previewSeq = 0;

  private async renderPreview(item: LabelItem | undefined, opts: LabelOptions): Promise<void> {
    const seq = ++this.previewSeq;
    if (!item) return this.preview.set(null);
    // A sheet preview shows the single label, not the whole A4 page.
    const html = await labelDocument([{ ...item, copies: 1 }], { ...opts, size: { ...opts.size, sheet: undefined } });
    const moduleMm = await barcodeModuleMm(barcodeValue(item, await resolveBarcodeMode(item, opts.barcodeMode, opts.size)), opts.size);
    if (seq !== this.previewSeq) return; // a newer preview was asked for while this one was drawn
    this.moduleMm.set(moduleMm);
    // Built from escaped text + generated SVG only (barcode-label.ts).
    this.preview.set(this.sanitizer.bypassSecurityTrustHtml(html));
  }

  step(item: LabelItem, by: number): void {
    item.copies = Math.max(0, Math.min(999, (Number(item.copies) || 0) + by));
    this.touch();
  }

  setAll(copies: number): void {
    this.items.update(list => list.map(i => ({ ...i, copies })));
  }

  resetCopies(): void {
    this.items.set(this.data.items.map(i => ({ ...i, copies: Math.max(0, Math.floor(Number(i.copies) || 0)) })));
  }

  touch(): void {
    this.items.update(list => [...list]);
  }

  async print(): Promise<void> {
    const total = this.total();
    if (!total || total > MAX_LABELS || this.printing()) return;
    this.printing.set(true);
    savePrefs({ content: this.content(), barcodeMode: this.barcodeMode(), sizeKey: this.sizeKey(), showPrice: this.showPrice(), showExpiry: this.showExpiry() });
    try {
      const html = await labelDocument(this.items(), this.options(), `Labels · ${this.data.title}`);
      await printDocument(html);
    } finally {
      this.printing.set(false);
    }
  }

  close(): void {
    this.dialogRef.close();
  }
}

interface LabelPrefs {
  content?: LabelContent;
  barcodeMode?: BarcodeMode;
  sizeKey?: string;
  showPrice?: boolean;
  showExpiry?: boolean;
}

/** The last label size / content used on this computer (matches its printer). */
function loadPrefs(): LabelPrefs {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as LabelPrefs;
  } catch {
    return {};
  }
}

function savePrefs(prefs: LabelPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch { /* storage blocked */ }
}

/** Opens the label dialog with the same size / focus settings everywhere. */
export function openBarcodeLabels(dialog: MatDialog, data: BarcodeLabelData) {
  return dialog.open(BarcodeLabelDialog, { data, width: '980px', maxWidth: 'calc(100vw - 32px)', maxHeight: '92vh', autoFocus: false });
}

/** One label per unit that went into stock on the GRN (accepted + free), per batch. */
export function inwardLabelItems(inward: GoodsInward): LabelItem[] {
  return inward.lines
    .map(l => ({
      productCode: l.productCode ?? '',
      productName: l.productName,
      batchNo: l.batchNo,
      expiryDate: l.expiryDate,
      mfgDate: l.mfgDate,
      sellingPrice: l.sellingPrice,
      copies: Math.max(0, l.receivedQty - l.damagedQty) + (l.freeQty || 0),
    }))
    .filter(i => i.productCode || i.batchNo);
}

/** One label per unit of a stock batch. */
export function stockLabelItem(batch: StockBatch): LabelItem {
  return {
    productCode: batch.productCode,
    productName: batch.productName,
    batchNo: batch.batchNo,
    expiryDate: batch.expiryDate,
    sellingPrice: batch.sellingPrice,
    copies: Math.max(1, batch.qty),
  };
}
