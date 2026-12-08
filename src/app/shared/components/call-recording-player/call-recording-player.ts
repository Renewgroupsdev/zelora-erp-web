import { DecimalPipe, NgClass } from '@angular/common';
import { ChangeDetectorRef, Component, Input, OnDestroy, inject } from '@angular/core';
import { ApiDataService } from '../../../core/http/api.service';
import { ToastService } from '../../common-services/toast.service';

/**
 * Compact call-recording player used in tables: round play / pause button, seekable progress bar, elapsed / total time
 * and a download link. The audio is only fetched when play is pressed (no request per row), and starting one
 * recording pauses whichever other one is playing.
 */
@Component({
  selector: 'app-call-recording-player',
  standalone: true,
  imports: [DecimalPipe, NgClass],
  templateUrl: './call-recording-player.html',
  styleUrl: './call-recording-player.scss',
})
export class CallRecordingPlayer implements OnDestroy {
  /** The recording that is playing right now; a new one pauses it. */
  private static active: CallRecordingPlayer | null = null;

  @Input({ required: true }) src = '';
  /** API path that returns the file as a download (checked against the user's access). Empty = plain link to `src`. */
  @Input() downloadPath = '';
  /** File name without extension for the saved file. */
  @Input() fileName = '';

  private readonly cdr = inject(ChangeDetectorRef);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private audio: HTMLAudioElement | null = null;

  playing = false;
  waiting = false;
  failed = false;
  downloading = false;
  current = 0;
  duration = 0;

  get percent(): number {
    return this.duration ? Math.min(100, (this.current / this.duration) * 100) : 0;
  }

  /** 83 -> "1:23" */
  format(seconds: number): string {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  }

  toggle(): void {
    if (this.failed) this.reset(); // second try: start over with a fresh request
    if (this.playing) {
      this.audio?.pause();
      return;
    }
    const audio = this.ensureAudio();
    if (CallRecordingPlayer.active && CallRecordingPlayer.active !== this) CallRecordingPlayer.active.audio?.pause();
    CallRecordingPlayer.active = this;
    this.waiting = true;
    audio.play().catch(() => this.fail());
  }

  /** Click / drag position on the bar -> time. */
  seek(event: MouseEvent): void {
    const bar = event.currentTarget as HTMLElement;
    const audio = this.ensureAudio();
    const loaded = this.duration || audio.duration;
    if (!loaded || !isFinite(loaded)) return;
    const rect = bar.getBoundingClientRect();
    audio.currentTime = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) * loaded;
    this.current = audio.currentTime;
  }

  /**
   * Saves the recording. The audio file sits on another origin (the API / uploads server), where a plain
   * `<a download>` is ignored by the browser and just opens the file - so it is fetched through the API as a blob
   * (which also applies the user's access check) and saved from here.
   */
  download(): void {
    if (!this.downloadPath || this.downloading) return;
    this.downloading = true;
    (this.api.GET_BLOB(this.downloadPath) as import('rxjs').Observable<Blob>).subscribe({
      next: blob => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `${this.fileName || 'call-recording'}.${this.extension(blob.type)}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        this.downloading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.downloading = false;
        this.toast.error('This recording could not be downloaded. The file may be missing or no longer available.');
        this.cdr.markForCheck();
      },
    });
  }

  private extension(mime: string): string {
    const type = mime.toLowerCase();
    if (type.includes('wav')) return 'wav';
    if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
    if (type.includes('mp4') || type.includes('m4a') || type.includes('aac')) return 'm4a';
    if (type.includes('ogg')) return 'ogg';
    if (type.includes('webm')) return 'webm';
    return 'mp3';
  }

  nudge(seconds: number, event: Event): void {
    event.preventDefault();
    const audio = this.audio;
    if (!audio || !this.duration) return;
    audio.currentTime = Math.min(this.duration, Math.max(0, audio.currentTime + seconds));
  }

  ngOnDestroy(): void {
    if (CallRecordingPlayer.active === this) CallRecordingPlayer.active = null;
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      this.audio = null;
    }
  }

  private ensureAudio(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const audio = new Audio();
    audio.preload = 'none';
    audio.src = this.src;
    const update = (apply: () => void) => () => { apply(); this.cdr.markForCheck(); };
    audio.addEventListener('play', update(() => (this.playing = true)));
    audio.addEventListener('playing', update(() => (this.waiting = false)));
    audio.addEventListener('pause', update(() => { this.playing = false; this.waiting = false; }));
    audio.addEventListener('ended', update(() => { this.playing = false; this.current = 0; }));
    audio.addEventListener('waiting', update(() => (this.waiting = true)));
    audio.addEventListener('timeupdate', update(() => (this.current = audio.currentTime)));
    audio.addEventListener('loadedmetadata', update(() => (this.duration = isFinite(audio.duration) ? audio.duration : 0)));
    audio.addEventListener('error', () => this.fail());
    this.audio = audio;
    return audio;
  }

  /** Drops the half-loaded audio so a retry makes a new request. */
  private reset(): void {
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      this.audio = null;
    }
    this.failed = false;
    this.current = 0;
    this.duration = 0;
  }

  private fail(): void {
    this.failed = true;
    this.playing = false;
    this.waiting = false;
    this.cdr.markForCheck();
  }
}
