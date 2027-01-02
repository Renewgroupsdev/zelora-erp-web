import { CommonModule } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Observable, Subject, catchError, debounceTime, map, merge, of, switchMap } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { apiErrorMessage } from '../../../shared/common-services/work-task.service';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { PageLoader } from '../../../shared/components/page-loader/page-loader';
import { displayDate, displayTime, isoDate } from '../../../shared/utils/format.util';
import { injectHrTabs } from '../hr-list-base';

interface UsedApp {
  package_name: string;
  label: string;
  seconds: number;
  opens: number;
}

interface ActivityReport {
  id: number;
  employee: { id: number; emp_code: string; name: string; designation: string | null; branch: string } | null;
  platform: 'android' | 'ios';
  app_status: 'background' | 'closed';
  from: string;
  to: string;
  used_seconds: number;
  apps: UsedApp[];
}

interface ActivityPage {
  data: ActivityReport[];
  pagination: { current_page: number; last_page: number; total: number };
  stats: { reports: number; employees: number; used_seconds: number; top_apps: UsedApp[] };
}

/** 4_320 -> "1h 12m", 45 -> "45s". */
export function usedTime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/**
 * App Activity: time employees spent in other apps while checked in, sent by the employee app (GET hr/app-activity).
 * Shown to the roles ticked on the "App Activity" tab (Assign Permissions); the API checks the same tick.
 */
@Component({
  selector: 'app-hr-app-activity',
  standalone: true,
  imports: [CommonModule, FormsModule, ModuleTabs, PageLoader],
  templateUrl: './app-activity.html',
  styleUrls: ['../../../shared/styles/erp-page.scss', '../tasks/tasks.scss', './app-activity.scss'],
})
export class AppActivity {
  private readonly api = inject(ApiDataService);

  readonly tabs = injectHrTabs();
  readonly displayDate = displayDate;
  readonly displayTime = displayTime;
  readonly usedTime = usedTime;
  readonly today = isoDate();

  readonly from = signal(this.today);
  readonly to = signal(this.today);
  readonly search = signal('');
  readonly page = signal(1);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly result = signal<ActivityPage | null>(null);
  readonly rows = computed(() => this.result()?.data ?? []);
  readonly stats = computed(() => this.result()?.stats ?? null);
  readonly lastPage = computed(() => this.result()?.pagination.last_page ?? 1);

  private readonly reload = new Subject<void>();
  private readonly typed = new Subject<void>();

  constructor() {
    merge(this.reload, this.typed.pipe(debounceTime(350))).pipe(
      // switchMap: an answer to older filters never replaces a newer one.
      switchMap(() => {
        this.loading.set(true);
        this.error.set('');
        return (this.api.GET(this.url()) as Observable<ActivityPage>).pipe(
          map(page => ({ page, message: '' })),
          catchError(err => of({ page: null, message: apiErrorMessage(err, 'App activity could not be loaded. Please try again.') })),
        );
      }),
      takeUntilDestroyed(inject(DestroyRef)),
    ).subscribe(({ page, message }) => {
      this.result.set(page);
      this.error.set(message);
      this.loading.set(false);
    });
    this.load();
  }

  load(): void {
    this.reload.next();
  }

  setFrom(value: string): void {
    this.from.set(value || this.today);
    if (this.to() < this.from()) this.to.set(this.from());
    this.goTo(1);
  }

  setTo(value: string): void {
    this.to.set(value || this.today);
    if (this.from() > this.to()) this.from.set(this.to());
    this.goTo(1);
  }

  setSearch(value: string): void {
    this.search.set(value);
    this.page.set(1);
    this.typed.next();
  }

  goTo(page: number): void {
    this.page.set(Math.max(1, page));
    this.load();
  }

  private url(): string {
    const query = new URLSearchParams({ from: this.from(), to: this.to(), page: String(this.page()), per_page: '25' });
    const search = this.search().trim();
    if (search) query.set('search', search);
    return `${ApiRoutesConstants.HR_APP_ACTIVITY}?${query}`;
  }
}
