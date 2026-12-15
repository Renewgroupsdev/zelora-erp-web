import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../shared/common-services/toast.service';
import { SocialMediaContextService } from './social-media-context.service';
import { SocialMediaPostPreview } from './social-media-post-preview';
import { SocialMediaScheduleDialog, SmScheduleValue } from './social-media-schedule-dialog';
import { SM_TYPE_LABEL, SmMedia, SmPlatform, SmPost, SmPostType, SmSaveBody, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';
import { smBytes } from './sm-format';

interface Upload { key: string; name: string; progress: 'uploading' | 'done' | 'failed'; error?: string; media?: SmMedia; preview?: string; platform: SmPlatform | null; alt: string }
interface Measured { width?: number; height?: number; duration?: number; thumbnail?: Blob | null }

const IMAGE_TYPES = ['image/jpeg', 'image/png'];
const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

/**
 * Post composer: account + platforms, format, caption (optionally per platform), hashtags, link, first comment, media
 * (upload, order, alt text, per-platform choice) and a live preview per platform. Save as draft, publish now or schedule.
 * The server checks everything again per platform; the hints here only save a round trip.
 */
@Component({
  selector: 'app-social-media-create-post',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, SocialMediaPostPreview, SocialMediaScheduleDialog],
  templateUrl: './social-media-create-post.html',
  styleUrls: ['./social-media.scss', './social-media-create-post.scss'],
})
export class SocialMediaCreatePost implements OnInit {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly canPublish = inject(AuthService).hasActionAccess('publish-social-media-posts');
  readonly dlg = viewChild.required<SocialMediaScheduleDialog>('dlg');
  readonly ctas = ['LEARN_MORE', 'BOOK_NOW', 'SHOP_NOW', 'CONTACT_US', 'SIGN_UP', 'CALL_NOW'];
  readonly types: { key: SmPostType; label: string; icon: string }[] = [
    { key: 'feed', label: SM_TYPE_LABEL.feed, icon: 'bi-image' }, { key: 'carousel', label: SM_TYPE_LABEL.carousel, icon: 'bi-images' },
    { key: 'video', label: SM_TYPE_LABEL.video, icon: 'bi-camera-video' }, { key: 'reel', label: SM_TYPE_LABEL.reel, icon: 'bi-film' },
    { key: 'story', label: SM_TYPE_LABEL.story, icon: 'bi-phone' },
  ];

  readonly postId = signal<number | null>(null);
  readonly editable = signal(true);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly connectionId = signal(0);
  readonly platforms = signal<SmPlatform[]>(['facebook']);
  readonly postType = signal<SmPostType>('feed');
  readonly caption = signal('');
  readonly fbCaption = signal('');
  readonly igCaption = signal('');
  readonly separate = signal(false);
  readonly hashtags = signal<string[]>([]);
  readonly link = signal('');
  readonly uploads = signal<Upload[]>([]);
  readonly dragOver = signal(false);
  readonly previewOf = signal<SmPlatform>('facebook');
  readonly serverErrors = signal<string[]>([]);
  title = '';
  firstComment = '';
  ctaType = '';
  ctaLink = '';
  tagInput = '';
  scheduledAt: string | null = null;
  private readonly idempotencyKey = crypto.randomUUID();

  readonly account = computed(() => this.ctx.accounts().find(a => a.id === this.connectionId()) ?? null);
  readonly missingPermissions = computed(() => { const a = this.account(); return a ? [...new Set(this.platforms().flatMap(p => a.missing_permissions[p]))] : []; });
  readonly splitCaptions = computed(() => this.separate() && this.platforms().length > 1);
  readonly previewPlatform = computed<SmPlatform>(() => this.platforms().includes(this.previewOf()) ? this.previewOf() : this.platforms()[0]);
  readonly previewCaption = computed(() => {
    const text = this.splitCaptions() ? (this.previewPlatform() === 'instagram' ? this.igCaption() : this.fbCaption()) : this.caption();
    return this.postType() === 'story' ? '' : this.withTags(text);
  });
  readonly previewMedia = computed(() => this.uploads().filter(u => u.media && (!u.platform || u.platform === this.previewPlatform()))
    .map(u => ({ url: u.preview ?? u.media!.url, thumbnail_url: u.media!.thumbnail_url, media_type: u.media!.media_type, alt_text: u.alt })));
  readonly typeHint = computed(() => ({
    feed: 'One image (or only text / a link on Facebook).',
    carousel: '2 to 10 images (Instagram also takes videos).',
    video: 'One video. On Instagram videos are published as Reels that also show in the feed.',
    reel: 'One vertical video (9:16), 3 seconds to 15 minutes. Instagram only.',
    story: 'One image or video (up to 60 seconds). Stories disappear after 24 hours.',
  })[this.postType()]);

  /** Quick checks against the limits the API also enforces (the API's answer is final). */
  readonly problems = computed(() => {
    const out: string[] = [];
    const media = this.uploads().filter(u => u.media).map(u => u.media!);
    const images = media.filter(m => m.media_type === 'image').length;
    const videos = media.length - images;
    const ig = this.platforms().includes('instagram');
    const type = this.postType();
    if (this.uploads().some(u => u.progress === 'uploading')) out.push('Wait for the uploads to finish.');
    if (type === 'feed' && ig && images !== 1) out.push('An Instagram post needs exactly one image.');
    if (type === 'feed' && videos) out.push('Choose Video or Reel for a video.');
    if (type === 'carousel' && (media.length < 2 || media.length > 10)) out.push('A carousel needs 2 to 10 items.');
    if ((type === 'video' || type === 'reel') && (videos !== 1 || images)) out.push('Add exactly one video.');
    if (type === 'reel' && this.platforms().includes('facebook')) out.push('Facebook Reels are not published from here: untick Facebook or choose Video.');
    if (type === 'story' && media.length !== 1) out.push('A story needs exactly one image or video.');
    if (ig && type !== 'story' && media.some(m => m.media_type === 'image' && m.width && m.height && (m.width / m.height < 0.79 || m.width / m.height > 1.92))) {
      out.push('Instagram images need an aspect ratio between 4:5 and 1.91:1.');
    }
    if (ig && this.hashtags().length > 30) out.push('Instagram allows at most 30 hashtags.');
    return out;
  });

  readonly canSave = computed(() => this.editable() && !!this.connectionId() && this.platforms().length > 0 && !this.uploads().some(u => u.progress === 'uploading'));

  constructor() {
    effect(() => {
      if (!this.connectionId() && this.ctx.accounts().length) {
        this.connectionId.set(this.ctx.connectionId() ?? this.ctx.accounts().find(a => a.status === 'connected')?.id ?? 0);
      }
    });
  }

  ngOnInit(): void {
    this.ctx.load();
    const q = this.route.snapshot.queryParamMap;
    const type = q.get('type') as SmPostType | null;
    if (type && this.types.some(t => t.key === type)) this.postType.set(type);
    const platform = q.get('platform');
    if (platform === 'instagram' || platform === 'facebook') this.platforms.set([platform]);
    const id = Number(this.route.snapshot.paramMap.get('id'));
    if (id) { this.postId.set(id); this.loadPost(id); }
  }

  private loadPost(id: number): void {
    this.loading.set(true);
    this.api.get(id).subscribe({
      next: p => { this.fill(p); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error('Could not open the post', smError(err)); this.router.navigate(['../../scheduled'], { relativeTo: this.route }); },
    });
  }

  private fill(p: SmPost): void {
    this.editable.set(p.editable);
    if (!p.editable) this.toast.warning('This post can no longer be edited', 'It is being published or is already published.');
    this.connectionId.set(p.meta_connection_id);
    this.platforms.set(p.platforms.map(r => r.platform));
    this.postType.set(p.post_type);
    this.caption.set(p.caption ?? '');
    const fb = p.platforms.find(r => r.platform === 'facebook')?.platform_caption;
    const ig = p.platforms.find(r => r.platform === 'instagram')?.platform_caption;
    this.separate.set(!!(fb || ig));
    this.fbCaption.set(fb || p.caption || '');
    this.igCaption.set(ig || p.caption || '');
    this.hashtags.set(p.hashtags.map(t => t.replace(/^#/, '')));
    this.link.set(p.link_url ?? '');
    this.title = p.post_title ?? '';
    this.firstComment = p.first_comment ?? '';
    this.ctaType = p.call_to_action?.type ?? '';
    this.ctaLink = p.call_to_action?.link ?? '';
    this.scheduledAt = p.scheduled_at;
    this.uploads.set(p.media.map(m => ({ key: 'm' + m.id, name: m.original_name || m.media_type, progress: 'done', media: m, platform: m.platform, alt: m.alt_text ?? '' })));
  }

  pickAccount(id: number): void {
    this.connectionId.set(id);
    if (!this.account()?.instagram) this.platforms.set(this.platforms().filter(p => p !== 'instagram'));
  }

  has(p: SmPlatform): boolean { return this.platforms().includes(p); }
  toggle(p: SmPlatform): void { this.platforms.set(this.has(p) ? this.platforms().filter(x => x !== p) : [...this.platforms(), p]); }

  addTag(): void {
    const tags = this.tagInput.split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(t => /^[\p{L}\p{N}_]+$/u.test(t));
    if (tags.length) this.hashtags.set([...new Set([...this.hashtags(), ...tags])]);
    this.tagInput = '';
  }

  removeTag(t: string): void { this.hashtags.set(this.hashtags().filter(x => x !== t)); }
  withTags(text: string): string { return [text, this.hashtags().map(t => '#' + t).join(' ')].filter(Boolean).join('\n\n'); }
  bytes(n: number): string { return smBytes(n); }

  // ---- media

  onDrop(e: DragEvent): void { e.preventDefault(); this.dragOver.set(false); this.onFiles(e.dataTransfer?.files ?? null); }

  onFiles(list: FileList | null): void {
    for (const file of Array.from(list ?? [])) {
      const key = crypto.randomUUID();
      if (![...IMAGE_TYPES, ...VIDEO_TYPES].includes(file.type)) {
        this.uploads.update(u => [...u, { key, name: file.name, progress: 'failed', error: 'Only JPEG / PNG images and MP4 / MOV videos.', platform: null, alt: '' }]);
        continue;
      }
      const preview = URL.createObjectURL(file);
      this.uploads.update(u => [...u, { key, name: file.name, progress: 'uploading', preview, platform: null, alt: '' }]);
      this.measure(file).then(info => this.api.upload(file, info).subscribe({
        next: r => this.patch(key, { progress: 'done', media: r.data }),
        error: err => this.patch(key, { progress: 'failed', error: smError(err) }),
      }));
    }
  }

  /** Size / duration and a poster frame of a video, read in the browser (the server reads image sizes itself). */
  private measure(file: File): Promise<Measured> {
    if (!VIDEO_TYPES.includes(file.type)) return Promise.resolve({});
    return new Promise(resolve => {
      let finished = false;
      const video = document.createElement('video');
      const url = URL.createObjectURL(file);
      const done = (v: Measured) => { if (finished) return; finished = true; URL.revokeObjectURL(url); resolve(v); };
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      video.src = url;
      video.onloadedmetadata = () => { video.currentTime = Math.min(1, (video.duration || 1) / 2); };
      video.onseeked = () => {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')?.drawImage(video, 0, 0);
        canvas.toBlob(b => done({ width: video.videoWidth, height: video.videoHeight, duration: video.duration, thumbnail: b }), 'image/jpeg', 0.8);
      };
      video.onerror = () => done({});
      setTimeout(() => done({ width: video.videoWidth || undefined, height: video.videoHeight || undefined, duration: video.duration || undefined }), 8000);
    });
  }

  private patch(key: string, change: Partial<Upload>): void { this.uploads.update(list => list.map(u => u.key === key ? { ...u, ...change } : u)); }

  setUpload(u: Upload, change: Partial<Upload>): void { this.patch(u.key, change); }

  move(i: number, d: number): void {
    const list = [...this.uploads()];
    [list[i], list[i + d]] = [list[i + d], list[i]];
    this.uploads.set(list);
  }

  removeUpload(u: Upload): void {
    this.uploads.update(list => list.filter(x => x.key !== u.key));
    if (u.preview) URL.revokeObjectURL(u.preview);
    // a fresh upload is deleted right away; files of a saved post are detached when it is saved
    if (u.media && !u.key.startsWith('m')) this.api.removeMedia(u.media.id).subscribe({ error: () => undefined });
  }

  // ---- save

  publishNow(): void {
    const where = this.platforms().map(p => p === 'instagram' ? 'Instagram' : 'Facebook').join(' and ');
    this.toast.confirm('Publish now?', `The post goes live on ${where} right away.`, 'Publish now').then(ok => { if (ok) this.save('publish'); });
  }

  save(action: 'draft' | 'schedule' | 'publish', when?: SmScheduleValue): void {
    this.addTag();
    const split = this.splitCaptions();
    const body: SmSaveBody = {
      meta_connection_id: this.connectionId(),
      post_type: this.postType(),
      platforms: this.platforms(),
      post_title: this.title || null,
      caption: split ? (this.fbCaption() || this.igCaption()) : this.caption(),
      platform_captions: split ? { facebook: this.fbCaption() || null, instagram: this.igCaption() || null } : { facebook: null, instagram: null },
      hashtags: this.hashtags(),
      link_url: this.link() || null,
      first_comment: this.firstComment || null,
      call_to_action: this.ctaType ? { type: this.ctaType, link: this.ctaLink || null } : null,
      media: this.uploads().filter(u => u.media).map(u => ({ id: u.media!.id, platform: this.platforms().length > 1 ? u.platform : null, alt_text: u.alt || null })),
      action,
      ...(when ? { scheduled_date: when.date, scheduled_time: when.time, timezone: when.timezone } : {}),
    };
    if (!this.postId()) body.idempotency_key = this.idempotencyKey;

    this.busy.set(true);
    this.serverErrors.set([]);
    const editing = this.postId();
    const call = editing ? this.api.update(editing, body) : this.api.create(body);
    call.subscribe({
      next: r => {
        this.busy.set(false);
        this.dlg().close();
        this.toast.success(r.message ?? 'Saved');
        this.router.navigate([editing ? '../../post' : '../post', r.data.id], { relativeTo: this.route });
      },
      error: err => {
        this.busy.set(false);
        const errors = err?.error?.errors ? Object.values(err.error.errors).flat() as string[] : [];
        this.serverErrors.set(errors.length ? errors : [smError(err)]);
        // A refused schedule / publish of a new post still saved it as a draft: keep editing that draft.
        const savedId = err?.error?.data?.id;
        if (!editing && savedId) {
          this.postId.set(savedId);
          this.router.navigate(['../edit', savedId], { relativeTo: this.route, replaceUrl: true });
        }
        this.toast.error(`The post was not ${action === 'draft' ? 'saved' : action === 'publish' ? 'published' : 'scheduled'}`, errors[0] ?? smError(err));
      },
    });
  }
}
