import { Component, input, output, signal } from '@angular/core';

/**
 * The project's one file-upload box: dashed drop zone, "Drag & drop ... or browse from your computer".
 * It only collects files - the parent validates type / size and does the upload.
 *
 *   <app-file-drop title="Drag & drop the proforma" accept=".pdf,.jpg,.jpeg,.png,.webp"
 *                  hint="PDF, JPG, PNG or WEBP · up to 4 MB" (picked)="onFiles($event)" />
 *
 * `picked` always emits an array (one item unless `multiple`). Use `compact` for tight spots (small dialogs, table rows).
 */
@Component({
  selector: 'app-file-drop',
  standalone: true,
  template: `
    <label class="fd" [class.dragging]="dragging()" [class.compact]="compact()" [class.disabled]="disabled()"
           (dragover)="onDragOver($event)" (dragleave)="onDragLeave($event)" (drop)="onDrop($event)">
      <span class="fd-icon"><i class="bi bi-cloud-arrow-up-fill"></i></span>
      <strong>{{ dragging() ? 'Drop the ' + (multiple() ? 'files' : 'file') + ' here' : title() }}</strong>
      <span class="fd-sub">or <b>browse</b> from your computer</span>
      @if (hint()) { <small>{{ hint() }}</small> }
      <input type="file" hidden [accept]="accept()" [multiple]="multiple()" [disabled]="disabled()" (change)="onInput($event)" />
    </label>
  `,
  styles: [`
    :host { display: block; }
    .fd {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; margin: 0;
      min-height: 150px; padding: 18px 14px; text-align: center; cursor: pointer;
      border: 2px dashed #b9d3cb; border-radius: 16px; background: #f4faf8; transition: border-color .18s ease, background .18s ease;
    }
    .fd:hover { border-color: #1565c0; background: #eef6fb; }
    .fd.dragging { border-color: #1565c0; border-style: solid; background: #e3f0fa; }
    .fd.disabled { opacity: .55; cursor: not-allowed; pointer-events: none; }
    .fd-icon {
      width: 44px; height: 44px; margin-bottom: 6px; border-radius: 50%; display: grid; place-items: center;
      background: #fff; color: #1565c0; font-size: 20px; box-shadow: 0 2px 8px rgba(15, 60, 90, .12);
    }
    strong { font-size: 13px; font-weight: 700; color: #123a2f; }
    .fd-sub { font-size: 12px; color: #4b5563; }
    .fd-sub b { color: #1565c0; font-weight: 700; text-decoration: underline; text-underline-offset: 2px; }
    small { margin-top: 6px; font-size: 11px; color: #8a949e; }
    .fd.compact { min-height: 96px; padding: 10px; border-radius: 12px; }
    .fd.compact .fd-icon { width: 34px; height: 34px; font-size: 16px; margin-bottom: 2px; }
  `],
})
export class FileDrop {
  readonly title = input('Drag & drop the file');
  readonly accept = input('');
  readonly hint = input('');
  readonly multiple = input(false);
  readonly disabled = input(false);
  readonly compact = input(false);
  readonly picked = output<File[]>();

  readonly dragging = signal(false);

  onInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = ''; // so picking the same file again still fires
    if (files.length) this.picked.emit(files);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (this.disabled()) return;
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    const to = event.relatedTarget as Node | null;
    if (!to || !(event.currentTarget as HTMLElement).contains(to)) this.dragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    if (this.disabled()) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) this.picked.emit(this.multiple() ? files : files.slice(0, 1));
  }
}
