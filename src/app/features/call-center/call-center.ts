import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ModuleTab, ModuleTabs } from '../../shared/components/module-tabs/module-tabs';
import { Subscription, interval, of, startWith, switchMap } from 'rxjs';
import { SOCKET_ONLY } from '../../shared/common-services/realtime-mode';
import { TelephonyService } from '../../core/telephony/telephony.service';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { AuthService } from '../../core/auth/auth.service';
import { isTelecallerRole } from '../../core/auth/auth.model';
import { Dialer } from './dialer/dialer';

@Component({
  selector: 'app-call-center',
  standalone: true,
  imports: [RouterOutlet, ModuleTabs],
  templateUrl: './call-center.html',
  styleUrls: ['../../shared/styles/erp-page.scss', './call-center.scss'],
})
export class CallCenter implements OnInit, OnDestroy {
  private readonly api = inject(ApiDataService);
  private readonly telephony = inject(TelephonyService);
  private readonly auth = inject(AuthService);

  readonly unreadAlerts = signal(0);
  readonly isBranchHeadView = computed(() => !isTelecallerRole(this.auth.currentUser()));
  private subs = new Subscription();

  /** Same numbered chevron strip as HR Management. */
  readonly tabs = computed<ModuleTab[]>(() => {
    const tabs: ModuleTab[] = [
      { label: 'Overview', icon: 'bi-speedometer2', path: '/app/call-center', exact: true },
      { label: 'Call History', icon: 'bi-clock-history', path: '/app/call-center/history' },
    ];
    if (this.isBranchHeadView()) {
      tabs.push(
        { label: 'Branch Alerts', icon: 'bi-bell', path: '/app/call-center/missed', badge: this.unreadAlerts(), warn: true },
        { label: 'Telecallers', icon: 'bi-people', path: '/app/call-center/telecallers' },
      );
    }
    return tabs;
  });

  ngOnInit(): void {
    if (!this.isBranchHeadView()) return;

    this.subs.add(
      (SOCKET_ONLY ? of(0) : interval(30000)).pipe( // socket-only: read once, then on saved outcomes
        startWith(0),
        switchMap(() => this.api.GET(`${ApiRoutesConstants.CALL_ALERT_LIST}?status=unread`))
      ).subscribe({
        next: (response: any) => this.unreadAlerts.set(Number(response?.unread ?? response?.data?.data?.length ?? 0)),
        error: () => undefined,
      })
    );

    this.subs.add(this.telephony.outcomeSaved$.subscribe(() => this.refreshAlertCount()));
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  refreshAlertCount(): void {
    this.api.GET(`${ApiRoutesConstants.CALL_ALERT_LIST}?status=unread`).subscribe({
      next: (response: any) => this.unreadAlerts.set(Number(response?.unread ?? response?.data?.data?.length ?? 0)),
      error: () => undefined,
    });
  }
}
