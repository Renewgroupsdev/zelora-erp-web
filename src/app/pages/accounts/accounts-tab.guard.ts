import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ACCOUNTS_PAGES, accountsMay, mayOpenAccountsPage } from './accounts-list-base';

/** An Accounts page whose tab the role may not see sends the user to the first one it may, else the dashboard. */
export const accountsTabGuard: CanActivateFn = (route: ActivatedRouteSnapshot) => {
  const auth = inject(AuthService);
  const may = (action: string) => accountsMay(auth, action);
  const path = '/' + route.pathFromRoot.flatMap(r => r.url.map(s => s.path)).join('/');
  const allowed = ACCOUNTS_PAGES.filter(p => mayOpenAccountsPage(p.action, may));
  return allowed.some(p => p.path === path) || inject(Router).parseUrl(allowed[0]?.path ?? '/app/dashboard');
};
