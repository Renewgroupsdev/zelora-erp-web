import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription, debounceTime } from 'rxjs';
import { Pagination } from '../banners/banner.model';
import { ToastService } from '../../shared/common-services/toast.service';
import { CanActionDirective } from '../../shared/directives/can-action.directive';
import { ImageUrl, ImageUrlService } from './image-url.service';

const MAX_KB = 5120;
const ALLOWED = ['image/jpeg', 'image/png'];

/**
 * Image to URL (Settings): upload a picture once, copy its public link (the header image of a WhatsApp template message).
 * Where the file lives (this server, Amazon S3, Hostinger) is the server's IMAGE_SWITCH; the page only shows the link it returns.
 */
@Component({
  selector: 'app-image-url-list',
  standalone: true,
  imports: [CommonModule, FormsModule, CanActionDirective],
  templateUrl: './image-url-list.html',
  styleUrls: ['../banners/banners.scss', './image-url.scss'],
})
export class ImageUrlList implements OnInit, OnDestroy {
  private readonly api = inject(ImageUrlService);
  private readonly toast = inject(ToastService);

  readonly sizes = [12, 24, 48];
  readonly sorts = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'title', label: 'Title A-Z' }];

  search = '';
  dateFrom = '';
  dateTo = '';
  sort = 'newest';
  perPage = 12;
  page = 1;

  items: ImageUrl[] = [];
  pagination: Pagination | null = null;
  total = 0;
  loading = true;
  error = '';
  copiedId: number | null = null;

  // add / edit dialog
  formOpen = false;
  editing: ImageUrl | null = null;
  title = '';
  description = '';
  file: File | null = null;
  preview = '';
  fileError = '';
  saving = false;
  formError = '';
  dragging = false;
  /** Set after a successful upload so the link is the first thing the user sees. */
  justSaved: ImageUrl | null = null;

  viewing: ImageUrl | null = null;

  private readonly typed = new Subject<void>();
  private sub = new Subscription();
  private seq = 0;

  ngOnInit(): void {
    this.sub.add(this.typed.pipe(debounceTime(350)).subscribe(() => { this.page = 1; this.load(); }));
    this.load();
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
    this.revoke();
  }

  onSearch(): void { this.typed.next(); }
  changed(): void { this.page = 1; this.load(); }
  clear(): void { this.search = this.dateFrom = this.dateTo = ''; this.changed(); }
  get filtered(): boolean { return !!(this.search || this.dateFrom || this.dateTo); }

  goTo(p: number): void {
    if (p < 1 || (this.pagination && p > this.pagination.last_page)) return;
    this.page = p;
    this.load();
  }

  load(): void {
    const id = ++this.seq;
    this.loading = true;
    this.error = '';
    this.api.list({ search: this.search.trim(), date_from: this.dateFrom, date_to: this.dateTo, sort: this.sort, page: this.page, per_page: Number(this.perPage) }).subscribe({
      next: (r) => { if (id !== this.seq) return; this.items = r.items; this.pagination = r.pagination; this.total = r.total; this.loading = false; },
      error: (e) => { if (id !== this.seq) return; this.loading = false; this.error = this.api.errorMessage(e, 'The images could not be loaded.'); },
    });
  }

  // ---- copy ----

  async copy(i: ImageUrl): Promise<void> {
    if (!i.image_url) return;
    try {
      await navigator.clipboard.writeText(i.image_url);
    } catch {
      // clipboard blocked (plain http, old browser): select-and-copy fallback
      const t = document.createElement('textarea');
      t.value = i.image_url;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    this.copiedId = i.id;
    this.toast.success('Link copied', 'Paste it as the image link of your WhatsApp template.');
    setTimeout(() => { if (this.copiedId === i.id) this.copiedId = null; }, 2000);
  }

  selectAll(ev: Event): void {
    (ev.target as HTMLInputElement).select();
  }

  // ---- add / edit ----

  openAdd(): void {
    this.editing = null;
    this.resetForm();
    this.formOpen = true;
  }

  openEdit(i: ImageUrl): void {
    this.viewing = null;
    this.editing = i;
    this.resetForm();
    this.title = i.title;
    this.description = i.description ?? '';
    this.formOpen = true;
  }

  closeForm(): void {
    if (this.saving) return;
    this.formOpen = false;
    this.justSaved = null;
    this.revoke();
  }

  private resetForm(): void {
    this.title = this.description = this.fileError = this.formError = '';
    this.file = null;
    this.justSaved = null;
    this.revoke();
  }

  private revoke(): void {
    if (this.preview) URL.revokeObjectURL(this.preview);
    this.preview = '';
  }

  onFile(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    this.setFile(input.files?.[0] ?? null);
    input.value = '';
  }

  onDrop(ev: DragEvent): void {
    ev.preventDefault();
    this.dragging = false;
    this.setFile(ev.dataTransfer?.files?.[0] ?? null);
  }

  private setFile(f: File | null): void {
    if (!f) return;
    this.fileError = '';
    if (!ALLOWED.includes(f.type)) { this.fileError = 'Choose a JPG or PNG picture (WhatsApp does not accept other types).'; return; }
    if (f.size > MAX_KB * 1024) { this.fileError = 'The picture must be 5 MB or smaller.'; return; }
    this.revoke();
    this.file = f;
    this.preview = URL.createObjectURL(f);
    if (!this.title.trim()) this.title = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 150);
  }

  get canSave(): boolean {
    return !!this.title.trim() && (!!this.file || !!this.editing) && !this.saving;
  }

  save(): void {
    if (!this.canSave) return;
    const form = new FormData();
    form.set('title', this.title.trim());
    if (this.description.trim()) form.set('description', this.description.trim());
    if (this.file) form.set('image', this.file);
    this.saving = true;
    this.formError = '';
    this.api.save(form, this.editing?.id).subscribe({
      next: (row) => {
        this.saving = false;
        if (this.editing) {
          this.toast.success('Image updated');
          this.formOpen = false;
          this.revoke();
        } else {
          this.justSaved = row; // dialog switches to "your link"
          this.toast.success('Image uploaded');
        }
        this.page = 1;
        this.load();
      },
      error: (e) => { this.saving = false; this.formError = this.api.errorMessage(e, 'The image could not be saved.'); },
    });
  }

  // ---- delete / view ----

  async remove(i: ImageUrl): Promise<void> {
    if (!(await this.toast.confirm('Delete this image?', `"${i.title}" and its link will stop working. A WhatsApp template that still uses this link will no longer show the picture.`))) return;
    this.api.remove(i.id).subscribe({
      next: () => {
        this.toast.success('Image deleted');
        if (this.viewing?.id === i.id) this.viewing = null;
        if (this.items.length === 1 && this.page > 1) this.page--;
        this.load();
      },
      error: (e) => this.toast.error('Could not delete the image', this.api.errorMessage(e, 'Please try again.')),
    });
  }

  imgError(ev: Event): void {
    (ev.target as HTMLImageElement).style.visibility = 'hidden';
  }

  fileSize(kb: number): string {
    return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
  }
}
