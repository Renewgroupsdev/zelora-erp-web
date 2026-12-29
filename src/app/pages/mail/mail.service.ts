import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const BASE = `${environment.apiBaseUrl}mailbox`;

/** A fixed folder, or the id of one of the user's own Gmail labels (Label_12). */
export type MailFolder = 'inbox' | 'starred' | 'snoozed' | 'sent' | 'drafts' | 'purchases' | 'important' | 'scheduled' | 'all' | 'spam' | 'trash' | `Label_${string}`;

export interface MailLabel {
  id: `Label_${string}`;
  name: string;
}

export interface MailLabels {
  labels: MailLabel[];
  counts: { drafts: number; spam: number };
}

export interface MailAccount {
  connected: boolean;
  provider: string | null;
  email: string | null;
  display_name: string | null;
  /** Signed in with Google: Gmail's extra folders and labels work. */
  gmail?: boolean;
  providers: { key: string; label: string; domains: string[] }[];
  /** True when the administrator has set up "Sign in with Google". */
  google_sign_in: boolean;
  /** Set by connect when reading works but sending does not. */
  warning?: string | null;
}

export interface MailAddress {
  name: string;
  email: string;
}

export interface MailSummary {
  /** A number over IMAP, a hex string from Gmail. */
  uid: number | string;
  subject: string;
  from: MailAddress[];
  to: MailAddress[];
  date: string | null;
  seen: boolean;
  starred: boolean;
}

export interface MailMessage extends MailSummary {
  cc: MailAddress[];
  reply_to: MailAddress[];
  html: string;
  text: string;
  attachments: { index: number; name: string; size: number }[];
}

export interface MailPage {
  messages: MailSummary[];
  total: number;
  page: number;
  per_page: number;
}

/** The signed-in user's own mailbox (API /mailbox). Errors are thrown; `mailError` turns one into a message. */
@Injectable({ providedIn: 'root' })
export class MailService {
  private readonly http = inject(HttpClient);
  /** Unread mails in the inbox, shown on the top bar. */
  readonly unread = signal(0);

  private async data<T>(request: Observable<unknown>): Promise<T> {
    return ((await firstValueFrom(request)) as { data: T }).data;
  }

  account(): Promise<MailAccount> {
    return this.data(this.http.get(BASE));
  }

  connect(body: { provider: string; email: string; password: string; display_name: string }): Promise<MailAccount> {
    return this.data(this.http.post(BASE, body));
  }

  /** The Google sign-in page; it comes back to `returnUrl` with a code for `googleFinish`. */
  googleStart(returnUrl: string, email: string): Promise<{ url: string }> {
    return this.data(this.http.post(`${BASE}/google`, { return_url: returnUrl, email: email || null }));
  }

  googleFinish(code: string, state: string): Promise<MailAccount> {
    return this.data(this.http.post(`${BASE}/google/finish`, { code, state }));
  }

  async disconnect(): Promise<MailAccount> {
    const account = await this.data<MailAccount>(this.http.delete(BASE));
    this.unread.set(0);
    return account;
  }

  list(folder: MailFolder, page: number, search: string): Promise<MailPage> {
    const params = new HttpParams().set('folder', folder).set('page', page).set('search', search);
    return this.data(this.http.get(`${BASE}/messages`, { params }));
  }

  read(folder: MailFolder, uid: number | string): Promise<MailMessage> {
    return this.data(this.http.get(`${BASE}/messages/${folder}/${uid}`));
  }

  remove(folder: MailFolder, uid: number | string): Promise<unknown> {
    return this.data(this.http.delete(`${BASE}/messages/${folder}/${uid}`));
  }

  star(folder: MailFolder, uid: number | string, starred: boolean): Promise<unknown> {
    return this.data(this.http.post(`${BASE}/messages/${folder}/${uid}/star`, { starred }));
  }

  labels(): Promise<MailLabels> {
    return this.data(this.http.get(`${BASE}/labels`));
  }

  createLabel(name: string): Promise<unknown> {
    return this.data(this.http.post(`${BASE}/labels`, { name }));
  }

  renameLabel(id: string, name: string): Promise<unknown> {
    return this.data(this.http.put(`${BASE}/labels/${id}`, { name }));
  }

  deleteLabel(id: string): Promise<unknown> {
    return this.data(this.http.delete(`${BASE}/labels/${id}`));
  }

  setLabel(folder: MailFolder, uid: number | string, label: string, on: boolean): Promise<unknown> {
    return this.data(this.http.post(`${BASE}/messages/${folder}/${uid}/label`, { label, on }));
  }

  send(form: FormData): Promise<unknown> {
    return this.data(this.http.post(`${BASE}/messages`, form));
  }

  attachment(folder: MailFolder, uid: number | string, index: number): Promise<Blob> {
    return firstValueFrom(this.http.get(`${BASE}/messages/${folder}/${uid}/attachments/${index}`, { responseType: 'blob' }));
  }

  /** Keeps the top-bar badge current; a mail server problem must never disturb the rest of the app. */
  async refreshUnread(): Promise<void> {
    try {
      this.unread.set((await this.data<{ unread: number }>(this.http.get(`${BASE}/unread`))).unread);
    } catch {
      // the Mail page reports the problem when it is opened
    }
  }
}

export function mailError(e: unknown): string {
  const body = (e as { error?: { message?: string; errors?: Record<string, unknown> } })?.error;
  // Only validation errors are lists; a server fault sends its debug text as a plain string, which stays hidden.
  const field = Object.values(body?.errors ?? {}).find(Array.isArray)?.[0] as string | undefined;
  return field ?? body?.message ?? 'Something went wrong. Please try again.';
}
