import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

export interface BooksField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'month' | 'select';
  options?: string[];
  value?: string | number;
  optional?: boolean;
}

export interface BooksFormData {
  title: string;
  note?: string;
  saveLabel: string;
  fields: BooksField[];
  /** Resolves to the server's message when refused. */
  submit: (values: Record<string, string>) => Promise<string | null>;
}

/** The small entry forms of the registers (asset, loan, EMI, package, year). The server validates the figures. */
@Component({
  selector: 'app-books-form',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="lead-modal">
      <div class="modal-header-custom">
        <div class="modal-title-wrap">
          <div class="title-icon"><i class="bi bi-journal-bookmark"></i></div>
          <div class="title-content"><h2>{{ data.title }}</h2>@if (data.note) { <p>{{ data.note }}</p> }</div>
        </div>
        <button type="button" class="modal-close-btn" aria-label="Close" (click)="dialogRef.close()"><i class="bi bi-x-lg"></i></button>
      </div>
      <div class="modal-body-custom">
        <div class="form-grid">
          @for (f of data.fields; track f.key) {
            <div class="form-field">
              <label [for]="'bk-' + f.key">{{ f.label }}{{ f.optional ? ' (optional)' : '' }}</label>
              <div class="input-wrap">
                @if (f.type === 'select') {
                  <select [id]="'bk-' + f.key" [(ngModel)]="values[f.key]">@for (o of f.options; track o) { <option [value]="o">{{ o }}</option> }</select>
                  <i class="bi bi-chevron-down select-arrow"></i>
                } @else {
                  <input [id]="'bk-' + f.key" [type]="f.type" [(ngModel)]="values[f.key]" />
                }
              </div>
            </div>
          }
        </div>
        @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
      </div>
      <div class="modal-footer-custom">
        <button type="button" class="cancel-btn" (click)="dialogRef.close()">Cancel</button>
        <button type="button" class="save-btn" [disabled]="saving()" (click)="save()">{{ data.saveLabel }}</button>
      </div>
    </div>
  `,
  styleUrl: '../../../shared/styles/erp-dialog.scss',
})
export class BooksForm {
  protected readonly dialogRef = inject(MatDialogRef<BooksForm>);
  protected readonly data = inject<BooksFormData>(MAT_DIALOG_DATA);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly values: Record<string, string | number | null> = Object.fromEntries(this.data.fields.map(f => [f.key, f.value ?? f.options?.[0] ?? '']));

  async save(): Promise<void> {
    if (this.saving()) return;
    const values = Object.fromEntries(Object.entries(this.values).map(([k, v]) => [k, String(v ?? '').trim()]));
    const missing = this.data.fields.find(f => !f.optional && !values[f.key]);
    this.error.set(missing ? `Enter ${missing.label.toLowerCase()}.` : '');
    if (missing) return;
    this.saving.set(true);
    const refused = await this.data.submit(values);
    this.saving.set(false);
    if (refused) this.error.set(refused);
    else this.dialogRef.close(true);
  }
}
