import { Component, OnInit, inject } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { RouterOutlet } from '@angular/router';
import { AutoModuleTabs } from '../../shared/components/module-tabs/auto-module-tabs';
import { WhatsAppContextService } from './whatsapp-context.service';

/**
 * Settings -> WhatsApp Business shell: the account / number switcher, then the module's page tabs (Roles &
 * Permissions -> module tabs), then the page.
 */
@Component({
  selector: 'app-whatsapp-shell',
  standalone: true,
  imports: [RouterOutlet, MatMenuModule, AutoModuleTabs],
  template: `
    <div class="wa-shell">
      <div class="wa-switcher" role="group" aria-label="WhatsApp account and number">
        <span class="wa-brand"><i class="bi bi-meta" aria-hidden="true"></i> Meta Connections</span>
        @if (ctx.accounts().length) {
          <button type="button" class="wa-dd" [matMenuTriggerFor]="accountMenu" [attr.aria-label]="'Account: ' + (ctx.account()?.name ?? 'All accounts')">
            <i class="bi bi-meta" aria-hidden="true"></i>
            <span class="wa-dd-value">{{ ctx.account()?.name ?? 'All accounts' }}</span>
            <i class="bi bi-chevron-down wa-dd-arrow" aria-hidden="true"></i>
          </button>
          <mat-menu #accountMenu="matMenu" class="wa-dd-panel" xPosition="before">
            <button mat-menu-item type="button" role="menuitemradio" [attr.aria-checked]="!ctx.accountId()" [class.on]="!ctx.accountId()" (click)="ctx.selectAccount(null)">
              <span class="wa-opt">
                <span class="wa-opt-mark"><i class="bi bi-collection" aria-hidden="true"></i></span>
                <span class="wa-opt-text"><strong>All accounts</strong><small>{{ ctx.accounts().length }} connected</small></span>
                <i class="bi bi-check2 wa-opt-check" aria-hidden="true"></i>
              </span>
            </button>
            @for (a of ctx.accounts(); track a.id) {
              <button mat-menu-item type="button" role="menuitemradio" [attr.aria-checked]="ctx.accountId() === a.id" [class.on]="ctx.accountId() === a.id" (click)="ctx.selectAccount(a.id)">
                <span class="wa-opt">
                  <span class="wa-opt-mark">{{ a.name.charAt(0) }}</span>
                  <span class="wa-opt-text">
                    <strong>{{ a.name }}</strong>
                    @if (a.status !== 'connected') { <small class="warn">Needs attention</small> }
                    @else { <small>{{ a.phone_numbers[0]?.display_phone_number ?? 'No number yet' }}{{ a.phone_numbers.length > 1 ? ' +' + (a.phone_numbers.length - 1) : '' }}</small> }
                  </span>
                  <i class="bi bi-check2 wa-opt-check" aria-hidden="true"></i>
                </span>
              </button>
            }
          </mat-menu>

          <button type="button" class="wa-dd" [matMenuTriggerFor]="numberMenu" [attr.aria-label]="'Business number: ' + (ctx.phoneNumber()?.label ?? 'All numbers')">
            <i class="bi bi-telephone" aria-hidden="true"></i>
            <span class="wa-dd-value">{{ ctx.phoneNumber()?.label ?? 'All numbers' }}</span>
            <i class="bi bi-chevron-down wa-dd-arrow" aria-hidden="true"></i>
          </button>
          <mat-menu #numberMenu="matMenu" class="wa-dd-panel" xPosition="before">
            <button mat-menu-item type="button" role="menuitemradio" [attr.aria-checked]="!ctx.phoneNumberId()" [class.on]="!ctx.phoneNumberId()" (click)="ctx.selectPhoneNumber(null)">
              <span class="wa-opt">
                <span class="wa-opt-mark"><i class="bi bi-collection" aria-hidden="true"></i></span>
                <span class="wa-opt-text"><strong>All numbers</strong><small>{{ ctx.phoneNumbers().length }} available</small></span>
                <i class="bi bi-check2 wa-opt-check" aria-hidden="true"></i>
              </span>
            </button>
            @for (p of ctx.phoneNumbers(); track p.id) {
              <button mat-menu-item type="button" role="menuitemradio" [attr.aria-checked]="ctx.phoneNumberId() === p.id" [class.on]="ctx.phoneNumberId() === p.id" (click)="ctx.selectPhoneNumber(p.id)">
                <span class="wa-opt">
                  <span class="wa-opt-mark"><i class="bi bi-telephone" aria-hidden="true"></i></span>
                  <span class="wa-opt-text"><strong>{{ p.label }}</strong>@if (p.is_default) { <small>Default number</small> }</span>
                  <i class="bi bi-check2 wa-opt-check" aria-hidden="true"></i>
                </span>
              </button>
            }
          </mat-menu>
        } @else if (ctx.loaded()) {
          <span class="wa-switch-empty">No account connected yet</span>
        }
      </div>
      <!-- the module's pages as tabs, as given to the role on Roles & Permissions (Settings -> WhatsApp Business) -->
      <app-auto-module-tabs />
      <router-outlet />
    </div>
  `,
  styles: [`
    /* Fill the page area exactly (the layout's <main> is the scroller): the inbox takes the space left under the switcher and
       tabs, so only the chat list / thread scroll and the page itself gets no second scrollbar. Taller pages still scroll. */
    :host { display: block; height: 100%; }
    .wa-shell { display: flex; flex-direction: column; gap: 14px; height: 100%; }
    .wa-switcher, app-auto-module-tabs { flex: none; }
    .wa-switcher {
      display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 10px 8px 14px;
      border: 1px solid var(--card-border); border-radius: 14px; background: var(--app-surface-solid);
    }
    .wa-brand { display: inline-flex; align-items: center; gap: 7px; margin-right: auto; font-weight: 700; font-size: 13px; color: var(--text-dark);
      i { color: #25d366; font-size: 17px; } }
    .wa-dd {
      display: inline-flex; align-items: center; gap: 8px; min-width: 210px; max-width: 320px; min-height: 40px; padding: 0 12px;
      border: 1px solid var(--card-border); border-radius: 10px; background: var(--app-surface-solid); color: var(--text-muted);
      font: inherit; font-size: 13px; cursor: pointer; transition: border-color .15s;
      &:hover, &[aria-expanded='true'] { border-color: #128c7e; }
      &:focus-visible { outline: 2px solid #128c7e; outline-offset: 2px; }
    }
    .wa-dd-value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; font-weight: 600; color: var(--text-dark); }
    .wa-dd-arrow { font-size: 11px; transition: transform .15s; }
    .wa-dd[aria-expanded='true'] .wa-dd-arrow { transform: rotate(180deg); }

    /* the menu opens in an overlay outside this component, hence ::ng-deep on its own panel class */
    ::ng-deep .mat-mdc-menu-panel.wa-dd-panel {
      min-width: 260px; max-width: 340px; margin-top: 6px; border: 1px solid var(--card-border); border-radius: 12px;
      background: var(--app-surface-solid); box-shadow: 0 8px 24px rgba(15, 35, 30, .12);
      .mat-mdc-menu-content { padding: 6px; }
      .mat-mdc-menu-item { min-height: 48px; padding: 6px 10px; border-radius: 8px; }
      .mat-mdc-menu-item:hover, .mat-mdc-menu-item.cdk-keyboard-focused { background: var(--border-soft); }
      .mat-mdc-menu-item.on { background: rgba(18, 140, 126, .1); }
      .mat-mdc-menu-item-text { display: block; width: 100%; }
      .wa-opt { display: flex; align-items: center; gap: 10px; }
      .wa-opt-mark { flex: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; border: 1px solid var(--card-border);
        color: #128c7e; font-size: 13px; font-weight: 700; text-transform: uppercase; i { margin: 0; font-size: 14px; color: inherit; } }
      .wa-opt-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3;
        strong { font-size: 13px; font-weight: 600; color: var(--text-dark); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        small { font-size: 11.5px; color: var(--text-muted); } small.warn { color: var(--status-orange-text, #a35f00); } }
      .wa-opt-check { margin: 0; font-size: 18px; color: #128c7e; visibility: hidden; }
      .on .wa-opt-check { visibility: visible; }
    }
    @media (prefers-reduced-motion: reduce) { .wa-dd, .wa-dd-arrow { transition: none; } }
    .wa-switch-empty { font-size: 12.5px; color: var(--text-muted); }
    @media (max-width: 640px) { .wa-brand { width: 100%; } .wa-dd { flex: 1 1 100%; max-width: none; } }
  `],
})
export class WhatsAppShell implements OnInit {
  readonly ctx = inject(WhatsAppContextService);

  ngOnInit(): void {
    this.ctx.load();
  }
}
