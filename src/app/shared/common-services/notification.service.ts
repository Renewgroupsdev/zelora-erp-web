import { Injectable, computed, signal } from '@angular/core';
import type { SittingTransfer } from '../models/appointment-flow.model';

export type NotificationType = 'lead' | 'appointment' | 'stock' | 'discount' | 'manager' | 'purchase' | 'hr' | 'accounts' | 'chat' | 'support';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  timestamp: Date;
  read: boolean;
  /** Route to navigate to when the notification is clicked, if any. */
  link?: string;
  /** Something other than a route to do when it is clicked (the navbar handles it), e.g. open a discount request to decide it. */
  action?: { kind: 'discount-review'; id: number } | { kind: 'sitting-transfer'; transfer: SittingTransfer } | { kind: 'reassign-leads'; telecallerId: number; telecallerName: string; leadIds: number[] }
    | { kind: 'central-restock'; productId: string; productName: string; qty: number; threshold: number };
}

const ICONS: Record<NotificationType, string> = {
  lead: 'bi-person-plus',
  appointment: 'bi-calendar-check',
  stock: 'bi-box-seam',
  discount: 'bi-percent',
  manager: 'bi-person-check',
  purchase: 'bi-cart-check',
  hr: 'bi-people',
  accounts: 'bi-cash-coin',
  chat: 'bi-chat-dots',
  support: 'bi-headset',
};

const COLORS: Record<NotificationType, string> = {
  lead: 'notification-icon-green',
  appointment: 'notification-icon-blue',
  stock: 'notification-icon-orange',
  discount: 'notification-icon-purple',
  manager: 'notification-icon-teal',
  purchase: 'notification-icon-blue',
  hr: 'notification-icon-teal',
  accounts: 'notification-icon-green',
  chat: 'notification-icon-purple',
  support: 'notification-icon-blue',
};

/**
 * Central place notifications get pushed from (a discount applied while booking,
 * a new lead saved, low stock, etc.) and the single source the bell icon reads
 * from, so "3 unread" always matches what's actually in the list.
 */
@Injectable({
  providedIn: 'root',
})
export class NotificationService {
  /** Starts empty: only real alerts (pushed with add() or synced from the API) appear in the bell. */
  private readonly _notifications = signal<AppNotification[]>([]);

  readonly notifications = this._notifications.asReadonly();
  readonly unreadCount = computed(() => this._notifications().filter((n) => !n.read).length);

  icon(type: NotificationType): string {
    return ICONS[type];
  }

  colorClass(type: NotificationType): string {
    return COLORS[type];
  }

  add(notification: { type: NotificationType; title: string; message: string; link?: string }): void {
    const entry: AppNotification = {
      id: `NTF-${Date.now()}-${Math.round(Math.random() * 1000)}`,
      timestamp: new Date(),
      read: false,
      ...notification,
    };

    this._notifications.update((list) => [entry, ...list]);
  }

  /**
   * Pending discount requests (GET appointment-flow/discount-requests) as notifications for the branch manager. Each
   * request has one notification (id DISC-<id>) that keeps its read state while it stays pending and disappears once it
   * is decided. Returns how many requests are new since the last sync (the caller may alert on them).
   */
  /** Vendor price revisions waiting for the admin (id REV-<id>); they leave the bell once accepted or rejected. Returns how many are new. */
  syncPriceRevisions(revisions: { id: number; poNo: string; vendor: string; items: number; by: string; at: Date }[]): number {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('REV-')).map(n => n.id));
    const keep = new Set(revisions.map(r => `REV-${r.id}`));
    const fresh = revisions.filter(r => !known.has(`REV-${r.id}`));

    this._notifications.update(list => [
      ...fresh.map((r): AppNotification => ({
        id: `REV-${r.id}`,
        type: 'purchase',
        title: `Vendor price revision on ${r.poNo}`,
        message: `${r.vendor} sent a revised proforma (${r.items} product${r.items === 1 ? '' : 's'}) via ${r.by}. Accept it to update the product prices.`,
        timestamp: r.at,
        read: false,
        link: '/app/inventory/purchase-orders',
      })),
      ...list.filter(n => !n.id.startsWith('REV-') || keep.has(n.id)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh.length;
  }

  /**
   * Manpower requests waiting for budget approval (HR / Admin / Super Admin), one notification each (id MPR-<id>). It keeps its read
   * state while the request is pending and leaves the bell once it is approved or rejected. Returns how many are new.
   */
  syncManpowerApprovals(requests: { id: number; requestNo: string; designation: string; branch: string; positions: number; by: string; at: Date }[]): number {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('MPR-')).map(n => n.id));
    const keep = new Set(requests.map(r => `MPR-${r.id}`));
    const fresh = requests.filter(r => !known.has(`MPR-${r.id}`));

    this._notifications.update(list => [
      ...fresh.map((r): AppNotification => ({
        id: `MPR-${r.id}`,
        type: 'hr',
        title: `Manpower request ${r.requestNo} needs budget approval`,
        message: `${r.by} asked for ${r.positions} ${r.designation}${r.branch ? ' at ' + r.branch : ''}. Approved requests become open vacancies.`,
        timestamp: r.at,
        read: false,
        link: '/app/hr/recruitment',
      })),
      ...list.filter(n => !n.id.startsWith('MPR-') || keep.has(n.id)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh.length;
  }

  /**
   * Leave / permission requests waiting for approval (HR and the branch manager), one notification each (id LVR-<id>). It keeps its
   * read state while the request is pending and leaves the bell once it is approved, rejected or withdrawn. Returns how many are new.
   */
  syncLeaveApprovals(requests: { id: number; requestNo: string; kind: 'Leave' | 'Permission'; leaveType: string; employee: string; branch: string; from: string; to: string; at: Date }[]): number {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('LVR-')).map(n => n.id));
    const keep = new Set(requests.map(r => `LVR-${r.id}`));
    const fresh = requests.filter(r => !known.has(`LVR-${r.id}`));

    this._notifications.update(list => [
      ...fresh.map((r): AppNotification => ({
        id: `LVR-${r.id}`,
        type: 'hr',
        title: `${r.kind} request ${r.requestNo} needs approval`,
        message: `${r.employee}${r.branch ? ' (' + r.branch + ')' : ''} applied for ${r.kind === 'Leave' ? r.leaveType || 'leave' : 'permission'}`
          + `${r.from ? ' on ' + r.from : ''}${r.to && r.to !== r.from ? ' to ' + r.to : ''}. Click to approve or reject.`,
        timestamp: r.at,
        read: false,
        link: '/app/hr/leave-permission',
      })),
      ...list.filter(n => !n.id.startsWith('LVR-') || keep.has(n.id)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh.length;
  }

  /** Purchase requests waiting for the head office (one notification each, id PRQ-<id>); it leaves the bell once the request is decided. Returns how many are new. */
  syncPurchaseApprovals(requests: { id: string; requestNo: string; branch: string; items: number; by: string; at: Date; urgent?: boolean }[]): { fresh: number; urgent: number } {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('PRQ-')).map(n => n.id));
    const keep = new Set(requests.map(r => `PRQ-${r.id}`));
    const fresh = requests.filter(r => !known.has(`PRQ-${r.id}`));

    this._notifications.update(list => [
      ...fresh.map((r): AppNotification => ({
        id: `PRQ-${r.id}`,
        type: 'purchase',
        title: `Purchase request ${r.requestNo} needs approval`,
        message: `${r.by} (${r.branch}) requested ${r.items} product${r.items === 1 ? '' : 's'}. Compare the vendor quotes and approve.`,
        timestamp: r.at,
        read: false,
        link: '/app/inventory/purchase-requests',
      })),
      ...list.filter(n => !n.id.startsWith('PRQ-') || keep.has(n.id)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return { fresh: fresh.length, urgent: fresh.filter(r => r.urgent).length };
  }

  /**
   * Central Store products under the low-stock threshold (head office / admin / super admin), one notification each (id LSC-<product>).
   * It keeps its read state while the product stays low and leaves the bell once the stock is back up. Returns how many are new.
   */
  syncCentralLowStock(items: { productId: string; productName: string; qty: number }[], threshold: number): number {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('LSC-')).map(n => n.id));
    const byId = new Map(items.map(i => [`LSC-${i.productId}`, i]));
    const fresh = items.filter(i => !known.has(`LSC-${i.productId}`));
    const toNotification = (i: (typeof items)[number], read = false, at = new Date()): AppNotification => ({
      id: `LSC-${i.productId}`,
      type: 'stock',
      title: i.qty <= 0 ? `Central Store: ${i.productName} is out of stock` : `Central Store low stock: ${i.productName}`,
      message: (i.qty <= 0 ? 'No units left' : `Only ${i.qty} unit${i.qty === 1 ? '' : 's'} left`)
        + ` (minimum ${threshold}). Click to create a purchase order and restock it.`,
      timestamp: at,
      read,
      // opens the purchase request form for this product; approving it raises the purchase order
      action: { kind: 'central-restock', productId: i.productId, productName: i.productName, qty: i.qty, threshold },
    });

    this._notifications.update(list => [
      ...fresh.map(i => toNotification(i)),
      // known ones keep their read state / time but show the current qty
      ...list.filter(n => !n.id.startsWith('LSC-') || byId.has(n.id))
        .map(n => (n.id.startsWith('LSC-') ? toNotification(byId.get(n.id)!, n.read, n.timestamp) : n)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh.length;
  }

  /** Sitting transfers waiting for this branch's doctors (id STX-<id>); each leaves the bell once accepted / declined. Returns the new ones. */
  syncSittingTransfers(requests: SittingTransfer[]): SittingTransfer[] {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('STX-')).map(n => n.id));
    const keep = new Set(requests.map(r => `STX-${r.id}`));
    const fresh = requests.filter(r => !known.has(`STX-${r.id}`));

    this._notifications.update(list => [
      ...fresh.map((r): AppNotification => ({
        id: `STX-${r.id}`,
        type: 'appointment',
        title: 'Sitting transfer request',
        message: `${r.from_branch} asks your branch to take sitting ${r.sitting_no} of ${r.customer ?? 'a customer'}'s ${r.treatment ?? 'treatment'} on ${r.scheduled_date} ${r.scheduled_time ?? ''}. Accept and choose a doctor.`,
        timestamp: r.requested_at ? new Date(r.requested_at) : new Date(),
        read: false,
        action: { kind: 'sitting-transfer', transfer: r },
      })),
      ...list.filter(n => !n.id.startsWith('STX-') || keep.has(n.id)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh;
  }

  syncDiscountRequests<T extends { id: number; customer: string; treatments: string; subtotal: number; asked: string; requestedBy: string; at: Date }>(requests: T[]): T[] {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('DISC-')).map(n => n.id));
    const keep = new Map(requests.map(r => [`DISC-${r.id}`, r]));
    const fresh = requests.filter(r => !known.has(`DISC-${r.id}`));

    this._notifications.update(list => [
      ...fresh.map((r): AppNotification => ({
        id: `DISC-${r.id}`,
        type: 'discount',
        title: 'Discount approval needed',
        message: `${r.requestedBy} asked ${r.asked} off ${r.customer}'s ${r.treatments} (total ₹${r.subtotal.toLocaleString('en-IN')}).`,
        timestamp: r.at,
        read: false,
        action: { kind: 'discount-review', id: r.id },
      })),
      ...list.filter(n => !n.id.startsWith('DISC-') || keep.has(n.id)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh;
  }

  /**
   * Telecallers absent today who still hold open leads (GET telephony/leads/absent-alerts), one notification each
   * (id ABS-<telecaller>-<date>) asking the branch manager to reassign them. It keeps its read state while the
   * telecaller stays absent with leads and disappears once the leads are reassigned. Returns how many are new.
   */
  syncAbsentTelecallers<T extends { telecaller_id: number; telecaller_name: string; state: string; date: string; leads_count: number; due_today: number; lead_ids: number[] }>(alerts: T[]): T[] {
    const known = new Set(this._notifications().filter(n => n.id.startsWith('ABS-')).map(n => n.id));
    const byId = new Map(alerts.map(a => [`ABS-${a.telecaller_id}-${a.date}`, a]));
    const fresh = alerts.filter(a => !known.has(`ABS-${a.telecaller_id}-${a.date}`));
    const toNotification = (a: (typeof alerts)[number], read = false): AppNotification => ({
      id: `ABS-${a.telecaller_id}-${a.date}`,
      type: 'manager',
      title: `${a.telecaller_name} is ${a.state === 'on_leave' ? 'on leave' : 'absent'} today`,
      message: `${a.leads_count} lead${a.leads_count === 1 ? '' : 's'} to follow up` + (a.due_today ? ` (${a.due_today} due today)` : '')
        + ' - reassign them to a telecaller who is in.',
      timestamp: new Date(),
      read,
      action: { kind: 'reassign-leads', telecallerId: a.telecaller_id, telecallerName: a.telecaller_name, leadIds: a.lead_ids },
    });

    this._notifications.update(list => [
      ...fresh.map(a => toNotification(a)),
      // Known ones keep their read state / time but take the current lead list.
      ...list.filter(n => !n.id.startsWith('ABS-') || byId.has(n.id))
        .map(n => (n.id.startsWith('ABS-') ? { ...toNotification(byId.get(n.id)!, n.read), timestamp: n.timestamp } : n)),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));

    return fresh;
  }

  /** Set by the bell service: a stored (server-side) notification was read here -> save it ('ALL' = mark every one read). */
  persistRead: ((id: string) => void) | null = null;

  /**
   * Support ticket notifications of this login (GET support/notifications), one bell entry each (id SUP-<id>). The server is the
   * source of truth for their read state and order, so every call replaces the previous support entries (no duplicates).
   */
  replaceSupport(items: AppNotification[]): void {
    this._notifications.update((list) => [...items, ...list.filter((n) => !n.id.startsWith('SUP-'))].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()));
  }

  markRead(id: string): void {
    const was = this._notifications().find((n) => n.id === id);
    this._notifications.update((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
    if (was && !was.read && id.startsWith('SUP-')) this.persistRead?.(id);
  }

  markAllRead(): void {
    const hadSupport = this._notifications().some((n) => n.id.startsWith('SUP-') && !n.read);
    this._notifications.update((list) => list.map((n) => ({ ...n, read: true })));
    if (hadSupport) this.persistRead?.('ALL');
  }

  relativeTime(date: Date): string {
    const diffMs = Date.now() - date.getTime();
    const minutes = Math.floor(diffMs / 60000);

    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;

    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }
}
