import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { finalize } from 'rxjs';
import { ApiDataService } from '../../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../../shared/common-services/api-route-constants';

export interface NewDesignation {
  name: string;
  slug?: string;
}

/** Popup of the employee form's "Add designation": saves a new Staff-type role and closes with it. */
@Component({
  selector: 'app-designation-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule],
  styleUrl: '../../../../shared/styles/erp-dialog.scss',
  template: `
    <div class="lead-modal">
      <div class="modal-header-custom">
        <div class="modal-title-wrap">
          <div class="title-icon"><i class="bi bi-person-workspace"></i></div>
          <div class="title-content">
            <h2>Add Designation</h2>
            <p>Tick its permissions later in Roles &amp; Permissions.</p>
          </div>
        </div>
        <button type="button" class="modal-close-btn" aria-label="Close" (click)="ref.close()"><i class="bi bi-x-lg"></i></button>
      </div>

      <form (ngSubmit)="save()" novalidate>
        <div class="modal-body-custom">
          <div class="form-field">
            <label for="ds-name">Designation name <span>*</span></label>
            <div class="input-wrap"><i class="bi bi-person-badge"></i>
              <input id="ds-name" name="name" type="text" maxlength="100" autocomplete="off" placeholder="e.g. Receptionist" cdkFocusInitial [(ngModel)]="name" (ngModelChange)="error.set('')" />
            </div>
            @if (error()) { <small class="error-text">{{ error() }}</small> }
          </div>
        </div>
        <div class="modal-footer-custom">
          <button type="button" class="cancel-btn" (click)="ref.close()">Cancel</button>
          <button type="submit" class="save-btn" [disabled]="saving()"><i class="bi bi-floppy"></i> {{ saving() ? 'Saving...' : 'Save' }}</button>
        </div>
      </form>
    </div>
  `,
})
export class DesignationDialog {
  private readonly api = inject(ApiDataService);
  readonly ref = inject(MatDialogRef<DesignationDialog, NewDesignation>);
  name = inject<{ name: string }>(MAT_DIALOG_DATA).name;
  readonly saving = signal(false);
  readonly error = signal('');

  save(): void {
    const name = this.name.trim();
    if (!name) return void this.error.set('Designation name is required.');
    if (this.saving()) return;
    this.saving.set(true);
    this.api.POST(ApiRoutesConstants.HR_DESIGNATIONS, { name }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (res: any) => this.ref.close(res.data),
      error: (err: any) => this.error.set(err?.error?.errors?.name?.[0] ?? err?.error?.message ?? 'Designation was not added.'),
    });
  }
}
