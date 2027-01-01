import { Injectable, Injector, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import Swal from 'sweetalert2';
import { Observable, Subject, catchError, finalize, from, map, of, switchMap, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiDataService } from '../http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { SOCKET_ONLY } from '../../shared/common-services/realtime-mode';
import { ApiResponse, AuthUser, LoginResponse, LoginResponseData, ResetPasswordPayload } from './auth.model';
import { IdleService } from '../idle-service/idle.service';
import { GeoLocationService } from './geo-location.service';
import { SidebarAction, SidebarModule, actionLabel, findAction, flattenActionSlugs, flattenModuleSlugs } from '../../shared/models/permission.model';

const ACCESS_TOKEN_KEY = 'token';
const REFRESH_TOKEN_KEY = 'refresh_token';
const TOKEN_TYPE_KEY = 'token_type';
const TOKEN_EXPIRES_AT_KEY = 'token_expires_at';
const AUTH_USER_KEY = 'auth_user';
const MENUS_KEY = 'auth_menus';
const AUTH_PERMISSIONS_KEY = 'auth_permissions';
@Injectable({
  providedIn: 'root',
})
export class AuthService {
  readonly currentUser = signal<AuthUser | null>(this.readUser());
  readonly isAuthenticated = signal<boolean>(!!this.readAccessToken());
  readonly menus = signal<SidebarModule[]>(this.readMenus());
  readonly permissions = signal<SidebarModule[]>(this.readPermissions());

  constructor(
    private api: ApiDataService,
    private router: Router,
    private idleService: IdleService,
    private geo: GeoLocationService,
    private injector: Injector,
  ) {
    if (this.isAuthenticated()) {
      this.idleService.start(() => this.signOut().subscribe());
      // Always re-fetch on load (not just when the cache is empty) - an admin adding a module
      // in Roles & Permissions should see it appear on their next reload, not only after a
      // fresh login. The cached copy from readMenus() is still shown immediately in the
      // meantime so the sidebar isn't empty while this request is in flight.
      this.refreshMenus();
      this.refreshProfile();
    }

    // Roles & Permissions changes made by an admin elsewhere reach an open session when the user comes
    // back to the tab (at most every 30 s), not only on the next reload / login.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !this.isAuthenticated()) return;
      if (Date.now() - this.menusRefreshedAt < 10_000) return;
      this.refreshMenus(true);
    });
    // Focusing the window (e.g. clicking back from another browser window) also re-reads, and a visible tab re-reads
    // every 30 s so permission changes show up even if the realtime socket is down. Cheap: one small GET.
    window.addEventListener('focus', () => {
      if (!this.isAuthenticated() || Date.now() - this.menusRefreshedAt < 10_000) return;
      this.refreshMenus(true);
    });
    // No timer in socket-only mode: a Roles & Permissions change arrives as the socket's `permissions` event (and everything missed
    // while the socket was down is re-read once when it reconnects).
    if (!SOCKET_ONLY) {
      setInterval(() => {
        if (document.visibilityState !== 'visible' || !this.isAuthenticated()) return;
        this.refreshMenus(true);
      }, 30_000);
    }
  }

  private menusRefreshedAt = 0;

  /** Re-reads the signed-in account (name, role, profile photo) so the top bar is never stuck on
   *  the copy saved at login - e.g. a photo uploaded afterwards shows on the next reload. */
  refreshProfile(): void {
    this.api.GET(ApiRoutesConstants.AUTH_ME).subscribe({
      next: (res: ApiResponse<AuthUser>) => {
        if (!res?.success || !res.data) return;
        const user = { ...this.currentUser(), ...res.data } as AuthUser;
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
        this.currentUser.set(user);
      },
      error: () => undefined,
    });
  }

  login(username: string, password: string, deviceName = 'web'): Observable<LoginResponse> {
    return this.withLocation({ username, password, device_name: deviceName }, body => this.api.POST(ApiRoutesConstants.AUTH_LOGIN, body))
      .pipe(tap((response: LoginResponse) => this.handleAuthResponse(response)));
  }

  /**
   * Sends a sign-in with the device location (latitude / longitude) when the browser can give one. The API checks the
   * credentials first and only then uses the location; a denied / slow / missing location never blocks the sign-in.
   */
  private withLocation(body: Record<string, unknown>, send: (body: Record<string, unknown>) => Observable<any>): Observable<LoginResponse> {
    return from(this.geo.current()).pipe(switchMap(loc => send(loc ? { ...body, ...loc } : body)));
  }

  /** Employee sign-in: employee ID (emp_code) + password, checked against hr_employees. */
  loginEmployee(empCode: string, password: string, deviceName = 'web'): Observable<LoginResponse> {
    return this.withLocation({ emp_code: empCode, password, device_name: deviceName }, body => this.api.POST(ApiRoutesConstants.AUTH_EMPLOYEE_LOGIN, body))
      .pipe(tap((response: LoginResponse) => this.handleAuthResponse(response)));
  }

  /** Customer sign-in step 1: send an OTP to a registered mobile number (customers table). */
  sendCustomerOtp(phone: string): Observable<ApiResponse<unknown>> {
    return this.api.POST(ApiRoutesConstants.AUTH_CUSTOMER_OTP_SEND, { phone });
  }

  /** Customer sign-in step 2: verify the OTP and start the session. */
  verifyCustomerOtp(phone: string, otp: string, deviceName = 'web'): Observable<LoginResponse> {
    return this.withLocation({ phone, otp, device_name: deviceName }, body => this.api.POST(ApiRoutesConstants.AUTH_CUSTOMER_OTP_VERIFY, body))
      .pipe(tap((response: LoginResponse) => this.handleAuthResponse(response)));
  }

  refreshAccessToken(): Observable<LoginResponse> {
    return this.api
      .POST(ApiRoutesConstants.AUTH_REFRESH, { refresh_token: this.readRefreshToken() })
      .pipe(tap((response: LoginResponse) => this.handleAuthResponse(response)));
  }

  loadPermissions(): Observable<SidebarModule[]> {
    return this.api.GET(ApiRoutesConstants.USER_ROLE_ACCESS).pipe(
      map((response: any) => (response?.data ?? []) as SidebarModule[]),
      tap((modules: SidebarModule[]) => this.applyPermissions(modules)),
      catchError(() => of([] as SidebarModule[])),
    );
  }

  private applyPermissions(modules: SidebarModule[]): void {
    localStorage.setItem(AUTH_PERMISSIONS_KEY, JSON.stringify(modules));
    this.permissions.set(modules);
  }

  hasModuleAccess(slugName: string): boolean {
    return flattenModuleSlugs(this.permissions()).has(slugName);
  }

  /**
   * True when Roles & Permissions assigns the signed-in role to this module action (e.g. 'sitting-notes').
   * Follows the matrix for every role; the API already hands Super Admin the Roles & Permissions actions
   * it can never lose, so no special case is needed here.
   */
  /** The action's label as set on Roles & Permissions, or the fallback when it is not defined. */
  actionName(actionSlug: string, fallback: string): string {
    return actionLabel(this.permissions(), actionSlug) || fallback;
  }

  /** The employee gave the KYC and bank details HR left to them. */
  profileCompleted(): void {
    const user = { ...this.currentUser(), profile_pending: false } as AuthUser;
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    this.currentUser.set(user);
  }

  /** The temporary password was replaced. */
  passwordChanged(): void {
    const user = { ...this.currentUser(), must_change_password: false } as AuthUser;
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    this.currentUser.set(user);
  }

  hasActionAccess(actionSlug: string): boolean {
    return flattenActionSlugs(this.permissions()).has(actionSlug);
  }

  /** Whether the role holds a module tab (Roles & Permissions -> Assign Permissions). */
  hasTabAccess(tabSlug: string): boolean {
    const has = (modules: SidebarModule[] | undefined): boolean => (modules ?? []).some(m =>
      (m.tabs ?? []).some(t => t.slug_name === tabSlug && Number(t.permission) === 1) || has(m.sub_modules));
    return has(this.permissions());
  }

  /** The action (url, logo, name from Roles & Permissions) when the signed-in role has it, else undefined. */
  actionDetails(actionSlug: string): SidebarAction | undefined {
    return findAction(this.permissions(), actionSlug);
  }

  forgotPassword(email: string): Observable<ApiResponse<unknown>> {
    return this.api.POST(ApiRoutesConstants.AUTH_FORGOT_PASSWORD, { email });
  }

  resetPassword(payload: ResetPasswordPayload): Observable<ApiResponse<unknown>> {
    return this.api.POST(ApiRoutesConstants.AUTH_RESET_PASSWORD, payload);
  }

  /**
   * User sign-out (Logout button, idle timeout): cancels the other in-flight requests, sends the logout call (revokes
   * the access + refresh token) and clears the local session immediately - it does not wait for the API's answer.
   */
  /** Fires the moment Logout is clicked: the interceptor drops every other API request still in flight. */
  readonly sessionEnding$ = new Subject<void>();

  signOut(deviceName = 'web'): Observable<void> {
    const refreshToken = this.readRefreshToken();
    if (!this.readAccessToken()) {
      this.logout();
      return of(undefined);
    }
    this.idleService.stop();
    // 1) cancel every other request in flight, 2) send the logout call right away (the token is read as it is sent),
    // 3) leave at once - the page does not wait for the API's answer, and a failed call changes nothing.
    this.sessionEnding$.next();
    this.api.POST(ApiRoutesConstants.AUTH_LOGOUT, { refresh_token: refreshToken, device_name: deviceName })
      .pipe(catchError(() => of(undefined)))
      .subscribe();
    this.logout();
    return of(undefined);
  }

  /** The sign-out call itself: never cancelled by `sessionEnding$`. */
  isLogoutUrl(url: string): boolean {
    return url === `${environment.apiBaseUrl}${ApiRoutesConstants.AUTH_LOGOUT}`;
  }

  /** Clears the local session only (no API call) - used when the session is already invalid (401 / failed refresh). */
  logout(navigateToLogin = true): void {
    this.idleService.stop();
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(TOKEN_TYPE_KEY);
    localStorage.removeItem(TOKEN_EXPIRES_AT_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(MENUS_KEY);
    localStorage.removeItem(AUTH_PERMISSIONS_KEY);
    this.currentUser.set(null);
    this.menus.set([]);
    this.permissions.set([]);
    this.isAuthenticated.set(false);
    this.closeOpenPopups();

    if (navigateToLogin) {
      this.router.navigate(['/login']);
    }
  }

  /**
   * Sign-out (idle timeout, 401, Logout) leaves nothing of the old session on the login page: every SweetAlert popup
   * (error / confirm / urgent alert) and every Material dialog (forms, reviews) is closed.
   */
  private closeOpenPopups(): void {
    try { Swal.close(); } catch { /* no popup open */ }
    try {
      // looked up lazily: MatDialog is not needed (or constructed) until a session actually ends
      this.injector.get(MatDialog, null)?.closeAll();
    } catch { /* dialog service not available */ }
  }

  getAccessToken(): string | null {
    return this.readAccessToken();
  }

  getRefreshToken(): string | null {
    return this.readRefreshToken();
  }

  getAuthorizationHeader(): string | null {
    const token = this.readAccessToken();
    if (!token) {
      return null;
    }
    const tokenType = localStorage.getItem(TOKEN_TYPE_KEY) || 'Bearer';
    return `${tokenType} ${token}`;
  }

  isApiUrl(url: string): boolean {
    return url.startsWith(environment.apiBaseUrl);
  }

  isAuthEndpoint(url: string): boolean {
    const loginUrl = `${environment.apiBaseUrl}${ApiRoutesConstants.AUTH_LOGIN}`;
    const refreshUrl = `${environment.apiBaseUrl}${ApiRoutesConstants.AUTH_REFRESH}`;
    const forgotPasswordUrl = `${environment.apiBaseUrl}${ApiRoutesConstants.AUTH_FORGOT_PASSWORD}`;
    const resetPasswordUrl = `${environment.apiBaseUrl}${ApiRoutesConstants.AUTH_RESET_PASSWORD}`;
    const portalUrls = [ApiRoutesConstants.AUTH_EMPLOYEE_LOGIN, ApiRoutesConstants.AUTH_CUSTOMER_OTP_SEND, ApiRoutesConstants.AUTH_CUSTOMER_OTP_VERIFY].map(r => `${environment.apiBaseUrl}${r}`);
    return url === loginUrl || url === refreshUrl || url === forgotPasswordUrl || url === resetPasswordUrl || portalUrls.includes(url);
  }

  private handleAuthResponse(response: LoginResponse): void {
    if (response?.success && response.data) {
      if (!response.data.token || !response.data.refresh_token) {
        throw new Error('Auth response is missing access_token / refresh_token.');
      }
      this.persistSession(response.data, response.Menus);
    }
  }

  private persistSession(data: LoginResponseData, menus?: SidebarModule[]): void {
    localStorage.setItem(ACCESS_TOKEN_KEY, data.token);
    localStorage.setItem(REFRESH_TOKEN_KEY, data.refresh_token);
    localStorage.setItem(TOKEN_TYPE_KEY, data.token_type || 'Bearer');

    const expiresIn = Number(data.expires_in);
    if (Number.isFinite(expiresIn) && expiresIn > 0) {
      localStorage.setItem(TOKEN_EXPIRES_AT_KEY, String(Date.now() + expiresIn * 1000));
    }

    if (data.user) {
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
      this.currentUser.set(data.user);
    }

    if (menus) {
      localStorage.setItem(MENUS_KEY, JSON.stringify(menus));
      this.menus.set(menus);
      this.applyPermissions(menus);
    }

    this.isAuthenticated.set(true);
    this.idleService.start(() => this.signOut().subscribe());
  }

  private readAccessToken(): string | null {
    return this.readStoredToken(ACCESS_TOKEN_KEY);
  }

  private readRefreshToken(): string | null {
    return this.readStoredToken(REFRESH_TOKEN_KEY);
  }

  private readStoredToken(key: string): string | null {
    const value = localStorage.getItem(key);
    return value && value !== 'undefined' && value !== 'null' ? value : null;
  }

  private readUser(): AuthUser | null {
    try {
      return JSON.parse(localStorage.getItem(AUTH_USER_KEY) || 'null');
    } catch {
      return null;
    }
  }

  private readMenus(): SidebarModule[] {
    try {
      return JSON.parse(localStorage.getItem(MENUS_KEY) || '[]');
    } catch {
      return [];
    }
  }

  private readPermissions(): SidebarModule[] {
    try {
      return JSON.parse(localStorage.getItem(AUTH_PERMISSIONS_KEY) || '[]');
    } catch {
      return [];
    }
  }

  private menusInFlight = false;

  /**
   * Re-reads the sidebar (GET side-bar). Page opens and tab refocus call it without `force`: one read at most per minute
   * (the socket's `permissions` event pushes real changes). A save in Roles & Permissions or the socket pass `force`.
   * A read already in flight is never doubled.
   */
  refreshMenus(force = false): void {
    if (this.menusInFlight) return;
    if (!force && Date.now() - this.menusRefreshedAt < 60_000) return;
    this.menusInFlight = true;
    this.menusRefreshedAt = Date.now();
    this.api.GET(ApiRoutesConstants.ROLES_PERMISSION_SIDEBAR).pipe(finalize(() => { this.menusInFlight = false; })).subscribe({
      next: (res: any) => {
        const menus: SidebarModule[] | undefined = res?.Menus ?? res?.data;

        if (menus) {
          localStorage.setItem(MENUS_KEY, JSON.stringify(menus));
          this.menus.set(menus);
          this.applyPermissions(menus);
        }
      },
      error: () => undefined,
    });
  }
}