import { Component, effect, inject, signal, untracked } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { DatePipe } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { CompleteProfile } from '../pages/complete-profile/complete-profile';
import { openMyPassword } from '../shared/components/my-password-dialog/my-password-dialog';
import { TopNavbar } from '../top-navbar/top-navbar';
import { LeftSideNavbar } from '../left-side-navbar/left-side-navbar';
import { NavLayoutService } from '../services/nav-layout.service';
import { BranchContextService } from '../shared/common-services/branch-context.service';
import { TelephonyDock } from '../features/call-center/telephony-dock/telephony-dock';
import { WaIncomingAlerts } from '../features/whatsapp/wa-incoming-alerts';
import { WhatsAppUnreadService } from '../features/whatsapp/whatsapp-unread.service';

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [RouterOutlet, DatePipe, TopNavbar, LeftSideNavbar, TelephonyDock, WaIncomingAlerts],
  templateUrl: './layout.html',
  styleUrl: './layout.scss',
})
export class Layout {
  private readonly branchContext = inject(BranchContextService);

  /** Flips off and on when the header branch / franchise filter changes, so the open page is re-created and refetches. */
  readonly showPage = signal(true);

  /** Signed-in user, for the "add your KYC and bank details" reminder. */
  readonly user = inject(AuthService).currentUser;

  private readonly matDialog = inject(MatDialog);

  addProfileDetails(): void {
    this.matDialog.open(CompleteProfile, { width: '720px', maxWidth: '96vw', disableClose: true });
  }

  constructor(public navLayout: NavLayoutService) {
    // Unread WhatsApp chats: sidebar badge + new-message pop-up on every page.
    inject(WhatsAppUnreadService).start();

    const auth = inject(AuthService);
    const dialog = inject(MatDialog);
    let forcing = false;
    effect(() => {
      if (!auth.currentUser()?.must_change_password || forcing) return;
      forcing = true;
      untracked(() => openMyPassword(dialog, true).afterClosed().subscribe(changed => {
        forcing = false;
        if (changed) auth.passwordChanged();
      }));
    });

    let last: string | null = null;
    effect(() => {
      const key = this.branchContext.key();
      if (last === null || last === key) { last = key; return; }
      last = key;
      this.showPage.set(false);
      setTimeout(() => this.showPage.set(true));
    });
  }
}
