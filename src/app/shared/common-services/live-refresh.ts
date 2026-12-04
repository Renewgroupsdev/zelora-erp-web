import { DestroyRef, inject } from '@angular/core';
import { debounceTime, filter } from 'rxjs';
import { BellRealtimeService } from './bell-realtime.service';

/**
 * Re-reads a list page whenever a record of one of its tables changes anywhere (another role moved a status, an employee
 * withdrew a request, a lead was updated...). Call it from a field initializer or the constructor of the page:
 *
 *   private readonly live = liveRefresh(['customer_leads'], () => this.loadLeadData(true));
 *
 * `reload` should be the page's quiet reload (no loader), so only the changed row visibly updates. The server pushes
 * `record:<table>` over the socket; nothing polls. After a socket reconnect every page re-reads once.
 */
export function liveRefresh(tables: string[], reload: () => void): void {
  const realtime = inject(BellRealtimeService);
  const sub = realtime.record$.pipe(filter(c => c.table === '*' || tables.includes(c.table)), debounceTime(800)).subscribe(() => reload());
  inject(DestroyRef).onDestroy(() => sub.unsubscribe());
}
