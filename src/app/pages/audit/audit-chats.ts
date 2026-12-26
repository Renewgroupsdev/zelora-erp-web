import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { auditError } from './audit-meta';
import { initials } from '../../shared/utils/format.util';
import { saveBlob } from '../../shared/utils/export.util';

interface ChatRow {
  id: number;
  sender: string;
  sender_role: string | null;
  recipient: string | null;
  recipient_role: string | null;
  branch: string;
  text: string;
  file: string | null;
  at: string;
  deleted_by: string | null;
  deleted_at: string | null;
  /** Earlier texts of an edited message, oldest first. */
  edits: { text: string; until: string }[];
}

interface ChatUnitOption {
  key: string;
  type: 'branch' | 'franchise';
  name: string;
}

/** Audit Trail -> Chat History: every group and private chat message (read-only). */
@Component({
  selector: 'app-audit-chats',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styleUrls: ['./audit.scss', './audit-chats.scss'],
  template: `
    <div class="au-page ch-page">
      <section class="ch-hero">
        <svg class="ch-art" viewBox="0 0 520 120" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
          <path class="wave" d="M0 120 C90 115 120 55 210 62 S330 105 400 60 S480 20 520 28 V120 Z" />
          <path class="wave soft" d="M60 120 C170 108 200 80 290 90 S420 100 520 62 V120 Z" />
          <g class="dots">
            @for (r of [0, 1, 2, 3]; track r) { @for (c of [0, 1, 2, 3, 4, 5]; track c) { <circle [attr.cx]="30 + c * 15" [attr.cy]="16 + r * 13" r="2" /> } }
          </g>
          <path class="bubble-blue" d="M322 28 q0 -14 16 -15 l56 -6 q17 -1 19 14 l4 32 q2 15 -14 18 l-42 6 -20 20 -2 -18 q-13 0 -14 -14 Z" />
          <path class="bubble-white" d="M394 46 q2 -15 18 -14 l54 8 q17 3 15 18 l-4 26 q-3 15 -18 14 l-4 0 1 15 -18 -17 -34 -5 q-15 -3 -14 -18 Z" />
          <g class="on-blue"><circle cx="347" cy="45" r="6" /><circle cx="366" cy="43" r="6" /><circle cx="385" cy="41" r="6" /></g>
          <g class="on-white"><circle cx="418" cy="63" r="5.5" /><circle cx="436" cy="67" r="5.5" /><circle cx="454" cy="71" r="5.5" /></g>
        </svg>
        <div class="ch-title">
          <span class="ch-logo"><i class="bi bi-chat-square-text" aria-hidden="true"></i></span>
          <div><h1>Chat History</h1><p>Every group and private chat message, with who sent it, who received it, the branch and the time.</p></div>
        </div>
        @if (allowed) {
          <div class="ch-kinds" role="group" aria-label="Chat type">
            @for (k of kinds; track k.value) {
              <button type="button" [class.active]="kind === k.value" [attr.aria-pressed]="kind === k.value" (click)="kind = k.value; load(1)"><i class="bi" [ngClass]="k.icon"></i> {{ k.label }}</button>
            }
          </div>
        }
      </section>

      @if (!allowed) {
        <div class="au-panel"><div class="au-state denied" role="alert"><i class="bi bi-lock-fill"></i><strong>Access denied</strong>Your role does not have permission to view chat history.</div></div>
      } @else {
        <form class="ch-filters" role="search" aria-label="Filter messages" (ngSubmit)="load(1)">
          <div class="f search">
            <label for="au-ch-search">Search</label>
            <div class="ch-row">
              <span class="ch-search"><i class="bi bi-search" aria-hidden="true"></i><input id="au-ch-search" name="search" type="search" placeholder="Enter message text..." [(ngModel)]="search" /></span>
              <button type="submit" class="ch-go"><i class="bi bi-search"></i> Search</button>
            </div>
          </div>
          <div class="f unit">
            <label for="au-ch-unit">Branch / Franchise</label>
            <select id="au-ch-unit" name="unit" [(ngModel)]="unit" (ngModelChange)="load(1)">
              <option value="">All branches &amp; franchises</option>
              <option value="all">Announcements only</option>
              <optgroup label="Branches">@for (u of branches(); track u.key) { <option [value]="u.key">{{ u.name }}</option> }</optgroup>
              <optgroup label="Franchises">@for (u of franchises(); track u.key) { <option [value]="u.key">{{ u.name }}</option> }</optgroup>
            </select>
          </div>
          <div class="f date"><label for="au-ch-from">From</label><input id="au-ch-from" name="from" class="au-input" type="date" data-any-date [(ngModel)]="from" (ngModelChange)="load(1)" /></div>
          <div class="f date"><label for="au-ch-to">To</label><input id="au-ch-to" name="to" class="au-input" type="date" data-any-date [(ngModel)]="to" (ngModelChange)="load(1)" /></div>
        </form>

        <div class="ch-list" [attr.aria-busy]="loading()">
          @if (error()) {
            <div class="au-state error" role="alert"><i class="bi bi-exclamation-octagon"></i><strong>Could not load messages</strong>{{ error() }}</div>
          } @else if (!rows().length) {
            <div class="au-state"><i class="bi bi-chat-left"></i><strong>{{ loading() ? 'Loading…' : 'No messages found' }}</strong></div>
          } @else {
            @for (day of days(); track day.key) {
              <div class="ch-day">
                <span><i class="bi bi-calendar3" aria-hidden="true"></i> {{ day.rows[0].at | date:'EEEE, d MMM y' }}</span>
                <span><i class="bi bi-clock" aria-hidden="true"></i> {{ day.rows[0].at | date:'h:mm a' }}</span>
              </div>
              @for (m of day.rows; track m.id) {
                <article class="ch-item" [class.private]="m.recipient" [class.announce]="isAnnouncement(m)">
                  <span class="ch-avatar" aria-hidden="true">{{ initials(m.sender) }}</span>
                  <div class="ch-body">
                    <header>
                      <span class="who"><b>{{ m.sender }}</b><small>({{ m.sender_role }})</small></span>
                      @if (m.recipient) {
                        <i class="bi bi-arrow-right" aria-label="to"></i>
                        <span class="who"><b>{{ m.recipient }}</b><small>({{ m.recipient_role }})</small></span>
                      } @else if (isAnnouncement(m)) {
                        <i class="bi bi-arrow-right" aria-label="to"></i>
                        <span class="who"><b>Everyone</b></span>
                      }
                      <span class="ch-chip kind"><i class="bi" [ngClass]="m.recipient ? 'bi-lock-fill' : isAnnouncement(m) ? 'bi-megaphone-fill' : 'bi-people-fill'"></i> {{ m.recipient ? 'Private' : isAnnouncement(m) ? 'Announcement' : 'Group' }}</span>
                      <span class="ch-chip place"><i class="bi bi-geo-alt-fill"></i> {{ isAnnouncement(m) ? 'All Branches' : m.branch }}</span>
                      <time [attr.datetime]="m.at">{{ m.at | date:'h:mm a' }}</time>
                    </header>
                    @if (m.text) { <p class="text" [class.removed]="m.deleted_by">{{ m.text }}</p> }
                    @if (m.file) { <button type="button" class="ch-file" (click)="download(m)"><i class="bi bi-paperclip"></i> {{ m.file }}</button> }
                    @for (e of m.edits; track $index) { <div class="ch-edit"><i class="bi bi-pencil"></i> Before edit ({{ e.until | date:'d MMM, h:mm a' }}): <b>{{ e.text }}</b></div> }
                    @if (m.deleted_by) { <div class="ch-deleted"><i class="bi bi-trash3-fill"></i> Deleted by {{ m.deleted_by }}, {{ m.deleted_at | date:'d MMM, h:mm a' }}</div> }
                  </div>
                </article>
              }
            }
            <div class="ch-pager">
              <span><i class="bi bi-chat" aria-hidden="true"></i> {{ total() }} messages</span>
              <span class="nav">
                <button type="button" (click)="load(page() - 1)" [disabled]="page() <= 1 || loading()">Previous</button>
                Page {{ page() }} of {{ lastPage() }}
                <button type="button" (click)="load(page() + 1)" [disabled]="page() >= lastPage() || loading()">Next</button>
              </span>
            </div>
          }
        </div>
      }
    </div>`,
})
export class AuditChatHistory {
  private readonly api = inject(ApiDataService);
  protected readonly allowed = inject(AuthService).hasActionAccess('view-audit-chat');

  protected readonly initials = initials;
  protected readonly kinds = [
    { value: '', label: 'All Chats', icon: 'bi-chat-dots' },
    { value: 'group', label: 'Group', icon: 'bi-people' },
    { value: 'private', label: 'Private', icon: 'bi-lock' },
  ];
  protected search = '';
  protected from = '';
  protected to = '';
  protected kind = '';
  protected unit = '';
  private readonly units = signal<ChatUnitOption[]>([]);
  protected readonly branches = computed(() => this.units().filter(u => u.type === 'branch'));
  protected readonly franchises = computed(() => this.units().filter(u => u.type === 'franchise'));
  protected readonly rows = signal<ChatRow[]>([]);
  protected readonly page = signal(1);
  protected readonly lastPage = signal(1);
  protected readonly total = signal(0);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  /** The page's messages under their day, newest first (the order the API sends). */
  protected readonly days = computed(() => {
    const days: { key: string; rows: ChatRow[] }[] = [];
    for (const m of this.rows()) {
      const key = new Date(m.at).toDateString();
      if (days.at(-1)?.key !== key) days.push({ key, rows: [] });
      days.at(-1)!.rows.push(m);
    }
    return days;
  });

  constructor() {
    if (this.allowed) this.load(1);
  }

  protected isAnnouncement(m: ChatRow): boolean {
    return !m.recipient && m.branch === 'All (common chat)';
  }

  protected download(m: ChatRow): void {
    this.api.GET_BLOB(`${ApiRoutesConstants.AUDIT}/chats/${m.id}/file`).subscribe({
      next: (blob: Blob) => saveBlob(blob, m.file ?? 'file'),
      error: (err: any) => this.error.set(auditError(err).message),
    });
  }

  protected load(page: number): void {
    const params = new URLSearchParams({ page: String(page) });
    for (const [key, value] of Object.entries({ search: this.search.trim(), from: this.from, to: this.to, kind: this.kind, unit: this.unit })) {
      if (value) params.set(key, value);
    }
    this.loading.set(true);
    this.error.set('');
    this.api.GET(`${ApiRoutesConstants.AUDIT}/chats?${params}`).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: (res: any) => {
        this.rows.set(res?.data ?? []);
        this.units.set(res?.units ?? []);
        this.page.set(res?.pagination?.current_page ?? 1);
        this.lastPage.set(res?.pagination?.last_page ?? 1);
        this.total.set(res?.pagination?.total ?? 0);
      },
      error: (err: any) => this.error.set(auditError(err).message),
    });
  }
}
