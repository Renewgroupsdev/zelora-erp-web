import { inject } from '@angular/core';
import { RedirectFunction, Router, Routes } from '@angular/router';
import { authGuard, branchHeadGuard, loginRedirectGuard } from './core/auth/auth.guard';
import { purchaseTabGuard } from './pages/inventory/purchase/purchase-tabs/purchase-tab-list';
import { hrTabGuard } from './pages/hr-management/hr-tab-list';
import { workInProgressMatch } from './shared/utils/module-tabs.util';

/** Redirect to a WhatsApp Business page, keeping the query string (Facebook / Google sign-in results). */
const toWhatsApp = (page: string): RedirectFunction => ({ queryParams }) => inject(Router).createUrlTree([`/app/whatsapp/${page}`], { queryParams });
import { accountsTabGuard } from './pages/accounts/accounts-tab.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./splash-page/splash-page').then(m => m.SplashPage),
  },
  {
    path: 'login',
    canActivate: [loginRedirectGuard],
    loadChildren: () => import('./login-page-module/login-page-module-module').then(m => m.LoginPageModuleModule),
  },
  {
    path: 'app',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/layout').then(m => m.Layout),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', loadComponent: () => import('./pages/dashboard/dashboard').then(m => m.Dashboard) },
      {
        path: 'call-center',
        loadComponent: () => import('./features/call-center/call-center').then(m => m.CallCenter),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./features/call-center/dashboard/call-center-dashboard').then(m => m.CallCenterDashboard) },
          { path: 'history', loadComponent: () => import('./features/call-center/call-history/call-history').then(m => m.CallHistory) },
          { path: 'missed', canActivate: [branchHeadGuard], loadComponent: () => import('./features/call-center/missed-calls/missed-calls').then(m => m.MissedCalls) },
          { path: 'telecallers', canActivate: [branchHeadGuard], loadComponent: () => import('./features/call-center/telecaller-status/telecaller-status').then(m => m.TelecallerStatus) },
        ],
      },
      // WhatsApp Business: the sidebar sub-menus are these child pages. A page not built yet falls through to the
      // work-in-progress catch-all at the end of this list.
      {
        path: 'whatsapp',
        loadComponent: () => import('./features/whatsapp/whatsapp-shell').then(m => m.WhatsAppShell),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'inbox' },
          { path: 'accounts', loadComponent: () => import('./features/whatsapp/accounts/wa-accounts').then(m => m.WaAccounts) },
          { path: 'numbers', loadComponent: () => import('./features/whatsapp/numbers/wa-numbers').then(m => m.WaNumbers) },
          { path: 'templates', loadComponent: () => import('./features/whatsapp/templates/wa-templates').then(m => m.WaTemplates) },
          { path: 'templates/new', loadComponent: () => import('./features/whatsapp/templates/wa-template-builder').then(m => m.WaTemplateBuilder) },
          { path: 'templates/:id/edit', loadComponent: () => import('./features/whatsapp/templates/wa-template-builder').then(m => m.WaTemplateBuilder) },
          { path: 'template-library', loadComponent: () => import('./features/whatsapp/template-library/wa-template-library').then(m => m.WaTemplateLibrary) },
          { path: 'billing', loadComponent: () => import('./features/whatsapp/billing/wa-billing').then(m => m.WaBilling) },
          { path: 'send', loadComponent: () => import('./features/whatsapp/send/wa-send').then(m => m.WaSend) },
          { path: 'history', loadComponent: () => import('./features/whatsapp/history/wa-history').then(m => m.WaHistory) },
          { path: 'inbox', loadComponent: () => import('./features/whatsapp/inbox/wa-inbox').then(m => m.WaInbox) },
          { path: 'ai-assistant', loadComponent: () => import('./features/whatsapp/ai/wa-ai').then(m => m.WaAi) },
          { path: 'ad-leads', loadComponent: () => import('./features/whatsapp/ad-leads/wa-ad-leads').then(m => m.WaAdLeads) },
          // Chat Bot: template -> quick-reply button -> next template flows (dashboard, visual builder)
          { path: 'chatbot', loadComponent: () => import('./features/whatsapp/chatbot/wa-chatbot').then(m => m.WaChatbot) },
          { path: 'chatbot/:id', loadComponent: () => import('./features/whatsapp/chatbot/wa-chatbot-builder').then(m => m.WaChatbotBuilder) },
          { path: 'automation', redirectTo: 'chatbot', pathMatch: 'full' },
          // WhatsApp Flows (Meta's native forms): dashboard + builder (JSON editor, visual builder, phone preview)
          { path: 'flows', loadComponent: () => import('./features/whatsapp/flows/wa-flows').then(m => m.WaFlows) },
          { path: 'flows/:id', loadComponent: () => import('./features/whatsapp/flows/wa-flow-builder').then(m => m.WaFlowBuilder) },
          { path: 'meta-lead-ads', loadComponent: () => import('./pages/settings-page/meta-lead-ads/meta-lead-ads').then(m => m.MetaLeadAds) },
          { path: 'meta-lead-ads/activity', loadComponent: () => import('./pages/settings-page/meta-activity/meta-activity').then(m => m.MetaActivity) },
          // Social Media Planner: Facebook Page / Instagram posts (plan, calendar, composer, lists, insights)
          {
            path: 'social-media',
            loadComponent: () => import('./features/social-media/social-media-shell').then(m => m.SocialMediaShell),
            children: [
              { path: '', pathMatch: 'full', redirectTo: 'planner' },
              { path: 'planner', loadComponent: () => import('./features/social-media/social-media-dashboard').then(m => m.SocialMediaDashboard) },
              { path: 'calendar', loadComponent: () => import('./features/social-media/social-media-calendar').then(m => m.SocialMediaCalendar) },
              { path: 'create', loadComponent: () => import('./features/social-media/social-media-create-post').then(m => m.SocialMediaCreatePost) },
              { path: 'edit/:id', loadComponent: () => import('./features/social-media/social-media-create-post').then(m => m.SocialMediaCreatePost) },
              { path: 'post/:id', loadComponent: () => import('./features/social-media/social-media-post-details').then(m => m.SocialMediaPostDetails) },
              { path: 'scheduled', data: { group: 'scheduled' }, loadComponent: () => import('./features/social-media/social-media-post-list').then(m => m.SocialMediaPostList) },
              { path: 'published', data: { group: 'published' }, loadComponent: () => import('./features/social-media/social-media-post-list').then(m => m.SocialMediaPostList) },
              { path: 'drafts', data: { group: 'drafts' }, loadComponent: () => import('./features/social-media/social-media-post-list').then(m => m.SocialMediaPostList) },
              { path: 'failed', data: { group: 'failed' }, loadComponent: () => import('./features/social-media/social-media-post-list').then(m => m.SocialMediaPostList) },
              { path: 'insights', loadComponent: () => import('./features/social-media/social-media-insights').then(m => m.SocialMediaInsights) },
            ],
          },
          { path: 'google-meet', loadComponent: () => import('./pages/settings-page/google-meet/google-meet').then(m => m.GoogleMeet) },
          // Automatic messages is a tab of Message Templates now
          { path: 'automatic-messages', redirectTo: '/app/whatsapp/templates?view=automatic' },
        ],
      },
      { path: 'lead-management', loadComponent: () => import('./pages/lead-management/lead-management').then(m => m.LeadManagement) },
      { path: 'follow-ups', loadComponent: () => import('./pages/followups/followups').then(m => m.Followups) },
      { path: 'consultations', loadComponent: () => import('./pages/consultations/consultations').then(m => m.Consultations) },
      { path: 'masters/service-category', loadComponent: () => import('./pages/look-up-master/service-category/service-category').then(m => m.ServiceCategory) },
      { path: 'masters/source', loadComponent: () => import('./pages/look-up-master/source/source').then(m => m.Source) },
      { path: 'masters/department', loadComponent: () => import('./pages/look-up-master/department/department').then(m => m.Department) },
      { path: 'masters/task-type', loadComponent: () => import('./pages/look-up-master/task-type/task-type').then(m => m.TaskTypeMaster) },
      { path: 'masters/lead-status', loadComponent: () => import('./pages/look-up-master/lead-status/lead-status').then(m => m.LeadStatus) },
      { path: 'masters/users', loadComponent: () => import('./pages/look-up-master/users/users').then(m => m.Users) },
      // Image to URL: upload a picture, copy its public link (each button checks its own action, the API authorises every call).
      { path: 'masters/image-to-url', loadComponent: () => import('./pages/image-to-url/image-url-list').then(m => m.ImageUrlList) },
      { path: 'masters/roles', loadComponent: () => import('./pages/look-up-master/roles/roles').then(m => m.Roles) },
      { path: 'masters/roles-and-permission', loadComponent: () => import('./pages/look-up-master/roles-permission/roles-permission').then(m => m.RolesPermission) },
      { path: 'masters/roles-and-permission/add', loadComponent: () => import('./pages/look-up-master/roles-permission/add-roles-permission-form/add-roles-permission-form').then(m => m.AddRolesPermissionForm) },
      { path: 'masters/roles-and-permission/edit/:id', loadComponent: () => import('./pages/look-up-master/roles-permission/add-roles-permission-form/add-roles-permission-form').then(m => m.AddRolesPermissionForm) },
      { path: 'masters/roles-and-permission/assign', loadComponent: () => import('./pages/look-up-master/roles-permission/role-permission-matrix/role-permission-matrix').then(m => m.RolePermissionMatrix) },
      { path: 'masters/user', loadComponent: () => import('./pages/look-up-master/users/users').then(m => m.Users) },
      { path: 'appointments', loadComponent: () => import('./pages/appointment-page/appointment-page').then(m => m.AppointmentPage) },
      { path: 'customers', loadComponent: () => import('./pages/customer-portal-page/customer-portal-page').then(m => m.CustomerPortalPage) },
      { path: 'treatments', loadComponent: () => import('./pages/treatment-management/treatment-management').then(m => m.TreatmentManagement) },
      { path: 'treatments/create', loadComponent: () => import('./pages/treatment-management/treatment-create').then(m => m.TreatmentCreate) },
      { path: 'inventory', pathMatch: 'full', redirectTo: 'inventory/products' },
      { path: 'inventory/products', loadComponent: () => import('./pages/inventory/product-management/product-management').then(m => m.ProductManagement) },
      { path: 'inventory/vendors', loadComponent: () => import('./pages/inventory/vendor-management/vendor-management').then(m => m.VendorManagement) },
      { path: 'inventory/purchase', pathMatch: 'full', redirectTo: 'inventory/purchase-requests' },
      { path: 'inventory/purchase-requests', canActivate: [purchaseTabGuard], loadComponent: () => import('./pages/inventory/purchase/purchase-requests/purchase-requests').then(m => m.PurchaseRequests) },
      { path: 'inventory/purchase-orders', canActivate: [purchaseTabGuard], loadComponent: () => import('./pages/inventory/purchase/purchase-orders/purchase-orders').then(m => m.PurchaseOrders) },
      { path: 'inventory/purchase-inward', canActivate: [purchaseTabGuard], loadComponent: () => import('./pages/inventory/purchase/goods-inward/goods-inward').then(m => m.GoodsInward) },
      { path: 'inventory/goods-inward', pathMatch: 'full', redirectTo: 'inventory/purchase-inward' },
      { path: 'inventory/purchase-returns', canActivate: [purchaseTabGuard], loadComponent: () => import('./pages/inventory/purchase/purchase-returns/purchase-returns').then(m => m.PurchaseReturns) },
      { path: 'inventory/vendor-notes', canActivate: [purchaseTabGuard], loadComponent: () => import('./pages/inventory/purchase/vendor-notes/vendor-notes').then(m => m.VendorNotes) },
      { path: 'inventory/stock', canActivate: [purchaseTabGuard], loadComponent: () => import('./pages/inventory/purchase/stock/stock-overview').then(m => m.StockOverview) },
      // HR Management
      { path: 'hr-management', pathMatch: 'full', redirectTo: 'hr/employees' },
      { path: 'hr', pathMatch: 'full', redirectTo: 'hr/employees' },
      { path: 'hr/employees', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/employees/employees').then(m => m.Employees) },
      { path: 'hr/attendance', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/attendance/attendance').then(m => m.Attendance) },
      { path: 'hr/leave-permission', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/leave-permission/leave-permission').then(m => m.LeavePermission) },
      { path: 'hr/recruitment', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/recruitment/recruitment').then(m => m.Recruitment) },
      { path: 'hr/payroll', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/payroll/payroll').then(m => m.Payroll) },
      { path: 'hr/appraisals', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/appraisals/appraisals').then(m => m.Appraisals) },
      { path: 'hr/tasks', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/tasks/tasks').then(m => m.Tasks) },
      { path: 'hr/app-activity', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/app-activity/app-activity').then(m => m.AppActivity) },
      { path: 'hr/onboarding-exit', canActivate: [hrTabGuard], loadComponent: () => import('./pages/hr-management/onboarding-exit/onboarding-exit').then(m => m.OnboardingExit) },
      // Branch Management
      { path: 'branches', loadComponent: () => import('./pages/branch-management/branches/branches').then(m => m.Branches) },
      { path: 'branches/:id', loadComponent: () => import('./pages/branch-management/branch-details/branch-details').then(m => m.BranchDetails) },
      { path: 'branches/:id/employees', loadComponent: () => import('./pages/branch-management/branch-employees/branch-employees').then(m => m.BranchEmployees) },
      // Franchise Management
      { path: 'franchises', loadComponent: () => import('./pages/franchise-management/franchises/franchises').then(m => m.Franchises) },
      { path: 'franchises/:id', loadComponent: () => import('./pages/franchise-management/franchise-details/franchise-details').then(m => m.FranchiseDetails) },
      // Accounts
      { path: 'accounts', pathMatch: 'full', redirectTo: 'accounts/day-book' },
      { path: 'accounts/day-book', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/day-book/day-book').then(m => m.DayBook) },
      { path: 'accounts/bills', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/bills/bills').then(m => m.Bills) },
      { path: 'accounts/vouchers', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/vouchers/vouchers').then(m => m.Vouchers) },
      { path: 'accounts/expenses', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/expenses/expenses').then(m => m.Expenses) },
      { path: 'accounts/budget', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/budget/budget').then(m => m.Budget) },
      { path: 'accounts/balance-sheet', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/balance-sheet/balance-sheet').then(m => m.BalanceSheet) },
      { path: 'accounts/ledgers', canActivate: [accountsTabGuard], loadComponent: () => import('./pages/accounts/ledgers/ledgers').then(m => m.Ledgers) },
      // Purchase bills are listed in Bills -> Product Bills.
      { path: 'accounts/purchase-bills', pathMatch: 'full', redirectTo: '/app/accounts/bills?view=product' },
      // The financial reports are in the Reports module (Finance Reports).
      { path: 'accounts/gst', pathMatch: 'full', redirectTo: 'reports' },
      { path: 'accounts/reports', pathMatch: 'full', redirectTo: 'reports' },
      { path: 'accounts/targets', loadComponent: () => import('./pages/accounts/targets/targets').then(m => m.Targets) },

      // Audit Trail (read-only). Each page also checks its own Roles & Permissions action and the API authorises every call.
      { path: 'audit', pathMatch: 'full', redirectTo: 'audit/dashboard' },
      { path: 'audit/dashboard', loadComponent: () => import('./pages/audit/audit-pages').then(m => m.AuditDashboard) },
      { path: 'audit/logs', loadComponent: () => import('./pages/audit/audit-pages').then(m => m.AuditLogs) },
      { path: 'audit/changes', loadComponent: () => import('./pages/audit/audit-pages').then(m => m.AuditChanges) },
      { path: 'audit/users', loadComponent: () => import('./pages/audit/audit-pages').then(m => m.AuditUserActivity) },
      { path: 'audit/security', loadComponent: () => import('./pages/audit/audit-pages').then(m => m.AuditSecurity) },
      { path: 'audit/calls', loadComponent: () => import('./pages/audit/audit-calls').then(m => m.AuditCallHistory) },
      { path: 'audit/chats', loadComponent: () => import('./pages/audit/audit-chats').then(m => m.AuditChatHistory) },
      { path: 'audit/me', loadComponent: () => import('./pages/audit/audit-me').then(m => m.AuditMyActivity) },
      { path: 'audit/modules', loadComponent: () => import('./pages/audit/audit-modules').then(m => m.AuditModules) },
      { path: 'audit/modules/:slug', loadComponent: () => import('./pages/audit/audit-modules').then(m => m.AuditModuleDetail) },

      // Banner Management: the customer app's home banners (each page checks its own action, the API authorises every call).
      { path: 'banners', pathMatch: 'full', loadComponent: () => import('./pages/banners/banner-list').then(m => m.BannerList) },
      { path: 'banners/new', loadComponent: () => import('./pages/banners/banner-form').then(m => m.BannerForm) },
      { path: 'banners/:id/edit', loadComponent: () => import('./pages/banners/banner-form').then(m => m.BannerForm) },
      // Help & Support: report an issue, my tickets (every login); the Support Desk is for the support team (each page checks its own action, the API authorises every call).
      { path: 'support', pathMatch: 'full', loadComponent: () => import('./pages/support/support-home').then(m => m.SupportHome) },
      { path: 'support/report', loadComponent: () => import('./pages/support/support-report').then(m => m.SupportReport) },
      { path: 'support/tickets', loadComponent: () => import('./pages/support/support-tickets').then(m => m.SupportTickets) },
      { path: 'support/tickets/:no', loadComponent: () => import('./pages/support/support-ticket').then(m => m.SupportTicketPage) },
      { path: 'support/admin', pathMatch: 'full', loadComponent: () => import('./pages/support/support-desk').then(m => m.SupportDesk) },
      { path: 'support/admin/tickets/:no', data: { admin: true }, loadComponent: () => import('./pages/support/support-ticket').then(m => m.SupportTicketPage) },

      { path: 'mail', loadComponent: () => import('./pages/mail/mail').then(m => m.Mail) },
      { path: 'reports', loadComponent: () => import('./pages/reports/reports').then(m => m.Reports) },
      { path: 'reports/:id', loadComponent: () => import('./pages/reports/report-detail/report-detail').then(m => m.ReportDetail) },
      { path: 'settings', loadComponent: () => import('./pages/settings-page/settings-page').then(m => m.SettingsPage) },
      // Moved into WhatsApp Business: old links and sign-in return addresses keep working, query string included
      { path: 'settings/google-meet', redirectTo: toWhatsApp('google-meet') },
      { path: 'settings/whatsapp-templates', redirectTo: '/app/whatsapp/templates?view=automatic' },
      { path: 'settings/meta-lead-ads', redirectTo: toWhatsApp('meta-lead-ads') },
      { path: 'settings/meta-lead-ads/activity', redirectTo: toWhatsApp('meta-lead-ads/activity') },
      // A tab added on Roles & Permissions whose page isn't built yet opens a Work in progress page inside the
      // layout. Must stay last; any other unknown URL fails the canMatch and falls through to the 404 page.
      { path: '**', canMatch: [workInProgressMatch], loadComponent: () => import('./pages/work-in-progress/work-in-progress').then(m => m.WorkInProgress) },

    ],
  },
  {
    // Branch QR codes point here (?code=<encrypted branch code>) - logs the scan, then
    // redirects on to the configured lead form.
    path: 'scan',
    loadComponent: () => import('./public/qr-landing-page/qr-landing-page').then(m => m.QrLandingPage),
  },
  {
    // Current QR codes carry data via ?d=... on this path; :id is kept for older/manual links.
    path: 'branch-info',
    loadComponent: () => import('./public/branch-info-page/branch-info-page').then(m => m.BranchInfoPage),
  },
  {
    path: 'branch-info/:id',
    loadComponent: () => import('./public/branch-info-page/branch-info-page').then(m => m.BranchInfoPage),
  },
  { path: '404', loadComponent: () => import('./not-found-page/not-found-page').then(m => m.NotFoundPage) },
  { path: '**', loadComponent: () => import('./not-found-page/not-found-page').then(m => m.NotFoundPage) },
];
