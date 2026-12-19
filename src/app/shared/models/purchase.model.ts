/**
 * Purchase Management - request -> branch-head approval -> PO + invoice -> batch-wise inward -> central/branch stock,
 * with returns, credit/debit notes and two-step stock transfers. Data comes from the /api/purchase endpoints;
 * ids are kept as strings so table rows can carry them unchanged.
 */

export type PurchaseRequestStatus = 'Pending' | 'Approved' | 'Rejected';
/** Closed = short-closed (aborted) with the pending qty written off; Cancelled = nothing was ever received. */
export type PurchaseOrderStatus = 'Ordered' | 'Partially Received' | 'Received' | 'Closed' | 'Cancelled';
export type DocumentStatus = 'Posted' | 'Cancelled';
export type TransferStatus = 'In Transit' | 'Partially Received' | 'Received' | 'Cancelled';
export type VendorNoteType = 'Credit Note' | 'Debit Note';
export type VendorNoteStatus = 'Open' | 'Adjusted' | 'Cancelled';
export type Priority = 'Low' | 'Normal' | 'High' | 'Urgent';
export type PurchaseReturnType = 'Debit Note' | 'Replacement';

/** Fallback until /purchase/meta loads; the server value wins. */
export const LOW_STOCK_THRESHOLD = 10;
export const CENTRAL_STORE = 'Central Store';

/** Key of the Central Store; a branch / franchise store is "branch:9" / "franchise:7" (the API exchanges stores as these keys). */
export const CENTRAL_STORE_KEY = 'central';

/** A branch / franchise store, or the Central Store (key "central", type and id null). */
export interface StoreOption {
  key: string;
  type: 'branch' | 'franchise' | null;
  id: number | null;
  name: string;
}

export interface PurchaseMeta {
  stores: StoreOption[];
  branches: StoreOption[];
  vendors: { id: number; name: string }[];
  priorities: Priority[];
  returnReasons: string[];
  returnTypes: PurchaseReturnType[];
  transferRejectReasons: string[];
  lowStockThreshold: number;
  roundOffLimit: number;
  centralStore: string;
  canApprove: boolean;
  /** Head office / admin: may approve or reject purchase requests (vendor quotes -> PO). */
  canApproveRequests: boolean;
  /** The user's own branch / franchise as a store key, null when the user has none. */
  /** The user's own branch / franchise as a store key, null when the user has none. */
  userStoreKey: string | null;
}

export interface PurchaseLineItem {
  productId: string;
  productCode: string;
  hsnCode?: string | null;
  productName: string;
  unitPrice: number;
  gstPercent: number;
  requestedQty: number;
  /** Request line only: units already sent from stock (Central Store / nearby branch) - the PO orders only the rest. */
  stockSentQty?: number;
  /** Total accepted into stock so far across every inward against the PO. */
  receivedQty: number;
  /** PO line id (absent on a request line). */
  id?: string;
  /** Written off when the PO was closed. */
  closedQty?: number;
  /** requested - received - closed. */
  pendingQty?: number;
  /** Auto-generated when the request is approved and the PO is raised (empty on a request). */
  batchNo?: string;
}

export interface PurchaseRequest {
  id: string;
  requestNo: string;
  branch: string;
  /** "branch:9" | "franchise:7" (null when not set). */
  branchKey: string | null;
  vendorId: number | null;
  vendorName: string;
  requestedBy: string;
  requestedAt: string;
  requiredBy: string | null;
  priority: Priority;
  remarks: string;
  items: PurchaseLineItem[];
  status: PurchaseRequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewRemarks?: string;
  poId?: string;
}

export interface PurchaseOrder {
  id: string;
  poNo: string;
  invoiceNo: string;
  requestId: string;
  requestNo: string;
  branch: string;
  vendorId: number | null;
  vendorName: string;
  orderedAt: string;
  createdAt: string;
  approvedBy: string;
  expectedAt: string | null;
  items: PurchaseLineItem[];
  status: PurchaseOrderStatus;
  /** 'low_stock' = raised from Low Stock Replenishment (Central Store, least vendor price, no request / quote step). */
  source?: string | null;
  closeReason: string | null;
  closedBy: string | null;
  closedAt: string | null;
  /** Server-side action flags (reference: showeditpo / showaddinward / showcancelpo / showabortpo). */
  canEdit: boolean;
  canEditQty: boolean;
  canInward: boolean;
  canCancel: boolean;
  canClose: boolean;
  /** Latest sends of the invoice to the vendor (e-mail / WhatsApp). */
  deliveries?: VendorDelivery[];
}

export interface InwardLine {
  productId: string;
  productName: string;
  productCode?: string | null;
  /** Consumables need MFG + expiry dates on receipt; Miscellaneous items do not. */
  productType?: 'Consumables' | 'Miscellaneous';
  batchNo: string;
  mfgDate: string | null;
  expiryDate: string | null;
  orderedQty: number;
  /** Already received before this inward. */
  previousQty: number;
  receivedQty: number;
  damagedQty: number;
  /** Billed purchase rate (defaults to the PO rate). */
  unitPrice: number;
  /** Free units in the same batch: into stock, not billed, not counted against the PO. */
  freeQty: number;
  discountPercent: number;
  gstPercent: number;
  sellingPrice: number | null;
  /** received x rate x (1 - disc%) x (1 + GST%). */
  lineTotal: number;
}

export interface GoodsInward {
  id: string;
  grnNo: string;
  poId: string;
  poNo: string;
  vendorName: string;
  store: string;
  storeKey: string;
  receivedBy: string;
  receivedAt: string;
  createdAt: string;
  vendorInvoiceNo: string;
  lines: InwardLine[];
  /** Partial when any PO line is still short after this inward. */
  isPartial: boolean;
  noteId?: string;
  noteNo?: string;
  status: DocumentStatus;
  billDate: string | null;
  freight: number;
  otherCharges: number;
  cashDiscount: number;
  roundOff: number;
  netAmount: number;
  remarks: string;
  cancelReason: string | null;
  canCancel: boolean;
}

export const PURCHASE_RETURN_REASONS = [
  'Damaged / Defective',
  'Expired / Near Expiry',
  'Wrong Item Supplied',
  'Excess Supply',
  'Quality Issue',
  'Other',
] as const;
export type PurchaseReturnReason = typeof PURCHASE_RETURN_REASONS[number];

export interface PurchaseReturnLine {
  productId: string;
  productName: string;
  batchNo: string;
  qty: number;
  unitPrice: number;
}

/** Stock sent back to the vendor against a purchase inward (GRN); reduces store stock and raises a debit note. */
export interface PurchaseReturn {
  id: string;
  returnNo: string;
  grnId: string;
  grnNo: string;
  poNo: string;
  vendorName: string;
  store: string;
  storeKey: string;
  reason: PurchaseReturnReason;
  returnType: PurchaseReturnType;
  remarks: string;
  lines: PurchaseReturnLine[];
  returnedBy: string;
  returnedAt: string;
  createdAt: string;
  noteId?: string;
  noteNo?: string;
  status: DocumentStatus;
  cancelReason: string | null;
  canCancel: boolean;
}

export interface VendorNote {
  id: string;
  noteNo: string;
  type: VendorNoteType;
  vendorName: string;
  poNo: string;
  grnNo: string;
  /** Set when the note was raised from a purchase return. */
  returnNo?: string;
  vendorId?: number | null;
  reason: string;
  amount: number;
  createdAt: string;
  status: VendorNoteStatus;
}

export interface StockBatch {
  id: string;
  store: string;
  storeKey: string;
  productId: string;
  productCode: string;
  productName: string;
  batchNo: string;
  expiryDate: string | null;
  qty: number;
  unitPrice: number;
  sellingPrice: number | null;
}

export interface StockTransferLine {
  id: string;
  productId: string;
  productName: string;
  batchNo: string;
  expiryDate: string | null;
  /** Dispatched. */
  qty: number;
  acceptedQty: number;
  rejectedQty: number;
  /** Still in transit. */
  pendingQty: number;
  rejectReason: string | null;
}

/**
 * Two-step transfer (reference stock transfer / stock return): dispatched "In Transit", then the receiving store accepts
 * or rejects each line; rejected units go back to the source. Branch -> Central Store is a "Return".
 */
export interface StockTransfer {
  id: string;
  transferNo: string;
  kind: 'Transfer' | 'Return';
  status: TransferStatus;
  fromStoreKey: string;
  fromStore: string;
  toStoreKey: string;
  toStore: string;
  lines: StockTransferLine[];
  qty: number;
  acceptedQty: number;
  rejectedQty: number;
  pendingQty: number;
  transferredBy: string;
  transferredAt: string;
  remarks: string;
  receivedBy: string | null;
  receivedAt: string | null;
  cancelReason: string | null;
  canReceive: boolean;
  canCancel: boolean;
}

export interface PurchaseOption {
  id: string;
  code: string;
  name: string;
  hsnCode?: string | null;
  vendorId: number | null;
  unitPrice: number;
  gstPercent: number;
  /** Stock at the branch the list was filtered for (low-stock request form), else undefined. */
  stockQty?: number | null;
}

export interface LineTotals {
  subTotal: number;
  gst: number;
  grandTotal: number;
}

export function lineTotals(items: Pick<PurchaseLineItem, 'unitPrice' | 'gstPercent' | 'requestedQty'>[]): LineTotals {
  const subTotal = items.reduce((sum, i) => sum + i.unitPrice * i.requestedQty, 0);
  const gst = items.reduce((sum, i) => sum + (i.unitPrice * i.requestedQty * i.gstPercent) / 100, 0);
  return { subTotal, gst, grandTotal: subTotal + gst };
}

/** Status -> badge colour used by the purchase dialogs. */
export function statusTone(status: string): 'green' | 'orange' | 'red' | 'blue' | 'grey' {
  if (['Approved', 'Received', 'Posted', 'Adjusted', 'In Stock'].includes(status)) return 'green';
  if (['Pending', 'Partially Received', 'In Transit', 'Open', 'Low Stock'].includes(status)) return 'orange';
  if (['Rejected', 'Cancelled', 'Out of Stock'].includes(status)) return 'red';
  if (['Ordered'].includes(status)) return 'blue';
  return 'grey';
}

export function inr(value: number): string {
  return `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function displayDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** One vendor's proforma quote for a purchase request: every product priced; the head office approves with the least one. */
export interface VendorQuoteItem { productId: string; productName: string; qty: number; quotedPrice: number; gstPercent: number; amount: number }
export interface VendorQuote {
  id: number;
  vendorId: number;
  vendorName: string;
  vendorEmail: string | null;
  vendorPhone: string | null;
  quoteNo: string;
  quoteDate: string;
  validTill: string | null;
  total: number;
  status: 'Received' | 'Selected' | 'Not selected';
  /** Prices every product of the request. */
  complete: boolean;
  expired: boolean;
  /** The least complete, unexpired total. */
  lowest: boolean;
  hasFile: boolean;
  remarks: string | null;
  addedBy: string | null;
  items: VendorQuoteItem[];
}

/** A vendor worth asking for a request: supplies its products, with an estimated total (last quote, else master price). */
export interface VendorOption { vendorId: number; name: string; email: string | null; phone: string | null; estimate: number; covers: number; of: number; complete: boolean; quoted: boolean; lowest: boolean; lines: { productId: string; productName: string; qty: number; price: number; gstPercent: number; source: string }[] }

/** The PO invoice sent to the vendor (one row per channel and attempt). */
export interface VendorDelivery { id: number; channel: 'mail' | 'whatsapp'; recipient: string; status: 'sent' | 'failed'; error: string | null; sentAt: string | null }

/** A vendor changed prices after the PO; the revised proforma waits for the admin. */
export interface PriceRevisionItem { productId: string; productName: string; productCode: string; oldPrice: number; newPrice: number; gstPercent: number | null }
export interface PriceRevision {
  id: number;
  vendorName: string | null;
  quoteNo: string;
  quoteDate: string;
  remarks: string | null;
  status: 'Pending' | 'Accepted' | 'Rejected';
  hasFile: boolean;
  submittedBy: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewRemarks: string | null;
  items: PriceRevisionItem[];
}
export interface RevisionLine { productId: string; productName: string; productCode: string; unitPrice: number; gstPercent: number }

/** A nearby branch / franchise holding a product (Transfer Stock). */
export interface NearbyStoreOption {
  storeKey: string; name: string; city: string; state: string; sameCity: boolean; available: number;
  /** Straight-line km from the receiving store (null = a unit has no coordinates) and the zone it falls in. */
  distanceKm: number | null; zone: 'near' | 'far' | 'unknown';
}

/** One vendor's price for a low-stock product: its latest quote, else its last PO price, else the product master price. */
export interface LowStockVendorQuote {
  vendorId: number; vendorName: string; unitPrice: number; gstPercent: number;
  /** Unit price incl. GST - what the vendors are compared on. */
  amount: number;
  /** Where the price came from, e.g. "Quote Q-12", "Last PO PO-2026-0007", "Product master". */
  source: string; date: string | null;
  /** The vendor quote behind the price (null for a PO / product master price) and whether its proforma file is attached. */
  quoteId: number | null; hasFile: boolean;
}

/** A Central Store product under the low-stock level (ordered straight from a vendor from the bell alert). */
export interface LowStockRow {
  productId: string; productCode: string; productName: string; hsnCode: string;
  qty: number; onOrder: number; suggestedQty: number;
  /** Least vendor price (the pre-selected vendor's). */
  unitPrice: number; gstPercent: number;
  /** Least-price vendor (pre-selected). */
  vendorId: number | null; vendorName: string | null;
  usualVendorId: number | null; usualVendorName: string | null;
  /** Vendor prices, least first. */
  quotes: LowStockVendorQuote[];
  out: boolean;
}
