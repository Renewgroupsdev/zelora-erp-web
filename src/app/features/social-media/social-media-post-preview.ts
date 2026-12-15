import { CommonModule } from '@angular/common';
import { Component, computed, input, signal } from '@angular/core';
import { SmPlatform, SmPostType } from './social-media.models';

export interface SmPreviewMedia { url: string | null; thumbnail_url?: string | null; media_type: 'image' | 'video'; alt_text?: string | null }

/**
 * Live preview of how the post will look: Facebook feed, Instagram feed / carousel, Reels and Stories. A close
 * approximation for checking text, crop and order; Meta's apps decide the final rendering.
 */
@Component({
  selector: 'app-social-media-post-preview',
  standalone: true,
  imports: [CommonModule],
  styleUrl: './social-media.scss',
  styles: [`
    .pv { width: 100%; max-width: 360px; margin: 0 auto; border: 1px solid var(--card-border); border-radius: 14px; overflow: hidden; background: #fff; color: #050505; font-size: 13px; }
    .pv-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
    .pv-head img, .pv-head .sm-avatar { width: 32px; height: 32px; }
    .pv-head b { display: block; font-size: 13px; } .pv-head small { color: #65676b; font-size: 11.5px; }
    .pv-text { padding: 0 12px 10px; white-space: pre-wrap; word-break: break-word; }
    .pv-media { position: relative; background: #000; aspect-ratio: 1 / 1; display: grid; place-items: center; overflow: hidden; }
    .pv-media.tall { aspect-ratio: 9 / 16; }
    .pv-media img, .pv-media video { width: 100%; height: 100%; object-fit: cover; }
    .pv-media .none { color: #aaa; font-size: 12px; padding: 20px; text-align: center; }
    .pv-dots { display: flex; gap: 4px; justify-content: center; padding: 6px; }
    .pv-dots span { width: 6px; height: 6px; border-radius: 50%; background: #c4c4c4; } .pv-dots span.on { background: #0095f6; }
    .pv-nav { position: absolute; top: 50%; transform: translateY(-50%); border: 0; border-radius: 50%; width: 28px; height: 28px; background: rgba(255,255,255,.85); cursor: pointer; }
    .pv-nav.l { left: 8px; } .pv-nav.r { right: 8px; }
    .pv-bar { display: flex; gap: 16px; padding: 8px 12px; font-size: 18px; color: #262626; }
    .pv-fb-bar { display: flex; justify-content: space-around; border-top: 1px solid #e4e6eb; padding: 6px; color: #65676b; font-weight: 600; font-size: 12.5px; }
    .pv-overlay { position: absolute; left: 0; right: 0; bottom: 0; padding: 12px; color: #fff; background: linear-gradient(transparent, rgba(0,0,0,.65)); font-size: 12px; white-space: pre-wrap; max-height: 45%; overflow: hidden; }
    .pv-story-top { position: absolute; top: 8px; left: 10px; right: 10px; display: flex; align-items: center; gap: 8px; color: #fff; font-weight: 700; font-size: 12px; }
    .pv-story-top::before { content: ''; position: absolute; top: -4px; left: 0; right: 0; height: 2px; background: rgba(255,255,255,.8); border-radius: 2px; }
    .pv-link { margin: 0 12px 10px; border: 1px solid #e4e6eb; border-radius: 8px; padding: 8px 10px; color: #65676b; font-size: 12px; word-break: break-all; }
  `],
  template: `
    <div class="pv" [attr.aria-label]="label()">
      @if (format() === 'story' || format() === 'reel') {
        <div class="pv-media tall">
          <ng-container *ngTemplateOutlet="mediaTpl; context: { m: current() }" />
          <div class="pv-story-top">
            @if (picture()) { <img class="sm-avatar" [src]="picture()" alt="" style="width: 26px; height: 26px"> }
            {{ name() }} @if (format() === 'reel') { · <i class="bi bi-film"></i> Reels }
          </div>
          @if (format() === 'reel' && caption()) { <div class="pv-overlay">{{ caption() }}</div> }
        </div>
      } @else {
        <div class="pv-head">
          @if (picture()) { <img class="sm-avatar" [src]="picture()" alt=""> } @else { <span class="sm-avatar">{{ name().charAt(0) }}</span> }
          <div><b>{{ name() }}</b><small>{{ platform() === 'facebook' ? 'Just now · 🌐' : 'Sponsored-free · Original' }}</small></div>
        </div>
        @if (platform() === 'facebook' && caption()) { <div class="pv-text">{{ caption() }}</div> }
        @if (media().length) {
          @if (platform() === 'facebook' && media().length > 1) {
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 2px">
              @for (m of media().slice(0, 4); track $index) { <div class="pv-media"><ng-container *ngTemplateOutlet="mediaTpl; context: { m }" /></div> }
            </div>
          } @else {
            <div class="pv-media">
              <ng-container *ngTemplateOutlet="mediaTpl; context: { m: current() }" />
              @if (media().length > 1) {
                <button type="button" class="pv-nav l" aria-label="Previous" (click)="step(-1)"><i class="bi bi-chevron-left"></i></button>
                <button type="button" class="pv-nav r" aria-label="Next" (click)="step(1)"><i class="bi bi-chevron-right"></i></button>
              }
            </div>
            @if (media().length > 1) { <div class="pv-dots">@for (m of media(); track $index) { <span [class.on]="$index === index()"></span> }</div> }
          }
        } @else if (platform() === 'instagram') {
          <div class="pv-media"><span class="none">Instagram needs an image or video.</span></div>
        }
        @if (platform() === 'facebook' && link() && !media().length) { <div class="pv-link"><i class="bi bi-link-45deg"></i> {{ link() }}</div> }
        @if (platform() === 'instagram') {
          <div class="pv-bar"><i class="bi bi-heart"></i><i class="bi bi-chat"></i><i class="bi bi-send"></i></div>
          @if (caption()) { <div class="pv-text"><b>{{ name() }}</b> {{ caption() }}</div> }
        } @else {
          <div class="pv-fb-bar"><span><i class="bi bi-hand-thumbs-up"></i> Like</span><span><i class="bi bi-chat"></i> Comment</span><span><i class="bi bi-share"></i> Share</span></div>
        }
      }
    </div>
    <ng-template #mediaTpl let-m="m">
      @if (!m) { <span class="none">Add an image or video</span> }
      @else if (m.media_type === 'video') { <video [src]="m.url" [poster]="m.thumbnail_url" muted playsinline controls></video> }
      @else { <img [src]="m.url" [alt]="m.alt_text || ''"> }
    </ng-template>
  `,
})
export class SocialMediaPostPreview {
  readonly platform = input<SmPlatform>('facebook');
  readonly format = input<SmPostType>('feed');
  readonly caption = input('');
  readonly link = input<string | null>(null);
  readonly media = input<SmPreviewMedia[]>([]);
  readonly name = input('Your Page');
  readonly picture = input<string | null>(null);
  readonly index = signal(0);
  readonly current = computed(() => this.media()[Math.min(this.index(), Math.max(0, this.media().length - 1))] ?? null);
  readonly label = computed(() => `${this.platform() === 'instagram' ? 'Instagram' : 'Facebook'} ${this.format()} preview`);

  step(d: number): void { const n = this.media().length; this.index.set((this.index() + d + n) % n); }
}
