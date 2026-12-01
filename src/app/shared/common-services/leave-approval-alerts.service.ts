import { Injectable, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { ApiDataService } from '../../core/http/api.service';
import { AuthService } from '../../core/auth/auth.service';
import { AlertStackService } from './alert-stack.service';
import { ApiRoutesConstants } from './api-route-constants';
import { BellRealtimeService } from './bell-realtime.service';
import { SOCKET_ONLY } from './realtime-mode';
import { NotificationService } from './notification.service';

const POLL_MS = 30_000;
/** Only these logins get the leave / permission approval alert: HR, and the branch manager / head of the employee's branch. */
const APPROVER_ROLES = ['super_admin', 'admin', 'hr', 'branch_manager', 'branch_head'];

/**
 * Leave and permission requests waiting for approval, shown in the notification bell (and as an alert card when a new one
 * arrives) for HR and Branch Managers (plus Admin / Super Admin). The list API already limits what each login can see.
 */
@Injectable({ providedIn: 'root' })
export class LeaveApprovalAlertsService {
  private readonly api = inject(ApiDataService);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly alertStack = inject(AlertStackService);
  private readonly realtime = inject(BellRealtimeService);
  private timer: ReturnType<typeof setInterval> | null = null;
  private live?: Subscription;
  private lastReadAt = 0;

  start(): void {
    if (this.timer) return;
    // WebSocket first: the server says `leave` the moment a request is raised / decided; the poll is only a safety net
    // (every 5 min while the socket is live, every 30 s when it is down)
    this.timer = setInterval(() => { if (!this.realtime.skipPoll(this.lastReadAt)) this.refresh(); }, POLL_MS);
    this.live = this.realtime.topic$.subscribe(t => { if (t === 'leave' || t === 'all') this.refresh(); });
    if (!SOCKET_ONLY) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refresh(); });
    this.refresh();
    setTimeout(() => this.refresh(), 1500); // the first call can run before the session is ready
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.live?.unsubscribe();
    this.live = undefined;
    this.notifications.syncLeaveApprovals([]);
  }

  private mayApprove(): boolean {
    const slug = this.auth.currentUser()?.role?.slug ?? '';
    return APPROVER_ROLES.includes(slug) && this.auth.hasActionAccess('approve-leave');
  }

  refresh(): void {
    if (!this.auth.isAuthenticated()) return this.stop();
    if (document.visibilityState === 'hidden') return;
    if (!this.mayApprove()) {
      this.notifications.syncLeaveApprovals([]);
      return;
    }

    this.lastReadAt = Date.now();
    this.api.GET(`${ApiRoutesConstants.HR_LEAVE_REQUESTS}?status[]=Pending&per_page=50`).subscribe({
      next: (res: any) => {
        const rows: any[] = res?.data?.data ?? res?.data ?? [];
        const fresh = this.notifications.syncLeaveApprovals(rows.map(r => ({
          id: Number(r.id),
          requestNo: String(r.request_no ?? ''),
          kind: r.kind === 'Permission' ? 'Permission' : 'Leave',
          leaveType: String(r.leave_type ?? ''),
          employee: String(r.employee?.name ?? 'An employee'),
          branch: String(r.employee?.branch?.name ?? r.employee?.branch ?? ''),
          from: String(r.from_date ?? ''),
          to: String(r.to_date ?? ''),
          at: r.created_at ? new Date(r.created_at) : new Date(),
        })));
        if (fresh > 0) {
          this.alertStack.show({
            tone: 'info', icon: 'bi-calendar2-check', duration: 9000, key: 'leave-approval', replace: true,
            title: fresh === 1 ? 'Leave / permission request waiting for approval' : `${fresh} leave / permission requests waiting for approval`,
            text: 'Open the notification bell and click it to approve or reject.',
          });
        }
      },
      error: () => { /* a role without access, or the API is down: the bell keeps what it has */ },
    });
  }
}
