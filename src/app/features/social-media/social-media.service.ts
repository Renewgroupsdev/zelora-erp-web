import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiDataService } from '../../core/http/api.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import {
  SmAccountsResponse, SmAchievement, SmGroup, SmHistoryWeek, SmInsightRow, SmLog, SmMedia, SmPagination, SmPlatform, SmPost, SmSaveBody,
  SmStatus, SmWeeklyPlan,
} from './social-media.models';

type Msg<T> = { success: boolean; message: string | null; data: T };
type Params = Record<string, string | number | boolean | null | undefined>;

const qs = (p: Params): string => {
  const s = Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  return s ? `?${s}` : '';
};

/** Social Media Planner through the Laravel API. The browser never talks to Meta and never sees a token. */
@Injectable({ providedIn: 'root' })
export class SocialMediaService {
  private readonly api = inject(ApiDataService);
  private readonly base = ApiRoutesConstants.SOCIAL_POSTS;

  accounts(): Observable<SmAccountsResponse> { return (this.api.GET(`${this.base}/accounts`) as Observable<any>).pipe(map(r => r.data)); }
  refreshAccounts(): Observable<Msg<{ accounts: SmAccountsResponse['accounts']; warnings: string[] }>> { return this.api.POST(`${this.base}/accounts/refresh`, {}) as Observable<any>; }

  list(params: { group?: SmGroup; status?: SmStatus | null; platform?: SmPlatform | null; connection_id?: number | null; post_type?: string | null; search?: string; from?: string; to?: string; page?: number; per_page?: number }): Observable<{ data: SmPost[]; pagination: SmPagination; counts: Partial<Record<SmStatus, number>> }> {
    return (this.api.GET(`${this.base}${qs(params)}`) as Observable<any>).pipe(map(r => ({ data: r?.data ?? [], pagination: r?.meta?.pagination, counts: r?.meta?.counts ?? {} })));
  }

  calendar(params: { from: string; to: string; connection_id?: number | null; platform?: SmPlatform | null; status?: SmStatus | null }): Observable<SmPost[]> {
    return (this.api.GET(`${this.base}/calendar${qs(params)}`) as Observable<any>).pipe(map(r => r.data ?? []));
  }

  get(id: number): Observable<SmPost> { return (this.api.GET(`${this.base}/${id}`) as Observable<any>).pipe(map(r => r.data)); }
  logs(id: number): Observable<SmLog[]> { return (this.api.GET(`${this.base}/${id}/publish-logs`) as Observable<any>).pipe(map(r => r.data ?? [])); }

  upload(file: File, extra: { width?: number | null; height?: number | null; duration?: number | null; thumbnail?: Blob | null }): Observable<Msg<SmMedia>> {
    const form = new FormData();
    form.append('file', file);
    if (extra.width) form.append('width', String(Math.round(extra.width)));
    if (extra.height) form.append('height', String(Math.round(extra.height)));
    if (extra.duration) form.append('duration', String(extra.duration));
    if (extra.thumbnail) form.append('thumbnail', extra.thumbnail, 'thumbnail.jpg');
    return this.api.POST(`${this.base}/media`, form) as Observable<any>;
  }
  removeMedia(id: number): Observable<Msg<null>> { return this.api.Delete(`${this.base}/media/${id}`, {}) as Observable<any>; }

  create(body: SmSaveBody): Observable<Msg<SmPost>> { return this.api.POST(this.base, body) as Observable<any>; }
  update(id: number, body: Partial<SmSaveBody>): Observable<Msg<SmPost>> { return this.api.PUT(`${this.base}/${id}`, body) as Observable<any>; }
  remove(id: number): Observable<Msg<null>> { return this.api.Delete(`${this.base}/${id}`, {}) as Observable<any>; }

  publish(id: number): Observable<Msg<SmPost>> { return this.api.POST(`${this.base}/${id}/publish`, {}) as Observable<any>; }
  schedule(id: number, date: string, time: string, timezone: string): Observable<Msg<SmPost>> {
    return this.api.POST(`${this.base}/${id}/reschedule`, { scheduled_date: date, scheduled_time: time, timezone }) as Observable<any>;
  }
  cancel(id: number): Observable<Msg<SmPost>> { return this.api.POST(`${this.base}/${id}/cancel`, {}) as Observable<any>; }
  retry(id: number, platform?: SmPlatform): Observable<Msg<SmPost>> { return this.api.POST(`${this.base}/${id}/retry`, platform ? { platform } : {}) as Observable<any>; }
  syncScheduled(connectionId?: number | null): Observable<Msg<null>> { return this.api.POST(`${this.base}/sync-scheduled`, connectionId ? { connection_id: connectionId } : {}) as Observable<any>; }

  weeklyPlan(connectionId?: number | null, date?: string): Observable<SmWeeklyPlan> { return (this.api.GET(`${this.base}/weekly-plan${qs({ connection_id: connectionId, date })}`) as Observable<any>).pipe(map(r => r.data)); }
  planHistory(connectionId?: number | null, weeks = 8): Observable<SmHistoryWeek[]> { return (this.api.GET(`${this.base}/plan-history${qs({ connection_id: connectionId, weeks })}`) as Observable<any>).pipe(map(r => r.data ?? [])); }
  achievements(connectionId?: number | null): Observable<SmAchievement[]> { return (this.api.GET(`${this.base}/achievements${qs({ connection_id: connectionId })}`) as Observable<any>).pipe(map(r => r.data ?? [])); }

  insights(params: { connection_id?: number | null; platform?: SmPlatform | null; page?: number }): Observable<{ data: SmInsightRow[]; pagination: SmPagination }> {
    return (this.api.GET(`${this.base}/insights${qs(params)}`) as Observable<any>).pipe(map(r => ({ data: r?.data ?? [], pagination: r?.meta?.pagination })));
  }
  refreshInsights(id: number): Observable<Msg<SmPost>> { return this.api.POST(`${this.base}/${id}/insights/refresh`, {}) as Observable<any>; }
}
