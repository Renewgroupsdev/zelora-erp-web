import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, afterNextRender, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MailService } from '../pages/mail/mail.service';
import { filter, map } from 'rxjs';
import { ModuleActivity } from '../shared/components/module-activity/module-activity';
import { currentModule } from '../shared/utils/current-module.util';
import { MatDialog } from '@angular/material/dialog';
import { NavLayoutService } from '../services/nav-layout.service';
import { AppNotification, NotificationService } from '../shared/common-services/notification.service';
import { BellRealtimeService } from '../shared/common-services/bell-realtime.service';
import { AuthService } from '../core/auth/auth.service';
import { roleLabel } from '../core/auth/auth.model';
import { BranchContextService, ScopeType } from '../shared/common-services/branch-context.service';
import { BranchOptionsService } from '../shared/common-services/branch-options.service';
import { BranchChat } from '../shared/components/branch-chat/branch-chat';
import { DiscountRequestsService } from '../shared/common-services/discount-requests.service';
import { SittingTransfersService } from '../shared/common-services/sitting-transfers.service';
import { AbsentTelecallersService } from '../shared/common-services/absent-telecallers.service';
import { PurchaseApprovalAlertsService } from '../shared/common-services/purchase-approval-alerts.service';
import { ManpowerApprovalAlertsService } from '../shared/common-services/manpower-approval-alerts.service';
import { LeaveApprovalAlertsService } from '../shared/common-services/leave-approval-alerts.service';
import { TabAttentionService } from '../shared/common-services/tab-attention.service';
import { FollowUpReminderService } from '../shared/common-services/follow-up-reminder.service';
import { openMyPassword } from '../shared/components/my-password-dialog/my-password-dialog';
import { openChangePassword } from '../shared/components/change-password-dialog/change-password-dialog';
import { openAssignCaller } from '../shared/components/lead-dialogs/assign-caller-dialog';
import { CustomerCart, ProductCartService } from '../shared/common-services/product-cart.service';
import { ToastService } from '../shared/common-services/toast.service';
import { BillView } from '../pages/accounts/bills/bill-view/bill-view';
import { Bill, billTotals } from '../shared/models/accounts.model';
import { ProductBillForm } from '../pages/accounts/bills/product-bill-form/product-bill-form';
import { DiscountReviewDialog } from '../shared/components/discount-review-dialog/discount-review-dialog';

interface ScopeTypeInfo {
  value: ScopeType;
  label: string;
  plural: string;
  icon: string;
  hint: string;
}

@Component({
  selector: 'app-top-navbar',
  standalone: true,
  imports: [CommonModule, BranchChat],
  templateUrl: './top-navbar.html',
  styleUrl: './top-navbar.scss',
})
export class TopNavbar {
  private readonly authService = inject(AuthService);

  readonly branchContext = inject(BranchContextService);
  readonly branchOptions = inject(BranchOptionsService);

  readonly currentUser = this.authService.currentUser;

  /** "Buy a Product" cart (Customer Management -> cart action): the navbar cart icon reopens it at checkout. */
  readonly productCart = inject(ProductCartService);
  private readonly cartDialog = inject(MatDialog);

  /** The cart dropdown (one row per customer with a cart). */
  readonly cartMenuOpen = signal(false);
  private readonly toastService = inject(ToastService);

  cartTotal(cart: CustomerCart): number {
    return cart.lines.reduce((s, l) => s + l.qty, 0);
  }

  cartAmount(cart: CustomerCart): number {
    return billTotals(cart.lines.map(l => ({
      description: l.product.name, sac: l.product.hsn_code ?? '', qty: l.qty, rate: Number(l.product.selling_price) || 0,
      discountPercent: Number(l.product.discount_percent) || 0, gstPercent: Number(l.product.gst_percent) || 0,
    }))).grandTotal;
  }

  lineTotal(l: CustomerCart['lines'][number]): number {
    return billTotals([{
      description: l.product.name, sac: l.product.hsn_code ?? '', qty: l.qty, rate: Number(l.product.selling_price) || 0,
      discountPercent: Number(l.product.discount_percent) || 0, gstPercent: Number(l.product.gst_percent) || 0,
    }]).grandTotal;
  }

  /** Opens one customer's cart: at the payment step ("Pay now") or back at the products ("Add more"). */
  openProductCart(cart: CustomerCart, step: 'shop' | 'cart' | 'checkout' = 'cart'): void {
    this.cartMenuOpen.set(false);
    this.cartDialog.open(ProductBillForm, {
      width: '1000px', maxWidth: 'calc(100vw - 24px)', maxHeight: '94vh', autoFocus: false, restoreFocus: true,
      data: { cartKey: cart.key, step },
    }).afterClosed().subscribe((bill?: Bill) => {
      if (!bill) return;
      this.cartDialog.open(BillView, { width: '920px', maxWidth: 'calc(100vw - 24px)', maxHeight: '94vh', autoFocus: false, restoreFocus: true, data: { billId: bill.id } });
    });
  }

  /** Pay all: each customer's checkout opens in turn; closing one without paying stops the run. */
  payAll(): void {
    const keys = this.productCart.filled().map(c => c.key);
    this.cartMenuOpen.set(false);
    const paid: string[] = [];
    const next = (i: number): void => {
      if (i >= keys.length) {
        if (paid.length) this.toastService.success('Product bills saved', paid.join(', '));
        return;
      }
      this.cartDialog.open(ProductBillForm, {
        width: '1000px', maxWidth: 'calc(100vw - 24px)', maxHeight: '94vh', autoFocus: false, restoreFocus: true, disableClose: false,
        data: { cartKey: keys[i], step: 'checkout', queue: { index: i, total: keys.length } },
      }).afterClosed().subscribe((bill?: Bill) => {
        if (!bill) {
          if (paid.length) this.toastService.success('Product bills saved', paid.join(', '));
          return;
        }
        paid.push(bill.billNo);
        next(i + 1);
      });
    };
    next(0);
  }

  removeCart(cart: CustomerCart, event: Event): void {
    event.stopPropagation();
    this.productCart.activate(cart.key);
    this.productCart.clear();
    if (!this.productCart.filled().length) this.cartMenuOpen.set(false);
  }

  private readonly navRouter = inject(Router);
  private readonly routeUrl = toSignal(this.navRouter.events.pipe(filter(e => e instanceof NavigationEnd), map(() => this.navRouter.url)), { initialValue: this.navRouter.url });

  /** The module of the page being viewed, for the "Activity" button (roles without view-module-activity never see it). */
  readonly activityModule = computed(() =>
    this.authService.hasActionAccess('view-module-activity') ? currentModule(this.authService.menus(), this.routeUrl()) : null);
  readonly activityOpen = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Email icon: staff accounts only (the mailbox API is closed to employee and customer logins). */
  readonly mail = inject(MailService);
  readonly mailAllowed = computed(() => (this.authService.currentUser()?.login_type ?? 'user') === 'user');

  private readonly watchMail = (() => {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const check = () => { if (this.mailAllowed() && !document.hidden) void this.mail.refreshUnread(); };
      check();
      const timer = setInterval(check, 120_000);
      destroyRef.onDestroy(() => clearInterval(timer));
    });
  })();

  openMail(): void {
    void this.navRouter.navigateByUrl('/app/mail');
  }

  /** Publishes the live header height (it is two rows on phones) so the mobile sidebar and dropdowns sit right below it. */
  private readonly trackHeight = (() => {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const bar = this.host.nativeElement.querySelector('.top-navbar') as HTMLElement | null;
      if (!bar || typeof ResizeObserver === 'undefined') return;
      const publish = () => document.documentElement.style.setProperty('--topnavbar-height', bar.offsetHeight + 'px');
      const observer = new ResizeObserver(publish);
      observer.observe(bar);
      publish();
      destroyRef.onDestroy(() => observer.disconnect());
    });
  })();

  /** Units offered by the second header dropdown for the picked type. */
  readonly scopeUnits = computed(() => {
    const type = this.branchContext.selection().type;
    return type === 'branch' ? this.branchOptions.branches() : type === 'franchise' ? this.branchOptions.franchises() : [];
  });

  readonly scopeTypes: ScopeTypeInfo[] = [
    { value: 'all', label: 'All', plural: 'All', icon: 'bi-globe2', hint: 'Every branch and franchise' },
    { value: 'branch', label: 'Branch', plural: 'Branches', icon: 'bi-diagram-3', hint: 'Company-owned branches' },
    { value: 'franchise', label: 'Franchise', plural: 'Franchises', icon: 'bi-shop', hint: 'Franchise partner outlets' },
  ];

  /**
   * Choices of the first header dropdown. A login with every-unit access gets all three; a login with several own
   * branches / franchises only the types it has, and "All" means all of its own.
   */
  readonly availableScopeTypes = computed<ScopeTypeInfo[]>(() => {
    if (this.branchContext.allAccess()) {
      // Dashboard "View" permissions: Branch only / Franchise only (no "All" row).
      const only = this.branchContext.allowedTypes();
      return only ? this.scopeTypes.filter(t => only.includes(t.value)) : this.scopeTypes;
    }
    const has = { branch: this.branchOptions.branches().length > 0, franchise: this.branchOptions.franchises().length > 0 };
    return this.scopeTypes
      .filter(t => t.value === 'all' || has[t.value as 'branch' | 'franchise'])
      .map(t => (t.value === 'all' ? { ...t, hint: 'All your branches and franchises' } : t));
  });

  /** Which header filter menu is open. */
  readonly scopeMenu = signal<'type' | 'unit' | null>(null);
  readonly scopeSearch = signal('');

  readonly filteredScopeUnits = computed(() => {
    const term = this.scopeSearch().trim().toLowerCase();
    const units = this.scopeUnits();
    return term ? units.filter(u => u.shortName.toLowerCase().includes(term) || u.code.toLowerCase().includes(term)) : units;
  });

  readonly scopeUnitLabel = computed(() => {
    const s = this.branchContext.selection();
    if (s.id === null) return `All ${this.scopeTypeInfo(s.type).plural}`;
    return this.branchOptions.byRef(s.type, s.id)?.shortName ?? this.scopeTypeInfo(s.type).label;
  });

  scopeTypeInfo(type: ScopeType): ScopeTypeInfo {
    return this.scopeTypes.find(t => t.value === type) ?? this.scopeTypes[0];
  }

  toggleScopeMenu(menu: 'type' | 'unit'): void {
    this.scopeSearch.set('');
    this.scopeMenu.update(open => (open === menu ? null : menu));
  }

  closeScopeMenu(): void {
    this.scopeMenu.set(null);
    this.scopeSearch.set('');
  }

  pickScopeType(type: ScopeType): void {
    this.branchContext.setType(type);
    // Branch / Franchise: go straight on to choosing which one.
    if (type === 'all') this.closeScopeMenu();
    else { this.scopeSearch.set(''); this.scopeMenu.set('unit'); }
  }

  pickScopeUnit(id: number | null): void {
    this.branchContext.setUnit(id);
    this.closeScopeMenu();
  }

  initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  }

  /** Opens / closes the product carts dropdown; only one of the cart and notification popups is open at a time. */
  toggleCartMenu(): void {
    this.navLayout.closeNotifications();
    this.cartMenuOpen.update(open => !open);
  }

  /** Closes the product carts dropdown on a click anywhere outside it (a click on the bell then opens notifications as usual). */
  @HostListener('document:click', ['$event'])
  onCartOutsideClick(event: MouseEvent): void {
    if (!this.cartMenuOpen()) return;
    const target = event.target as Node | null;
    const wrapper = this.host.nativeElement.querySelector('.cart-menu-wrapper');
    if (!target || !target.isConnected || wrapper?.contains(target)) return;
    this.cartMenuOpen.set(false);
  }

  /**
   * Closes the three-dots menu on a click anywhere outside it. The in-template backdrop alone is not enough: the header
   * is its containing block (backdrop-filter / stacking context), so it never covers the page below the header.
   */
  @HostListener('document:click', ['$event'])
  onSettingsOutsideClick(event: MouseEvent): void {
    if (!this.navLayout.settingsMenuOpen()) return;
    const target = event.target as Node | null;
    const wrapper = this.host.nativeElement.querySelector('.settings-menu-wrapper');
    // Clicks inside the button / dropdown handle themselves; nodes already removed by that click are ignored.
    if (!target || !target.isConnected || wrapper?.contains(target)) return;
    this.navLayout.closeSettingsMenu();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.navLayout.closeSettingsMenu();
    this.cartMenuOpen.set(false);
    if (this.scopeMenu()) this.closeScopeMenu();
    if (this.navLayout.notificationsOpen()) this.navLayout.closeNotifications();
  }

  /** Closes the notification popup when the user clicks anywhere outside it (or its bell button). */
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.navLayout.notificationsOpen()) return;
    const target = event.target as Node | null;
    const wrapper = this.host.nativeElement.querySelector('.notification-menu-wrapper');
    // Ignore clicks inside the bell/dropdown, and clicks on nodes already removed from the DOM by that click.
    if (!target || !target.isConnected || wrapper?.contains(target)) return;
    this.navLayout.closeNotifications();
  }

  /** Profile photo of the signed-in user / employee / customer; falls back to the icon if it fails to load. */
  readonly failedAvatarUrl = signal<string | null>(null);
  readonly avatarUrl = computed(() => {
    const url = this.currentUser()?.profile_photo_url;
    return url && url !== this.failedAvatarUrl() ? url : null;
  });
  readonly currentUserRole = computed(() => {
    const user = this.currentUser();
    return user?.role_name || user?.role?.name || roleLabel(user?.role_id);
  });

  constructor(
    public navLayout: NavLayoutService,
    public notifications: NotificationService,
    private router: Router,
    private dialog: MatDialog,
    private discounts: DiscountRequestsService,
    private sittingTransfers: SittingTransfersService,
    private absentTelecallers: AbsentTelecallersService,
    private purchaseAlerts: PurchaseApprovalAlertsService,
    private manpowerAlerts: ManpowerApprovalAlertsService,
    private leaveAlerts: LeaveApprovalAlertsService,
    private followUpReminder: FollowUpReminderService,
    private bellRealtime: BellRealtimeService,
    private tabAttention: TabAttentionService,
  ) {
    // Bell over WebSocket (Reverb): every list below is re-read the moment it changes; their polls are only a fallback.
    this.bellRealtime.start();
    // Branch managers / approvers: discount requests of their branch show up here as notifications.
    this.discounts.start();
    // Doctors: a sitting another branch wants to move here waits for their acceptance.
    this.sittingTransfers.start();
    // Branch managers: telecallers absent today with leads to follow up (click to reassign).
    this.absentTelecallers.start();
    // Head office / admin: purchase requests sent by the branches wait for approval here.
    this.purchaseAlerts.start();
    // HR / admin / super admin: manpower requests waiting for budget approval (was a banner on the Recruitment page).
    this.manpowerAlerts.start();
    // HR / branch manager: leave and permission requests waiting for approval.
    this.leaveAlerts.start();
    // Telecallers: 5 minutes before a follow-up call-back is due, a card offers "Call back" / "Later" (45 s).
    this.followUpReminder.start();
    // Unread count on the browser tab (title + favicon badge), blinking title while away, desktop notification for new ones.
    this.tabAttention.start();
  }

  onNotificationClick(notification: AppNotification): void {
    this.notifications.markRead(notification.id);

    if (notification.action?.kind === 'discount-review') {
      this.navLayout.closeNotifications();
      this.dialog
        .open(DiscountReviewDialog, { width: '640px', maxWidth: 'calc(100vw - 32px)', maxHeight: '92vh', autoFocus: false, restoreFocus: true, data: { id: notification.action.id } })
        .afterClosed()
        .subscribe(() => this.discounts.refresh(true)); // a decided request leaves the bell at once
      return;
    }

    if (notification.action?.kind === 'sitting-transfer') {
      this.navLayout.closeNotifications();
      this.sittingTransfers.review(notification.action.transfer);
      return;
    }

    if (notification.action?.kind === 'reassign-leads') {
      const a = notification.action;
      this.navLayout.closeNotifications();
      openAssignCaller(this.dialog, {
        leadIds: a.leadIds,
        subject: `${a.leadIds.length} lead${a.leadIds.length === 1 ? '' : 's'} of ${a.telecallerName} (absent today)`,
        currentId: a.telecallerId,
        currentName: a.telecallerName,
      }).afterClosed().subscribe(saved => saved && this.absentTelecallers.refresh(true)); // reassigned: the alert clears
      return;
    }

    if (notification.action?.kind === 'central-restock') {
      this.navLayout.closeNotifications();
      void this.purchaseAlerts.createRestockOrder(notification.action);
      return;
    }

    if (notification.link) {
      this.navLayout.closeNotifications();
      void this.router.navigateByUrl(notification.link);
    }
  }

  markAllRead(): void {
    this.notifications.markAllRead();
  }

  /** 3-bar icon: collapsed (icons only) by default, expands to show link names. */
  onToggleSidebar(): void {
    this.navLayout.toggleSidebar();
  }

  /** Staff logins with Help & Support -> Report an Issue on Roles & Permissions; customers use the customer app's Help & Support. */
  canReportIssue(): boolean {
    return this.authService.currentUser()?.login_type !== 'customer' && this.authService.hasModuleAccess('support-report');
  }

  /** Opens the Report an Issue form for the page the user is on (already on a support page: a plain form). */
  reportIssue(): void {
    const url = this.router.url.split('#')[0];
    const onSupport = url.startsWith('/app/support');
    this.router.navigate(['/app/support/report'], onSupport ? {} : { queryParams: { from: url } });
  }

  goToDashboard(): void {
    this.router.navigate(['/app/dashboard']);
  }

  onToggleSettingsMenu(): void {
    this.navLayout.toggleSettingsMenu();
  }

  onToggleNotifications(): void {
    this.cartMenuOpen.set(false);
    this.navLayout.toggleNotifications();
  }

  /** Phones only: the View / Branch pickers stay hidden until picked from the three-dot menu. */
  readonly scopeRowOpen = signal(false);

  toggleScopeRow(): void {
    this.scopeRowOpen.update(open => !open);
    this.scopeMenu.set(null);
    this.navLayout.closeSettingsMenu();
  }

  /** Every staff role holds view-my-activity by default; an admin can still switch it off per role. */
  readonly canSeeMyActivity = computed(() => this.authService.hasActionAccess('view-my-activity'));

  /** Shown only when the Settings module is on for the role. */
  readonly canSeeSettings = computed(() => this.authService.hasModuleAccess('settings'));

  /** Every staff login (user or employee, Super Admin and Admin included) can change its own password; customers have no password here. */
  readonly canChangeOwnPassword = computed(() => {
    const user = this.currentUser();
    return !!user && user.login_type !== 'customer';
  });

  openMyPassword(): void {
    this.navLayout.closeSettingsMenu();
    openMyPassword(this.dialog);
  }

  /** Only Super Admin and Admin may set another login's password (user or employee). */
  readonly canChangePassword = computed(() => {
    const user = this.currentUser();
    return !!user && user.login_type !== 'customer' && (user.role_id === 1 || ['super_admin', 'admin'].includes(user.role?.slug ?? ''));
  });

  openChangePassword(): void {
    this.navLayout.closeSettingsMenu();
    openChangePassword(this.dialog);
  }

  goToMyActivity(): void {
    this.navLayout.closeSettingsMenu();
    this.router.navigate(['/app/audit/me']);
  }

  goToSettings(): void {
    this.navLayout.closeSettingsMenu();
    this.router.navigate(['/app/settings']);
  }

  readonly signingOut = signal(false);

  /** Revokes the session on the API, then clears it locally and goes to the login page. */
  logout(): void {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    this.authService.signOut().subscribe({
      complete: () => {
        this.signingOut.set(false);
        this.navLayout.closeSettingsMenu();
      },
    });
  }
}
