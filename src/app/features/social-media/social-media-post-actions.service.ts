import { Injectable, inject } from '@angular/core';
import { Observable, of, from, switchMap, map, catchError } from 'rxjs';
import { ToastService } from '../../shared/common-services/toast.service';
import { SmPost, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';

/** Confirm -> call -> toast for the post actions shared by the lists, calendar and detail page. Emits the updated post (null on cancel / error). */
@Injectable({ providedIn: 'root' })
export class SocialMediaPostActions {
  private readonly api = inject(SocialMediaService);
  private readonly toast = inject(ToastService);

  publishNow(p: SmPost): Observable<SmPost | null> {
    return this.confirmThen(`Publish now?`, 'The post goes live on ' + p.platforms.map(r => r.platform === 'instagram' ? 'Instagram' : 'Facebook').join(' and ') + ' right away.', 'Publish now',
      () => this.api.publish(p.id), 'Publishing started');
  }

  cancel(p: SmPost): Observable<SmPost | null> {
    return this.confirmThen('Cancel this post?', 'It will not be published. A Facebook post Meta holds for later is removed from Meta first.', 'Cancel post',
      () => this.api.cancel(p.id), 'Post cancelled');
  }

  remove(p: SmPost): Observable<boolean> {
    const live = p.platforms.some(r => r.status === 'PUBLISHED');
    return from(this.toast.confirm('Delete this post?', live ? 'It is removed from the planner only. The published post stays on Facebook / Instagram.' : 'The draft or schedule is removed.', 'Delete')).pipe(
      switchMap(ok => ok ? this.api.remove(p.id).pipe(map(() => { this.toast.success('Post deleted'); return true; }), catchError(err => { this.toast.error('Could not delete the post', smError(err)); return of(false); })) : of(false)));
  }

  retry(p: SmPost): Observable<SmPost | null> {
    const unconfirmed = p.platforms.some(r => r.status === 'FAILED' && (r.error_message ?? '').includes('did not confirm'));
    return this.confirmThen('Retry publishing?', unconfirmed ? 'Meta did not confirm an earlier attempt. Check the account first so the post is not published twice.' : 'The failed platforms are published again.', 'Retry',
      () => this.api.retry(p.id), 'Retry started');
  }

  reschedule(p: SmPost, date: string, time: string, timezone: string): Observable<SmPost | null> {
    return this.api.schedule(p.id, date, time, timezone).pipe(
      map(r => { this.toast.success('Post scheduled'); return r.data; }),
      catchError(err => { this.toast.error('Could not schedule the post', smError(err)); return of(null); }));
  }

  private confirmThen(title: string, text: string, button: string, call: () => Observable<{ data: SmPost }>, done: string): Observable<SmPost | null> {
    return from(this.toast.confirm(title, text, button)).pipe(
      switchMap(ok => ok ? call().pipe(map(r => { this.toast.success(done); return r.data; }), catchError(err => { this.toast.error('The action failed', smError(err)); return of(null); })) : of(null)));
  }
}
