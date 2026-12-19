import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { EMPTY, Observable, debounceTime, expand, firstValueFrom, map, reduce, tap } from 'rxjs';
import { BellRealtimeService } from './bell-realtime.service';
import Swal from 'sweetalert2';
import { ApiDataService } from '../../core/http/api.service';
import {
  CENTRAL_STORE,
  CENTRAL_STORE_KEY,
  DocumentStatus,
  GoodsInward,
  InwardLine,
  LOW_STOCK_THRESHOLD,
  LowStockRow,
  NearbyStoreOption,
  Priority,
  PurchaseLineItem,
  PurchaseMeta,
  PurchaseOption,
  PurchaseOrder,
  PurchaseOrderStatus,
  PurchaseRequest,
  PurchaseRequestStatus,
  PriceRevision,
  RevisionLine,
  VendorDelivery,
  VendorOption,
  VendorQuote,
  PurchaseReturn,
  PurchaseReturnReason,
  PurchaseReturnType,
  StockBatch,
  StockTransfer,
  StoreOption,
  TransferStatus,
  VendorNote,
  VendorNoteStatus,
  VendorNoteType,
} from '../models/purchase.model';
import { AuthService } from '../../core/auth/auth.service';
import { NotificationService } from './notification.service';
import { parseUnitKey, unitKey } from './branch-options.service';

const BASE = 'purchase';

export interface NewRequestInput {
  /** Requesting branch / franchise as a key: "branch:9" | "franchise:7". */
  branchKey: string;
  /** The head office picks the vendor when it approves (from the vendor quotes), so a branch no longer sends one. */
  vendorId?: number | null;
  /** The PO date the branch wants. */
  requiredBy: string | null;
  priority?: Priority;
  remarks: string;
  items: { productId: string; qty: number }[];
}

export interface InwardInput {
  poId: string;
  /** Store key: "central" | "branch:9" | "franchise:7". */
  storeKey: string;
  vendorInvoiceNo: string;
  billDate: string | null;
  freight: number;
  otherCharges: number;
  cashDiscount: number;
  roundOff: number;
  remarks: string;
  lines: Pick<InwardLine, 'productId' | 'batchNo' | 'mfgDate' | 'expiryDate' | 'receivedQty' | 'damagedQty' | 'freeQty' | 'unitPrice' | 'discountPercent' | 'sellingPrice'>[];
  note: { type: VendorNoteType; reason: string } | null;
}

export interface ReturnInput {
  grnId: string;
  reason: PurchaseReturnReason;
  returnType: PurchaseReturnType;
  remarks: string;
  lines: { productId: string; batchNo: string; qty: number }[];
  raiseNote: boolean;
}

export interface TransferInput {
  fromStoreKey: string;
  toStoreKey: string;
  remarks: string;
  lines: { batchId: string; qty: number }[];
}

export interface ReceiveLineInput {
  lineId: string;
  acceptedQty: number;
  rejectedQty: number;
  rejectReason: string | null;
}

/** One GRN batch line with how much of it can still go back to the vendor. */
export interface ReturnableLine {
  productId: string;
  productName: string;
  /** Product code, for barcode / QR scans. */
  productCode: string;
  batchNo: string;
  unitPrice: number;
  accepted: number;
  returned: number;
  inStock: number;
  /** min(accepted - already returned, qty still on hand in the GRN's store). */
  returnable: number;
}

export type PurchaseDocument = 'purchase-request' | 'purchase-order' | 'goods-inward' | 'purchase-return' | 'vendor-note' | 'stock-transfer';

export type PurchaseCollection = 'requests' | 'orders' | 'inwards' | 'returns' | 'notes' | 'stock' | 'transfers';

interface PurchaseState {
  requests: PurchaseRequest[];
  orders: PurchaseOrder[];
  inwards: GoodsInward[];
  returns: PurchaseReturn[];
  notes: VendorNote[];
  stock: StockBatch[];
  transfers: StockTransfer[];
}

const emptyState = (): PurchaseState => ({ requests: [], orders: [], inwards: [], returns: [], notes: [], stock: [], transfers: [] });

const ENDPOINTS: Record<PurchaseCollection, string> = {
  requests: `${BASE}/requests`,
  orders: `${BASE}/orders`,
  inwards: `${BASE}/inwards`,
  returns: `${BASE}/returns`,
  notes: `${BASE}/vendor-notes`,
  stock: `${BASE}/stock`,
  transfers: `${BASE}/stock/transfers`,
};

const DEFAULT_META: PurchaseMeta = {
  stores: [{ key: CENTRAL_STORE_KEY, type: null, id: null, name: CENTRAL_STORE }],
  branches: [],
  vendors: [],
  priorities: ['Low', 'Normal', 'High', 'Urgent'],
  returnReasons: [],
  returnTypes: ['Debit Note', 'Replacement'],
  transferRejectReasons: [],
  lowStockThreshold: LOW_STOCK_THRESHOLD,
  roundOffLimit: 5,
  centralStore: CENTRAL_STORE,
  canApprove: false,
  canApproveRequests: false,
  userStoreKey: null,
};

/**
 * Purchase Management state backed by /api/purchase. Lists are loaded into signals (pages filter / sort / page them
 * on the client); every action is an API call - the server enforces the rules and its message is shown to the user -
 * after which the affected lists are reloaded.
 */
@Injectable({ providedIn: 'root' })
export class PurchaseService {
  private readonly api = inject(ApiDataService);
  private readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(BellRealtimeService);
  /** Tables behind each list: a change there re-reads that list when the open tab shows it. */
  private static readonly TABLES: Record<string, PurchaseCollection[]> = {
    purchase_requests: ['requests'], purchase_request_items: ['requests'], purchase_request_quotes: ['requests'],
    purchase_orders: ['orders'], purchase_order_items: ['orders'], goods_inwards: ['inwards'], goods_inward_lines: ['inwards'],
    purchase_returns: ['returns'], purchase_return_lines: ['returns'], vendor_notes: ['notes'],
    stock_batches: ['stock'], stock_movements: ['stock'], stock_transfers: ['transfers'], stock_transfer_lines: ['transfers'],
  };
  private readonly pendingTables = new Set<PurchaseCollection>();
  private readonly watch = this.realtime.record$.pipe(
    tap(c => (c.table === '*' ? Object.values(PurchaseService.TABLES).flat() : PurchaseService.TABLES[c.table] ?? []).forEach(k => this.pendingTables.add(k))),
    debounceTime(800),
  ).subscribe(() => {
    const keys = [...this.pendingTables].filter(k => this.active.has(k));
    this.pendingTables.clear();
    if (keys.length) void this.fetch(keys); // quiet: no loading flag, the rows update in place
  });

  private readonly state = signal<PurchaseState>(emptyState());
  readonly meta = signal<PurchaseMeta>(DEFAULT_META);
  /** Server-side overall counts / sums (the list response's top-level `summary`) per list; stat cards read these. */
  readonly summaries = signal<Partial<Record<PurchaseCollection, Record<string, any>>>>({});
  /** True while the open tab's lists are loading. */
  readonly loading = signal(false);
  /** Lists fetched at least once (for the signed-in user). */
  private readonly loaded = new Set<PurchaseCollection>();
  /** Lists of the open tab - the only ones reloaded after an action. */
  private active = new Set<PurchaseCollection>();
  /** User the cached meta / lists belong to; a different sign-in starts clean. */
  private cachedFor: unknown = undefined;

  readonly requests = computed(() => this.state().requests);
  readonly orders = computed(() => this.state().orders);
  readonly inwards = computed(() => this.state().inwards);
  readonly returns = computed(() => this.state().returns);
  readonly notes = computed(() => this.state().notes);
  readonly stock = computed(() => this.state().stock);
  readonly transfers = computed(() => this.state().transfers);

  readonly storeOptions = computed(() => this.meta().stores);
  readonly branchOptions = computed(() => this.meta().branches);
  /** Store / branch names, for the filter cards. */
  readonly stores = computed(() => this.meta().stores.map(s => s.name));
  readonly branches = computed(() => this.meta().branches.map(s => s.name));
  readonly vendors = computed(() => this.meta().vendors);
  readonly threshold = computed(() => this.meta().lowStockThreshold);

  /** Branch heads / managers / admins approve, cancel and close (decided by the server). */
  readonly canApprove = computed(() => this.meta().canApprove);
  readonly canApproveRequests = computed(() => this.meta().canApproveRequests);
  readonly pendingCount = computed(() => this.requests().filter(r => r.status === 'Pending').length);
  readonly openTransfers = computed(() => this.transfers().filter(t => t.status === 'In Transit' || t.status === 'Partially Received'));

  /** Per store + product totals under the threshold. */
  readonly lowStock = computed(() => {
    const totals = new Map<string, { store: string; productName: string; qty: number }>();
    for (const b of this.stock()) {
      const key = `${b.storeKey}|${b.productId}`;
      const row = totals.get(key) ?? { store: b.store, productName: b.productName, qty: 0 };
      row.qty += b.qty;
      totals.set(key, row);
    }
    return [...totals.values()].filter(t => t.qty < this.threshold());
  });

  /**
   * Called by a tab page every time it opens (sidebar link, tab click, page refresh): fetches just that tab's lists,
   * plus meta when it is not loaded yet for this user.
   */
  async load(...keys: PurchaseCollection[]): Promise<void> {
    this.resetIfUserChanged();
    // Stores = branches + franchises, which change in Branch / Franchise Management: re-read meta on every tab open.
    this.metaLoaded = false;
    this.active = new Set(keys);
    this.loading.set(true);
    try {
      await this.fetch(keys);
    } finally {
      this.loading.set(false);
    }
  }

  /** Always fetches the given lists, without changing the open tab (e.g. a dialog that needs fresh orders). */
  reload(...keys: PurchaseCollection[]): Promise<void> {
    this.resetIfUserChanged();
    return this.fetch(keys);
  }

  /** Fetches the given lists only if they were never loaded. Safe to call from templates / computeds. */
  ensure(...keys: PurchaseCollection[]): void {
    if (this.auth.currentUser() === this.cachedFor && keys.every(k => this.loaded.has(k))) return;
    // Deferred: callers may be inside a template / computed, where writing a signal synchronously is not allowed.
    queueMicrotask(() => {
      this.resetIfUserChanged();
      const missing = keys.filter(k => !this.loaded.has(k));
      if (missing.length) void this.fetch(missing);
    });
  }

  /** After an action: reloads the named lists that the open tab shows; the rest reload when their tab opens. */
  private async refresh(...keys: PurchaseCollection[]): Promise<void> {
    await this.fetch(keys.filter(k => this.active.has(k)));
  }

  private async fetch(keys: PurchaseCollection[]): Promise<void> {
    // Marked up front so overlapping calls do not fire the same request twice.
    keys.forEach(k => this.loaded.add(k));
    const jobs: Promise<unknown>[] = keys.map(k => this.loadCollection(k));
    if (!this.metaLoaded) {
      this.metaLoaded = true;
      jobs.push(this.loadMeta());
    }
    await Promise.all(jobs);
  }

  private metaLoaded = false;

  private resetIfUserChanged(): void {
    const user = this.auth.currentUser();
    if (user === this.cachedFor) return;
    this.cachedFor = user;
    this.state.set(emptyState());
    this.summaries.set({});
    this.meta.set(DEFAULT_META);
    this.metaLoaded = false;
    this.loaded.clear();
    this.active.clear();
  }

  // ---- Lookups ---------------------------------------------------------------------------------

  /** Active products (price + GST from the product master); only the vendor's products when one is given. */
  productOptions(vendorId?: number | null, lowForStore?: string | null, all = false): Observable<PurchaseOption[]> {
    const params = [vendorId ? `vendor_id=${vendorId}` : '', lowForStore ? `low_for_store=${encodeURIComponent(lowForStore)}` : '', lowForStore && all ? 'all=1' : ''].filter(Boolean);
    const query = params.length ? `?${params.join('&')}` : '';
    return (this.api.GET(`${BASE}/products${query}`) as Observable<any>).pipe(
      map(res => ((res?.data ?? []) as any[]).map(p => ({
        id: String(p.id), code: p.code, name: p.name, hsnCode: p.hsn_code ?? null, vendorId: p.vendor_id ?? null,
        unitPrice: Number(p.unit_price) || 0, gstPercent: Number(p.gst_percent) || 0,
        stockQty: p.stock_qty === null || p.stock_qty === undefined ? null : Number(p.stock_qty),
      }))),
    );
  }

  /** @deprecated use vendors() - kept for older callers. */
  vendorOptions(): Observable<{ id: number; name: string }[]> {
    return (this.api.GET(`${BASE}/meta`) as Observable<any>).pipe(map(res => (res?.data?.vendors ?? []) as { id: number; name: string }[]));
  }

  storeName(storeKey: string): string {
    return this.meta().stores.find(s => s.key === storeKey)?.name ?? (storeKey === CENTRAL_STORE_KEY ? this.meta().centralStore : storeKey);
  }

  /** Units of a product held by a store (by store name, as the pages show it). */
  storeQty(store: string, productId: string): number {
    return this.stock().filter(b => b.store === store && b.productId === productId).reduce((s, b) => s + b.qty, 0);
  }

  storeQtyByKey(storeKey: string, productId: string): number {
    return this.stock().filter(b => b.storeKey === storeKey && b.productId === productId).reduce((s, b) => s + b.qty, 0);
  }

  /** Batches of a store with qty on hand, earliest expiry first (FEFO) - the order transfers should pick from. */
  availableBatches(storeKey: string): StockBatch[] {
    return this.stock()
      .filter(b => b.storeKey === storeKey && b.qty > 0)
      .sort((a, b) => (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999') || a.batchNo.localeCompare(b.batchNo));
  }

  // ---- Purchase requests ----------------------------------------------------------------------

  async createRequest(input: NewRequestInput): Promise<PurchaseRequest | null> {
    const res = await this.send('POST', `${BASE}/requests`, {
      ...unitPair(input.branchKey), required_by: input.requiredBy || null, priority: input.priority,
      remarks: input.remarks || null,
      items: input.items.map(i => ({ product_id: Number(i.productId), qty: i.qty })),
    });
    if (!res) return null;
    await this.refresh('requests');
    this.notifications.add({ type: 'purchase', title: 'Purchase request sent', message: `${res.data.request_no} was sent to the head office for approval.`, link: '/app/inventory/purchase-requests' });
    return toRequest(res.data);
  }

  /** Approval sends the units the Central Store / nearby branches hold to the requesting branch: tell the approver. */
  private announceTransfers(raw: unknown): void {
    const auto = (raw ?? []) as { transfer_no: string; from: string; units: number }[];
    if (!auto.length) return;
    Swal.fire({
      icon: 'success', title: 'Stock sent from store', confirmButtonColor: '#6C63FF',
      html: `Available stock is on its way to the requesting branch (In Transit):<br><br>${auto.map(t => `<b>${t.transfer_no}</b> - ${t.units} unit(s) from ${t.from}`).join('<br>')}`,
    });
  }

  /** Head-office approval with the chosen vendor quote: raises the PO for that vendor and sends its invoice by e-mail and WhatsApp. */
  async approveRequest(id: string, remarks: string, expectedAt: string | null, choice: { quoteId?: number; vendorId?: number; prices?: Record<string, number> }): Promise<PurchaseOrder | null> {
    const res = await this.send('POST', `${BASE}/requests/${id}/approve`, {
      quote_id: choice.quoteId ?? null, vendor_id: choice.quoteId ? null : (choice.vendorId ?? null), prices: choice.quoteId ? null : (choice.prices ?? null),
      remarks: remarks || null, expected_at: expectedAt || null,
    });
    if (!res) return null;
    await this.refresh('requests', 'orders', 'stock', 'transfers');
    this.announceTransfers(res.data.auto_transfers);
    if (!res.data.order) return null; // everything was sent from stock - no purchase order
    const order = toOrder(res.data.order);
    this.notifications.add({ type: 'manager', title: 'Purchase order confirmed', message: `${order.poNo} raised to ${order.vendorName}.`, link: '/app/inventory/purchase-orders' });
    this.announceDeliveries(order.poNo, order.vendorName, ((res.data.deliveries ?? []) as any[]).map(toDelivery));
    return this.orders().find(o => o.id === order.id) ?? order;
  }

  /**
   * Approval with a vendor per product: one purchase order per vendor (each product at that vendor's quotation price, else the price
   * passed in). Every invoice goes to its vendor by e-mail + WhatsApp. Returns the raised orders.
   */
  async approveRequestSplit(id: string, lines: { productId: string; vendorId: number; price: number | null }[], remarks: string): Promise<PurchaseOrder[] | null> {
    const res = await this.send('POST', `${BASE}/requests/${id}/approve`, {
      lines: lines.map(l => ({ product_id: Number(l.productId), vendor_id: l.vendorId, price: l.price })),
      remarks: remarks || null,
    });
    if (!res) return null;
    await this.refresh('requests', 'orders', 'stock', 'transfers');
    this.announceTransfers(res.data.auto_transfers);
    const orders = ((res.data.orders ?? (res.data.order ? [res.data.order] : [])) as any[]).map(toOrder);
    const deliveries = (res.data.deliveries ?? []) as any[];
    const sent = orders.map(order => ({ order, list: deliveries.filter(d => !d.po_no || d.po_no === order.poNo).map(toDelivery) }));
    for (const { order } of sent) {
      this.notifications.add({ type: 'manager', title: 'Purchase order confirmed', message: `${order.poNo} raised to ${order.vendorName}.`, link: '/app/inventory/purchase-orders' });
    }
    if (sent.length === 1) {
      this.announceDeliveries(sent[0].order.poNo, sent[0].order.vendorName, sent[0].list);
    } else if (sent.length > 1) {
      const line = (d: VendorDelivery) => `${d.channel === 'mail' ? 'E-mail' : 'WhatsApp'}: ${d.status === 'sent' ? `sent to ${d.recipient}` : `not sent (${d.error ?? 'failed'})`}`;
      const ok = sent.every(s => s.list.every(d => d.status === 'sent'));
      Swal.fire({
        icon: ok ? 'success' : 'warning', title: `${sent.length} purchase orders raised`, confirmButtonColor: '#6C63FF',
        html: sent.map(s => `<b>${s.order.poNo} - ${s.order.vendorName}</b><br>${s.list.map(line).join('<br>') || 'No delivery recorded'}`).join('<br><br>'),
      });
    }
    return orders.map(o => this.orders().find(x => x.id === o.id) ?? o);
  }

  // ---- nearby branches / franchises holding a product (Transfer Stock): within 50 km first, nearest first
  async nearbyStores(productId: string, toStoreKey: string): Promise<NearbyStoreOption[]> {
    const res = await this.send('GET', `${BASE}/stock/nearby?product_id=${encodeURIComponent(productId)}&to_store_id=${encodeURIComponent(toStoreKey)}`, null, false);
    return ((res?.data?.options ?? []) as any[]).map(o => ({
      storeKey: o.store_key, name: o.name, city: o.city, state: o.state, sameCity: !!o.same_city, available: Number(o.available) || 0,
      distanceKm: o.distance_km === null || o.distance_km === undefined ? null : Number(o.distance_km), zone: o.zone ?? 'unknown',
    }));
  }

  // ---- vendor proforma quotes of a request
  async requestQuotes(id: string): Promise<{ items: VendorQuote[]; canManage: boolean }> {
    const res = await this.send('GET', `${BASE}/requests/${id}/quotes`, null, false);
    return { items: ((res?.data?.items ?? []) as any[]).map(toQuote), canManage: !!res?.data?.can_manage };
  }

  /** The vendors of the requested products with an estimated total each; complete + cheapest first. */
  async requestVendorOptions(id: string): Promise<VendorOption[]> {
    const res = await this.send('GET', `${BASE}/requests/${id}/vendor-options`, null, false);
    return ((res?.data ?? []) as any[]).map(o => ({
      vendorId: o.vendor.id, name: o.vendor.name, email: o.vendor.email ?? null, phone: o.vendor.phone ?? null,
      estimate: Number(o.estimate) || 0, covers: o.covers, of: o.of, complete: !!o.complete, quoted: !!o.quoted, lowest: !!o.lowest,
      lines: ((o.lines ?? []) as any[]).map(l => ({ productId: String(l.product_id), productName: l.product_name, qty: Number(l.qty) || 0, price: Number(l.price) || 0, gstPercent: Number(l.gst_percent) || 0, source: l.source })),
    }));
  }

  /** Starting prices for a vendor's quote: its last quoted prices, else the product master prices. */
  async quoteSuggestions(id: string, vendorId: number): Promise<Record<string, number>> {
    const res = await this.send('GET', `${BASE}/requests/${id}/quote-suggestions?vendor_id=${vendorId}`, null, false);
    return Object.fromEntries(Object.entries((res?.data ?? {}) as Record<string, number>).map(([k, v]) => [k, Number(v)]));
  }

  async addRequestQuote(id: string, form: FormData): Promise<boolean> {
    return !!(await this.send('POST', `${BASE}/requests/${id}/quotes`, form));
  }

  async removeRequestQuote(id: string, quoteId: number): Promise<boolean> {
    try {
      const res = await firstValueFrom(this.api.Delete(`${BASE}/requests/${id}/quotes/${quoteId}`, {}) as Observable<any>);
      void this.confirmed(res?.message || 'Quote removed successfully');
      return true;
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'Not removed', html: errorHtml(e), confirmButtonColor: '#6C63FF' });
      return false;
    }
  }

  // ---- vendor price revision after the PO
  async poRevisions(poId: string): Promise<{ items: PriceRevision[]; lines: RevisionLine[]; canSubmit: boolean; canReview: boolean }> {
    const res = await this.send('GET', `${BASE}/orders/${poId}/price-revisions`, null, false);
    const d = res?.data ?? {};
    return {
      items: ((d.items ?? []) as any[]).map(toRevision),
      lines: ((d.lines ?? []) as any[]).map(l => ({ productId: str(l.product_id), productName: l.product_name, productCode: l.product_code, unitPrice: num(l.unit_price), gstPercent: num(l.gst_percent) })),
      canSubmit: !!d.can_submit, canReview: !!d.can_review,
    };
  }

  async addPoRevision(poId: string, form: FormData): Promise<boolean> {
    return !!(await this.send('POST', `${BASE}/orders/${poId}/price-revisions`, form));
  }

  async acceptRevision(id: number): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/price-revisions/${id}/accept`, {});
    if (res) await this.refresh('orders');
    return !!res;
  }

  async rejectRevision(id: number, remarks: string): Promise<boolean> {
    return !!(await this.send('POST', `${BASE}/price-revisions/${id}/reject`, { remarks }));
  }

  // ---- Central Store low / out-of-stock -> purchase order straight to a vendor (Super Admin / Admin / Head Office)
  /**
   * A vendor's proforma quotation for Central Store products, added from the purchase order form (multipart: vendor_id, quote_no,
   * quote_date, valid_till, remarks, file, items = JSON [{product_id, quoted_price, gst_percent}]). Shows the saved / error popup.
   */
  async addLowStockProforma(form: FormData): Promise<boolean> {
    return !!(await this.send('POST', `${BASE}/low-stock-orders/proforma`, form));
  }

  /** Throws when the list cannot be loaded, so a failure is never mistaken for "nothing is low". */
  async lowStockOrders(): Promise<{ rows: LowStockRow[]; vendors: { id: number; name: string }[]; threshold: number }> {
    let res: any;
    try {
      res = await firstValueFrom(this.api.GET(`${BASE}/low-stock-orders`) as Observable<any>);
    } catch (e) {
      const status = e instanceof HttpErrorResponse ? e.status : 0;
      throw new Error(
        status === 404 ? 'The purchase order service is not available on the server yet. Please update the backend and try again.'
        : status === 403 ? 'Only the Head Office, an Admin or a Super Admin can create Central Store purchase orders.'
        : (e instanceof HttpErrorResponse && e.error?.message) || 'The low-stock products could not be loaded. Please try again.',
      );
    }
    return {
      threshold: Number(res?.threshold) || this.threshold(),
      vendors: ((res?.vendors ?? []) as any[]).map(v => ({ id: Number(v.id), name: v.name })),
      rows: ((res?.data ?? []) as any[]).map(r => ({
        productId: String(r.product_id), productCode: r.product_code ?? '', productName: r.product_name, hsnCode: r.hsn_code ?? '',
        qty: Number(r.qty) || 0, onOrder: Number(r.on_order) || 0, suggestedQty: Number(r.suggested_qty) || 1,
        unitPrice: Number(r.unit_price) || 0, gstPercent: Number(r.gst_percent) || 0,
        vendorId: r.vendor_id ? Number(r.vendor_id) : null, vendorName: r.vendor_name ?? null,
        usualVendorId: r.usual_vendor_id ? Number(r.usual_vendor_id) : null, usualVendorName: r.usual_vendor_name ?? null,
        quotes: ((r.quotes ?? []) as any[]).map(q => ({
          vendorId: Number(q.vendor_id), vendorName: q.vendor_name ?? '', unitPrice: Number(q.unit_price) || 0, gstPercent: Number(q.gst_percent) || 0,
          amount: Number(q.amount) || 0, source: q.source ?? '', date: q.date ?? null,
          quoteId: q.quote_id ? Number(q.quote_id) : null, hasFile: !!q.has_file,
        })),
        out: r.severity === 'out',
      })),
    };
  }

  /**
   * Purchase order(s) for the chosen Central Store low-stock products: one per vendor (each product goes to the vendor picked on
   * its row, by default the least-price one). No request / quote step; every invoice goes to its vendor by e-mail + WhatsApp and
   * the orders show in the Purchase Orders tab.
   */
  async createLowStockOrder(items: { productId: string; qty: number; vendorId: number }[], expectedAt: string | null, remarks: string): Promise<PurchaseOrder[] | null> {
    const res = await this.send('POST', `${BASE}/low-stock-orders`, {
      items: items.map(i => ({ product_id: Number(i.productId), qty: i.qty, vendor_id: i.vendorId })), expected_at: expectedAt || null, remarks: remarks || null,
    });
    if (!res) return null;
    await this.refresh('orders');
    const orders = ((res.data.orders ?? (res.data.order ? [res.data.order] : [])) as any[]).map(toOrder);
    const deliveries = (res.data.deliveries ?? []) as any[];
    // deliveries carry the PO they belong to
    const sent = orders.map(order => ({ order, list: deliveries.filter(d => !d.po_no || d.po_no === order.poNo).map(toDelivery) }));
    for (const { order } of sent) {
      this.notifications.add({ type: 'purchase', title: 'Purchase order raised', message: `${order.poNo} raised to ${order.vendorName} for the Central Store.`, link: '/app/inventory/purchase-orders' });
    }
    if (sent.length === 1) {
      this.announceDeliveries(sent[0].order.poNo, sent[0].order.vendorName, sent[0].list);
    } else if (sent.length > 1) {
      // one summary for every vendor (a second Swal would replace the first)
      const line = (d: VendorDelivery) => `${d.channel === 'mail' ? 'E-mail' : 'WhatsApp'}: ${d.status === 'sent' ? `sent to ${d.recipient}` : `not sent (${d.error ?? 'failed'})`}`;
      const ok = sent.every(s => s.list.every(d => d.status === 'sent'));
      Swal.fire({
        icon: ok ? 'success' : 'warning', title: `${sent.length} purchase orders raised`, confirmButtonColor: '#6C63FF',
        html: sent.map(s => `<b>${s.order.poNo} - ${s.order.vendorName}</b><br>${s.list.map(line).join('<br>') || 'No delivery recorded'}`).join('<br><br>'),
      });
    }
    return orders;
  }

  /** Send (or re-send) the PO invoice to the vendor by e-mail and WhatsApp. */
  async sendOrderToVendor(poId: string): Promise<VendorDelivery[] | null> {
    const res = await this.send('POST', `${BASE}/orders/${poId}/send-to-vendor`, {}, false);
    if (!res) return null;
    await this.refresh('orders');
    return ((res.data ?? []) as any[]).map(toDelivery);
  }

  /** Opens a stored proforma in a new tab, streamed with the signed-in session (never a public link). */
  openProforma(path: string): void {
    const tab = window.open('', '_blank');
    (this.api.GET_BLOB(`${BASE}/${path}`) as Observable<Blob>).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        if (tab) tab.location.href = url;
        else window.open(url, '_blank');
      },
      error: () => { tab?.close(); Swal.fire({ icon: 'error', title: 'Could not open the file', confirmButtonColor: '#6C63FF' }); },
    });
  }

  /** "Invoice sent to the vendor" summary after an approval / re-send. */
  announceDeliveries(poNo: string, vendor: string, deliveries: VendorDelivery[]): void {
    if (!deliveries.length) return;
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
    const ok = deliveries.every(d => d.status === 'sent');
    const sentCount = deliveries.filter(d => d.status === 'sent').length;

    // One row per channel: what it is, where it went, and - when it did not go - why, in a plain sentence.
    const row = (d: VendorDelivery) => {
      const sent = d.status === 'sent';
      const channel = d.channel === 'mail' ? 'E-mail' : 'WhatsApp';
      const icon = d.channel === 'mail' ? 'bi-envelope-fill' : 'bi-whatsapp';
      const detail = sent
        ? `Delivered to <b>${esc(d.recipient)}</b>`
        : esc((d.error || 'The message could not be sent.').replace(/^(Not sent:\s*|WhatsApp send failed:\s*)/i, ''));
      return `<div style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:10px;text-align:left;
                background:${sent ? '#f0fdf4' : '#fff7ed'};border:1px solid ${sent ? '#bbf7d0' : '#fed7aa'}">
          <i class="bi ${icon}" style="font-size:18px;line-height:1.2;color:${d.channel === 'mail' ? '#2563eb' : '#16a34a'}"></i>
          <div style="flex:1;min-width:0">
            <div style="display:flex;justify-content:space-between;gap:8px;font-weight:700;color:#1f2937">${channel}
              <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;
                background:${sent ? '#dcfce7' : '#ffedd5'};color:${sent ? '#15803d' : '#c2410c'}">${sent ? 'Sent' : 'Not sent'}</span></div>
            <div style="margin-top:3px;font-size:13px;line-height:1.45;color:#4b5563">${detail}</div>
          </div>
        </div>`;
    };
    const waFailed = deliveries.some(d => d.channel === 'whatsapp' && d.status !== 'sent');
    const next = waFailed
      ? `<p style="margin:12px 0 0;font-size:12.5px;line-height:1.5;color:#6b7280;text-align:left">
           <b>Next step:</b> once Meta approves the WhatsApp template (Settings &rarr; Meta Connection &rarr; WhatsApp Templates),
           open this purchase order and click <b>Send again</b> to deliver it on WhatsApp.</p>`
      : '';

    Swal.fire({
      icon: ok ? 'success' : 'info',
      title: ok ? 'Purchase order sent' : 'Purchase order created',
      html: `<p style="margin:0 0 12px;font-size:14px;color:#374151"><b>${esc(poNo)}</b> for <b>${esc(vendor)}</b>
               ${ok ? 'has been sent to the vendor.' : `was sent on ${sentCount} of ${deliveries.length} channels.`}</p>
             <div style="display:flex;flex-direction:column;gap:8px">${deliveries.map(row).join('')}</div>${next}`,
      confirmButtonText: 'OK',
      confirmButtonColor: '#0f4c81',
      width: 520,
    });
  }

  async rejectRequest(id: string, remarks: string): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/requests/${id}/reject`, { remarks });
    if (res) await this.refresh('requests');
    return !!res;
  }

  // ---- Purchase orders (reference: Edit PO / Cancel PO / Abort PO) -----------------------------

  async updateOrder(id: string, change: { expectedAt?: string | null; items?: { id: string; qty: number }[] }): Promise<boolean> {
    const body: Record<string, unknown> = {};
    if (change.expectedAt !== undefined) body['expected_at'] = change.expectedAt || null;
    if (change.items?.length) body['items'] = change.items.map(i => ({ id: Number(i.id), qty: i.qty }));
    const res = await this.send('PUT', `${BASE}/orders/${id}`, body);
    if (res) await this.refresh('orders');
    return !!res;
  }

  async cancelOrder(id: string, reason: string): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/orders/${id}/cancel`, { reason });
    if (res) await this.refresh('orders');
    return !!res;
  }

  async closeOrder(id: string, reason: string): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/orders/${id}/close`, { reason });
    if (res) await this.refresh('orders');
    return !!res;
  }

  // ---- Purchase inward (GRN) ------------------------------------------------------------------

  /** Pending lines of a PO with their suggested batch numbers (generated by the server). */
  async inwardDefaults(orderId: string): Promise<InwardLine[] | null> {
    const res = await this.send('GET', `${BASE}/orders/${orderId}/inward-defaults`, null, false);
    return res ? ((res.data.lines ?? []) as any[]).map(toInwardLine) : null;
  }

  async recordInward(input: InwardInput): Promise<GoodsInward | null> {
    const res = await this.send('POST', `${BASE}/orders/${input.poId}/inward`, {
      store_id: input.storeKey, vendor_invoice_no: input.vendorInvoiceNo, bill_date: input.billDate || null,
      freight: input.freight || 0, other_charges: input.otherCharges || 0, cash_discount: input.cashDiscount || 0,
      round_off: input.roundOff || 0, remarks: input.remarks || null,
      lines: input.lines.map(l => ({
        product_id: Number(l.productId), batch_no: l.batchNo || null, mfg_date: l.mfgDate || null, expiry_date: l.expiryDate || null,
        received_qty: l.receivedQty, damaged_qty: l.damagedQty || 0, free_qty: l.freeQty || 0,
        unit_price: l.unitPrice, discount_percent: l.discountPercent || 0, selling_price: l.sellingPrice || null,
      })),
      note: input.note,
    });
    if (!res) return null;
    // Stock is always re-read: the low-stock check below needs current quantities.
    await Promise.all([this.refresh('orders', 'inwards', 'notes'), this.reload('stock')]);
    const inward = toInward(res.data);
    this.checkLowStock(inward.storeKey, inward.lines.map(l => l.productId));
    return inward;
  }

  async cancelInward(id: string, reason: string): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/inwards/${id}/cancel`, { reason });
    if (res) await this.refresh('orders', 'inwards', 'stock', 'notes');
    return !!res;
  }

  // ---- Purchase return ------------------------------------------------------------------------

  /** GRNs that still have at least one unit that can go back to the vendor. */
  async returnableInwards(): Promise<GoodsInward[]> {
    const res = await this.send('GET', `${BASE}/returns/returnable-inwards`, null, false);
    return res ? (res.data as any[]).map(toInward) : [];
  }

  async returnableLines(grnId: string): Promise<ReturnableLine[]> {
    const res = await this.send('GET', `${BASE}/inwards/${grnId}/returnable-lines`, null, false);
    return res ? (res.data as any[]).map(l => ({
      productId: String(l.product_id), productName: l.product_name, productCode: l.product_code ?? '', batchNo: l.batch_no, unitPrice: Number(l.unit_price) || 0,
      accepted: l.accepted, returned: l.returned, inStock: l.in_stock, returnable: l.returnable,
    })) : [];
  }

  async recordReturn(input: ReturnInput): Promise<PurchaseReturn | null> {
    const res = await this.send('POST', `${BASE}/returns`, {
      grn_id: Number(input.grnId), reason: input.reason, return_type: input.returnType, remarks: input.remarks || null,
      raise_note: input.returnType === 'Debit Note' && input.raiseNote,
      lines: input.lines.map(l => ({ product_id: Number(l.productId), batch_no: l.batchNo, qty: l.qty })),
    });
    if (!res) return null;
    // Stock is always re-read: the low-stock check below needs current quantities.
    await Promise.all([this.refresh('returns', 'notes', 'orders'), this.reload('stock')]);
    const ret = toReturn(res.data);
    this.checkLowStock(ret.storeKey, ret.lines.map(l => l.productId));
    return ret;
  }

  async cancelReturn(id: string, reason: string): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/returns/${id}/cancel`, { reason });
    if (res) await this.refresh('returns', 'stock', 'notes', 'orders');
    return !!res;
  }

  // ---- Credit / debit notes -------------------------------------------------------------------

  async setNoteStatus(id: string, status: 'Open' | 'Adjusted'): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/vendor-notes/${id}/${status === 'Adjusted' ? 'adjust' : 'reopen'}`, {});
    if (res) await this.refresh('notes');
    return !!res;
  }

  // ---- Stock transfer: dispatch -> accept / reject (or cancel) ---------------------------------

  async dispatchTransfer(input: TransferInput): Promise<StockTransfer | null> {
    const res = await this.send('POST', `${BASE}/stock/transfers`, {
      from_store_id: input.fromStoreKey, to_store_id: input.toStoreKey, remarks: input.remarks || null,
      lines: input.lines.map(l => ({ batch_id: Number(l.batchId), qty: l.qty })),
    });
    if (!res) return null;
    await this.refresh('stock', 'transfers');
    const transfer = toTransfer(res.data);
    this.notifications.add({ type: 'stock', title: 'Stock dispatched', message: `${transfer.transferNo}: ${transfer.qty} unit(s) in transit to ${transfer.toStore}. Waiting for the store to accept.`, link: '/app/inventory/stock' });
    this.checkLowStock(transfer.fromStoreKey, transfer.lines.map(l => l.productId));
    return transfer;
  }

  async receiveTransfer(id: string, lines: ReceiveLineInput[], remarks: string): Promise<StockTransfer | null> {
    const res = await this.send('POST', `${BASE}/stock/transfers/${id}/receive`, {
      remarks: remarks || null,
      lines: lines.map(l => ({ line_id: Number(l.lineId), accepted_qty: l.acceptedQty || 0, rejected_qty: l.rejectedQty || 0, reject_reason: l.rejectedQty ? l.rejectReason : null })),
    });
    if (!res) return null;
    await this.refresh('stock', 'transfers');
    return toTransfer(res.data);
  }

  async cancelTransfer(id: string, reason: string): Promise<boolean> {
    const res = await this.send('POST', `${BASE}/stock/transfers/${id}/cancel`, { reason });
    if (res) await this.refresh('stock', 'transfers');
    return !!res;
  }

  /** E-mails the branch heads about every store running low (server side). */
  async notifyLowStock(): Promise<void> {
    await this.send('POST', `${BASE}/stock/notify-low-stock`, {});
  }

  // ---- Documents ------------------------------------------------------------------------------

  /** Opens the server-rendered PDF (tax-invoice layout) in a new tab. */
  /** The server-built PDF of a purchase document as a Blob (null when it could not be loaded) - used by the in-app preview. */
  async pdfBlob(type: PurchaseDocument, id: string): Promise<Blob | null> {
    try {
      return await firstValueFrom(this.api.GET_BLOB(`${BASE}/documents/${type}/${id}/pdf`) as Observable<Blob>);
    } catch {
      return null;
    }
  }

  async openPdf(type: PurchaseDocument, id: string): Promise<void> {
    const tab = window.open('', '_blank');
    try {
      const blob = await firstValueFrom(this.api.GET_BLOB(`${BASE}/documents/${type}/${id}/pdf`) as Observable<Blob>);
      const url = URL.createObjectURL(blob);
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      tab?.close();
      Swal.fire({ icon: 'error', title: 'Could not open the document', text: 'Please try again.', confirmButtonColor: '#6C63FF' });
    }
  }

  /** Asks for the mandatory reason before a cancel / close (reference: cancel reason is required). */
  async askReason(title: string, text: string, confirmText: string): Promise<string | null> {
    const { value, isConfirmed } = await Swal.fire({
      title, text, input: 'textarea', inputPlaceholder: 'Reason (required)', showCancelButton: true,
      confirmButtonText: confirmText, confirmButtonColor: '#d33', inputAttributes: { maxlength: '255' },
      inputValidator: v => (v && v.trim().length >= 3 ? null : 'Enter a reason.'),
    });
    return isConfirmed && value ? String(value).trim() : null;
  }

  // ---- Plumbing -------------------------------------------------------------------------------

  private async loadMeta(): Promise<void> {
    const res = await this.send('GET', `${BASE}/meta`, null, false);
    const d = res?.data;
    if (!d) {
      this.metaLoaded = false; // retried by the next tab load
      return;
    }
    const stores = ((d.stores ?? []) as any[]).map(s => ({ key: s.key ?? CENTRAL_STORE_KEY, type: s.type ?? null, id: s.id ?? null, name: s.name }) as StoreOption);
    this.meta.set({
      stores, branches: stores.filter(s => s.id !== null), vendors: d.vendors ?? [],
      priorities: d.priorities ?? DEFAULT_META.priorities, returnReasons: d.return_reasons ?? [],
      returnTypes: d.return_types ?? DEFAULT_META.returnTypes, transferRejectReasons: d.transfer_reject_reasons ?? [],
      lowStockThreshold: Number(d.low_stock_threshold) || LOW_STOCK_THRESHOLD, roundOffLimit: Number(d.round_off_limit) || 0,
      centralStore: d.central_store || CENTRAL_STORE, canApprove: !!d.can_approve, canApproveRequests: !!d.can_approve_requests, userStoreKey: d.user_store_key ?? null,
    });
  }

  private async loadCollection(key: PurchaseCollection): Promise<void> {
    const mapper: Record<PurchaseCollection, (r: any) => unknown> = {
      requests: toRequest, orders: toOrder, inwards: toInward, returns: toReturn, notes: toNote, stock: toBatch, transfers: toTransfer,
    };
    try {
      const rows = await firstValueFrom(this.fetchAll(ENDPOINTS[key], summary => this.summaries.update(s => ({ ...s, [key]: summary }))));
      this.state.update(s => ({ ...s, [key]: rows.map(mapper[key]) }));
    } catch (e) {
      this.loaded.delete(key);
      console.error(`Purchase: could not load ${key}`, e);
    }
  }

  /** Every page of a paginated list ({data, pagination: {last_page}}). */
  private fetchAll(path: string, onSummary?: (summary: Record<string, any>) => void): Observable<any[]> {
    const page = (n: number) => (this.api.GET(`${path}?per_page=200&page=${n}`) as Observable<any>).pipe(
      map(res => {
        if (n === 1 && res?.summary) onSummary?.(res.summary);
        return res;
      }),
    );
    return page(1).pipe(
      expand(res => {
        const current = Number(res?.pagination?.current_page ?? 1);
        return current < Number(res?.pagination?.last_page ?? 1) ? page(current + 1) : EMPTY;
      }),
      reduce((all: any[], res: any) => [...all, ...((res?.data ?? []) as any[])], []),
    );
  }

  /** Centred success popup (same look as ToastService.success): resolves once the user presses OK. */
  private confirmed(title: string): Promise<unknown> {
    return Swal.fire({ icon: 'success', title, confirmButtonText: 'OK', confirmButtonColor: '#6C63FF' });
  }

  /** Runs a request; shows the server's success popup or error (incl. validation messages). Null on failure. */
  private async send(method: 'GET' | 'POST' | 'PUT', path: string, body: unknown, toast = true): Promise<any | null> {
    try {
      const call = method === 'GET' ? this.api.GET(path) : method === 'POST' ? this.api.POST(path, body) : this.api.PUT(path, body);
      const res = await firstValueFrom(call as Observable<any>);
      // Every save / update / delete / status change confirms in the same centred popup as the rest of the app (icon, title, OK).
      if (toast && method !== 'GET') void this.confirmed(res?.message || 'Saved successfully');
      return res;
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'Not saved', html: errorHtml(e), confirmButtonColor: '#6C63FF' });
      return null;
    }
  }

  /** Bell notification for every product that dropped under the threshold at a store. */
  private checkLowStock(storeKey: string, productIds: string[]): void {
    for (const productId of new Set(productIds)) {
      const qty = this.storeQtyByKey(storeKey, productId);
      if (qty >= this.threshold()) continue;
      const name = this.stock().find(b => b.productId === productId)?.productName ?? 'Product';
      this.notifications.add({ type: 'stock', title: 'Low stock alert', message: `${name} is running low at ${this.storeName(storeKey)} (${qty} units left).`, link: '/app/inventory/stock' });
    }
  }
}

// ---- API -> model mappers ----------------------------------------------------------------------

const num = (v: unknown) => Number(v) || 0;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function errorHtml(e: unknown): string {
  const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  if (e instanceof HttpErrorResponse) {
    const body = e.error ?? {};
    const details = body.errors && typeof body.errors === 'object' && !Array.isArray(body.errors)
      ? Object.values(body.errors as Record<string, string[]>).flat().filter(m => typeof m === 'string')
      : [];
    const message = (details.length ? details : [body.message || e.message || 'Something went wrong.']).slice(0, 6);
    return message.map(m => esc(String(m))).join('<br>');
  }
  return esc(e instanceof Error ? e.message : 'Something went wrong.');
}

/** "branch:9" -> the type + id pair the API takes for a requesting branch / franchise. */
function unitPair(key: string): { branch_or_franchise_type: string | null; branch_or_franchise_id: number | null } {
  const ref = parseUnitKey(key);
  return { branch_or_franchise_type: ref?.type ?? null, branch_or_franchise_id: ref?.id ?? null };
}

function toRequest(r: any): PurchaseRequest {
  return {
    id: str(r.id), requestNo: r.request_no, branch: r.branch?.name ?? '-', branchKey: unitKey(r.branch_or_franchise_type, r.branch_or_franchise_id) || null,
    vendorId: r.vendor_id ?? null, vendorName: r.vendor_name ?? '-', requestedBy: r.requested_by ?? '-',
    requestedAt: r.requested_at, requiredBy: r.required_by ?? null, priority: r.priority, remarks: r.remarks ?? '',
    status: r.status as PurchaseRequestStatus, reviewedBy: r.reviewed_by ?? undefined, reviewedAt: r.reviewed_at ?? undefined,
    reviewRemarks: r.review_remarks ?? undefined, poId: r.po_id ? str(r.po_id) : undefined,
    items: ((r.items ?? []) as any[]).map(i => ({
      productId: str(i.product_id), productCode: i.product_code, hsnCode: i.hsn_code ?? null, productName: i.product_name, unitPrice: num(i.unit_price),
      gstPercent: num(i.gst_percent), requestedQty: num(i.qty), stockSentQty: num(i.stock_sent_qty), receivedQty: 0,
    })),
  };
}

function toDelivery(d: any): VendorDelivery {
  return { id: d.id, channel: d.channel, recipient: d.recipient, status: d.status, error: d.error ?? null, sentAt: d.sent_at ?? null };
}

function toQuote(q: any): VendorQuote {
  return {
    id: q.id, vendorId: q.vendor?.id, vendorName: q.vendor?.name ?? '-', vendorEmail: q.vendor?.email ?? null, vendorPhone: q.vendor?.phone ?? null,
    quoteNo: q.quote_no, quoteDate: q.quote_date, validTill: q.valid_till ?? null, total: num(q.total), status: q.status,
    complete: !!q.complete, expired: !!q.expired, lowest: !!q.lowest, hasFile: !!q.has_file, remarks: q.remarks ?? null, addedBy: q.added_by ?? null,
    items: ((q.items ?? []) as any[]).map(i => ({ productId: str(i.product_id), productName: i.product_name, qty: num(i.qty), quotedPrice: num(i.quoted_price), gstPercent: num(i.gst_percent), amount: num(i.amount) })),
  };
}

function toRevision(r: any): PriceRevision {
  return {
    id: r.id, vendorName: r.vendor_name ?? null, quoteNo: r.quote_no, quoteDate: r.quote_date, remarks: r.remarks ?? null, status: r.status, hasFile: !!r.has_file,
    submittedBy: r.submitted_by ?? null, submittedAt: r.submitted_at, reviewedBy: r.reviewed_by ?? null, reviewedAt: r.reviewed_at ?? null, reviewRemarks: r.review_remarks ?? null,
    items: ((r.items ?? []) as any[]).map(i => ({ productId: str(i.product_id), productName: i.product_name, productCode: i.product_code, oldPrice: num(i.old_price), newPrice: num(i.new_price), gstPercent: i.gst_percent == null ? null : num(i.gst_percent) })),
  };
}

function toOrder(o: any): PurchaseOrder {
  return {
    id: str(o.id), poNo: o.po_no, invoiceNo: o.invoice_no, requestId: str(o.request_id), requestNo: o.request_no ?? '-',
    branch: o.branch?.name ?? '-', vendorId: o.vendor_id ?? null, vendorName: o.vendor_name ?? '-', orderedAt: o.ordered_at, createdAt: o.created_at,
    approvedBy: o.approved_by ?? '-', expectedAt: o.expected_at ?? null, status: o.status as PurchaseOrderStatus, source: o.source ?? null,
    closeReason: o.close_reason ?? null, closedBy: o.closed_by ?? null, closedAt: o.closed_at ?? null,
    canEdit: !!o.can_edit, canEditQty: !!o.can_edit_qty, canInward: !!o.can_inward, canCancel: !!o.can_cancel, canClose: !!o.can_close,
    deliveries: ((o.deliveries ?? []) as any[]).map(toDelivery),
    items: ((o.items ?? []) as any[]).map((i): PurchaseLineItem => ({
      id: str(i.id), productId: str(i.product_id), productCode: i.product_code, hsnCode: i.hsn_code ?? null, productName: i.product_name,
      unitPrice: num(i.unit_price), gstPercent: num(i.gst_percent), requestedQty: num(i.requested_qty), receivedQty: num(i.received_qty),
      closedQty: num(i.closed_qty), pendingQty: num(i.pending_qty), batchNo: i.batch_no,
    })),
  };
}

function toInwardLine(l: any): InwardLine {
  return {
    productId: str(l.product_id), productName: l.product_name, productCode: l.product_code ?? null,
    productType: l.product_type === 'Miscellaneous' ? 'Miscellaneous' : 'Consumables', batchNo: l.batch_no ?? '', mfgDate: l.mfg_date ?? null,
    expiryDate: l.expiry_date ?? null, orderedQty: num(l.ordered_qty), previousQty: num(l.previous_qty), receivedQty: num(l.received_qty),
    damagedQty: num(l.damaged_qty), freeQty: num(l.free_qty), unitPrice: num(l.unit_price), discountPercent: num(l.discount_percent),
    gstPercent: num(l.gst_percent), sellingPrice: l.selling_price === null || l.selling_price === undefined ? null : num(l.selling_price),
    lineTotal: num(l.line_total),
  };
}

function toInward(g: any): GoodsInward {
  return {
    id: str(g.id), grnNo: g.grn_no, poId: str(g.po_id), poNo: g.po_no ?? '-', vendorName: g.vendor_name ?? '-',
    store: g.store ?? CENTRAL_STORE, storeKey: g.store_key ?? CENTRAL_STORE_KEY, receivedBy: g.received_by ?? '-', receivedAt: g.received_at, createdAt: g.created_at,
    vendorInvoiceNo: g.vendor_invoice_no ?? '', isPartial: !!g.is_partial, noteId: g.note_id ? str(g.note_id) : undefined,
    noteNo: g.note_no ?? undefined, status: (g.status ?? 'Posted') as DocumentStatus, billDate: g.bill_date ?? null,
    freight: num(g.freight), otherCharges: num(g.other_charges), cashDiscount: num(g.cash_discount), roundOff: num(g.round_off),
    netAmount: num(g.net_amount), remarks: g.remarks ?? '', cancelReason: g.cancel_reason ?? null, canCancel: !!g.can_cancel,
    lines: ((g.lines ?? []) as any[]).map(toInwardLine),
  };
}

function toReturn(r: any): PurchaseReturn {
  return {
    id: str(r.id), returnNo: r.return_no, grnId: str(r.grn_id), grnNo: r.grn_no ?? '-', poNo: r.po_no ?? '-',
    vendorName: r.vendor_name ?? '-', store: r.store ?? CENTRAL_STORE, storeKey: r.store_key ?? CENTRAL_STORE_KEY, reason: r.reason,
    returnType: (r.return_type ?? 'Debit Note') as PurchaseReturnType, remarks: r.remarks ?? '', returnedBy: r.returned_by ?? '-',
    returnedAt: r.returned_at, createdAt: r.created_at, noteId: r.note_id ? str(r.note_id) : undefined, noteNo: r.note_no ?? undefined,
    status: (r.status ?? 'Posted') as DocumentStatus, cancelReason: r.cancel_reason ?? null, canCancel: !!r.can_cancel,
    lines: ((r.lines ?? []) as any[]).map(l => ({ productId: str(l.product_id), productName: l.product_name, batchNo: l.batch_no, qty: num(l.qty), unitPrice: num(l.unit_price) })),
  };
}

function toNote(n: any): VendorNote {
  return {
    id: str(n.id), noteNo: n.note_no, type: n.type as VendorNoteType, vendorId: n.vendor_id ?? null, vendorName: n.vendor_name ?? '-',
    poNo: n.po_no ?? '-', grnNo: n.grn_no ?? '-', returnNo: n.return_no ?? undefined, reason: n.reason ?? '', amount: num(n.amount),
    createdAt: n.created_at, status: n.status as VendorNoteStatus,
  };
}

function toBatch(b: any): StockBatch {
  return {
    id: str(b.id), store: b.store ?? CENTRAL_STORE, storeKey: b.store_key ?? CENTRAL_STORE_KEY, productId: str(b.product_id), productCode: b.product_code ?? '',
    productName: b.product_name, batchNo: b.batch_no, expiryDate: b.expiry_date ?? null, qty: num(b.qty), unitPrice: num(b.unit_price),
    sellingPrice: b.selling_price === null || b.selling_price === undefined ? null : num(b.selling_price),
  };
}

function toTransfer(t: any): StockTransfer {
  return {
    id: str(t.id), transferNo: t.transfer_no, kind: t.kind === 'Return' ? 'Return' : 'Transfer', status: t.status as TransferStatus,
    fromStoreKey: t.from_store_key ?? CENTRAL_STORE_KEY, fromStore: t.from_store, toStoreKey: t.to_store_key ?? CENTRAL_STORE_KEY, toStore: t.to_store,
    qty: num(t.qty), acceptedQty: num(t.accepted_qty), rejectedQty: num(t.rejected_qty), pendingQty: num(t.pending_qty),
    transferredBy: t.transferred_by ?? '-', transferredAt: t.transferred_at, remarks: t.remarks ?? '',
    receivedBy: t.received_by ?? null, receivedAt: t.received_at ?? null, cancelReason: t.cancel_reason ?? null,
    canReceive: !!t.can_receive, canCancel: !!t.can_cancel,
    lines: ((t.lines ?? []) as any[]).map(l => ({
      id: str(l.id), productId: str(l.product_id), productName: l.product_name, batchNo: l.batch_no, expiryDate: l.expiry_date ?? null,
      qty: num(l.qty), acceptedQty: num(l.accepted_qty), rejectedQty: num(l.rejected_qty), pendingQty: num(l.pending_qty),
      rejectReason: l.reject_reason ?? null,
    })),
  };
}
