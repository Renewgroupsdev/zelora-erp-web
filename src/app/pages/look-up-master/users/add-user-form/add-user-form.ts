import { PhoneInput } from '../../../../shared/directives/phone-input.directive';
import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, Inject } from '@angular/core';
import { AbstractControl, FormBuilder, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { ApiDataService } from '../../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../../shared/common-services/api-route-constants';
import { ToastService } from '../../../../shared/common-services/toast.service';

type UnitType = 'branch' | 'franchise';

/** A branch or franchise the user can belong to (GET /scope/options, see BranchOptionsService). */
export interface UserUnitOption {
  id: number;
  name: string;
  /** Name without the "(Franchise)" suffix. */
  shortName?: string;
  type?: UnitType | string;
}

export interface AddUserFormData {
  user: any | null;
  roles: { id: number; name: string; slug: string }[];
  branches: UserUnitOption[];
}

@Component({
  selector: 'app-add-user-form',
  standalone: true,
  imports: [PhoneInput, CommonModule, ReactiveFormsModule, MatDialogModule],
  templateUrl: './add-user-form.html',
  styleUrl: './add-user-form.scss',
})
export class AddUserForm {
  userForm: FormGroup;
  isSaving = false;
  showPassword = false;
  /** Selected (not yet uploaded) avatar file, and the preview shown for it or for the saved photo. */
  photoFile: File | null = null;
  photoPreview: string | null = null;
  photoError = '';
  /** True when the user clicked Remove on a photo that is already saved - tells the API to clear it. */
  private photoRemoved = false;
  readonly roles;
  /** Every branch and franchise on offer (plus the user's current one, even if it is no longer active). */
  readonly units: UserUnitOption[];
  readonly unitTypes: { value: UnitType; label: string; icon: string }[] = [
    { value: 'branch', label: 'Branch', icon: 'bi-diagram-3' },
    { value: 'franchise', label: 'Franchise', icon: 'bi-shop' },
  ];
  /** Branch / franchise multi-select panel. */
  unitPanelOpen = false;
  /** Open the list upward when there is no room below (the dialog body would clip it). */
  unitPanelUp = false;
  unitSearch = '';

  constructor(
    private fb: FormBuilder,
    private host: ElementRef<HTMLElement>,
    private dialogRef: MatDialogRef<AddUserForm>,
    private apiDataService: ApiDataService,
    private toast: ToastService,
    @Inject(MAT_DIALOG_DATA) public data: AddUserFormData
  ) {
    const user = data.user;
    this.roles = data.roles ?? [];
    this.units = AddUserForm.withCurrentUnits(data.branches ?? [], user);
    // A login can work in several branches (or franchises): branch_or_franchise_ids, else just the main one.
    const unitIds: number[] = AddUserForm.savedIds(user);
    // An id alone is ambiguous (branch 7 vs franchise 7): the saved type decides.
    const unitType = AddUserForm.typeOf(user?.branch_or_franchise_type) ?? 'branch';

    // The API always returns a URL (the default avatar when none is set); only preview a real upload.
    this.photoPreview = user?.profile_photo ? user.profile_photo_url : null;

    this.userForm = this.fb.group({
      name: [user?.name ?? '', [Validators.required, Validators.maxLength(150)]],
      email: [user?.email ?? '', [Validators.required, Validators.email, Validators.maxLength(150)]],
      // Required when creating; optional on edit (blank keeps the current password).
      password: ['', user ? [Validators.minLength(6)] : [Validators.required, Validators.minLength(6)]],
      password_confirmation: [''],
      role_id: [user?.role_id ?? '', Validators.required],
      // User Management creates and edits management logins only (staff logins come from HR -> Employees): fixed, not editable.
      user_type: [{ value: 'management', disabled: true }, Validators.required],
      // Branch or franchise first; the multi-select then lists only units of that type.
      branch_or_franchise_type: [unitType, Validators.required],
      // Every branch / franchise (of that type) this login may sign in to and switch between; the first is the main one.
      branch_or_franchise_ids: [unitIds, Validators.required],
      phone_no: [user?.phone_no ?? '', Validators.pattern(/^$|^[0-9]{10}$/)],
      // Telephony extension - only used (and required) for the telecaller role.
      extension: [user?.telephony_extension?.extension ?? '', [Validators.maxLength(30), Validators.pattern(/^[A-Za-z0-9*#_-]+$/)]],
      device_type: [user?.telephony_extension?.device_type ?? 'sip'],
      sip_username: [user?.telephony_extension?.sip_username ?? '', Validators.maxLength(255)],
      sip_domain: [user?.telephony_extension?.sip_domain ?? '', Validators.maxLength(255)],
      status: [this.resolveStatus(user?.status), Validators.required],
    }, { validators: AddUserForm.passwordsMatch });

    this.userForm.get('role_id')?.valueChanges.subscribe(() => {
      this.syncExtensionValidator();
      this.syncUnitValidators();
    });
    this.syncExtensionValidator();
    this.syncUnitValidators();

    // Switching Branch <-> Franchise clears the picked units (ids of the other type mean something else).
    this.userForm.get('branch_or_franchise_type')?.valueChanges.subscribe(() => this.setUnits([]));
  }

  get isEdit(): boolean {
    return !!this.data.user?.id;
  }

  get selectedUnitType(): UnitType {
    return AddUserForm.typeOf(this.userForm.get('branch_or_franchise_type')?.value) ?? 'branch';
  }

  /** Options of the multi-select: units of the chosen type. */
  get typedUnits(): UserUnitOption[] {
    return this.units.filter(u => (AddUserForm.typeOf(u.type) ?? 'branch') === this.selectedUnitType);
  }

  /** Options matching the search box. */
  get filteredUnits(): UserUnitOption[] {
    const term = this.unitSearch.trim().toLowerCase();
    return term ? this.typedUnits.filter(u => this.unitLabel(u).toLowerCase().includes(term)) : this.typedUnits;
  }

  /** True when every listed (filtered) option is ticked. */
  get allFilteredSelected(): boolean {
    return this.filteredUnits.length > 0 && this.filteredUnits.every(u => this.isUnitSelected(u));
  }

  /** Select all / clear all of the listed options (only those matching the search); keeps the picked order. */
  toggleAllUnits(): void {
    const listed = this.filteredUnits.map(u => u.id);
    this.setUnits(
      this.allFilteredSelected
        ? this.selectedIds.filter(id => !listed.includes(id))
        : [...this.selectedIds, ...listed.filter(id => !this.selectedIds.includes(id))],
    );
  }

  onUnitSearch(event: Event): void {
    this.unitSearch = (event.target as HTMLInputElement).value;
  }

  setUnitType(type: UnitType): void {
    const control = this.userForm.get('branch_or_franchise_type');
    control?.setValue(type);
    control?.markAsTouched();
  }

  unitLabel(unit: UserUnitOption): string {
    return unit.shortName || unit.name;
  }

  get selectedIds(): number[] {
    return this.userForm.get('branch_or_franchise_ids')?.value ?? [];
  }

  get selectedUnits(): UserUnitOption[] {
    return this.selectedIds
      .map(id => this.typedUnits.find(u => u.id === id))
      .filter((u): u is UserUnitOption => !!u);
  }

  /** Chips shown in the field; the rest collapse into a "+N" chip so the field keeps its height. */
  readonly maxUnitChips = 2;

  get visibleUnits(): UserUnitOption[] {
    return this.selectedUnits.slice(0, this.maxUnitChips);
  }

  get hiddenUnitCount(): number {
    return Math.max(0, this.selectedUnits.length - this.maxUnitChips);
  }

  get hiddenUnitNames(): string {
    return this.selectedUnits.slice(this.maxUnitChips).map(u => this.unitLabel(u)).join(', ');
  }

  isUnitSelected(unit: UserUnitOption): boolean {
    return this.selectedIds.includes(unit.id);
  }

  toggleUnit(unit: UserUnitOption): void {
    this.setUnits(this.isUnitSelected(unit) ? this.selectedIds.filter(id => id !== unit.id) : [...this.selectedIds, unit.id]);
  }

  removeUnit(unit: UserUnitOption): void {
    this.setUnits(this.selectedIds.filter(id => id !== unit.id));
  }

  private setUnits(ids: number[]): void {
    const control = this.userForm.get('branch_or_franchise_ids');
    control?.setValue(ids);
    control?.markAsDirty();
  }

  toggleUnitPanel(): void {
    this.unitPanelOpen = !this.unitPanelOpen;
    this.unitSearch = '';
    if (this.unitPanelOpen) this.placeUnitPanel();
    if (!this.unitPanelOpen) this.userForm.get('branch_or_franchise_ids')?.markAsTouched();
  }

  private placeUnitPanel(): void {
    const el = this.host.nativeElement;
    const trigger = el.querySelector('.unit-multi-trigger')?.getBoundingClientRect();
    if (!trigger) return;
    const body = el.querySelector('.modal-body-custom')?.getBoundingClientRect();
    const bottomLimit = Math.min(body?.bottom ?? window.innerHeight, window.innerHeight);
    const topLimit = Math.max(body?.top ?? 0, 0);
    const below = bottomLimit - trigger.bottom;
    const above = trigger.top - topLimit;
    this.unitPanelUp = below < 220 && above > below;
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (this.unitPanelOpen && !this.host.nativeElement.querySelector('.unit-multi')?.contains(event.target as Node)) {
      this.unitPanelOpen = false;
      this.userForm.get('branch_or_franchise_ids')?.markAsTouched();
    }
  }

  private static typeOf(value: unknown): UnitType | null {
    return value === 'branch' || value === 'franchise' ? value : null;
  }

  /** Ids saved on the user: branch_or_franchise_ids, else the single main unit of an older row (main one first). */
  private static savedIds(user: any): number[] {
    const ids: number[] = (user?.branch_or_franchise_ids ?? []).map(Number).filter(Boolean);
    const main = Number(user?.branch_or_franchise_id);
    return main ? [main, ...ids.filter(id => id !== main)] : ids;
  }

  /** On edit, keep the user's current units selectable even when they are not in the active list. */
  private static withCurrentUnits(units: UserUnitOption[], user: any): UserUnitOption[] {
    const type = AddUserForm.typeOf(user?.branch_or_franchise_type);
    if (!type) return units;
    const names: string[] = user?.unit_names ?? [];
    const ids = AddUserForm.savedIds(user);
    const extra: UserUnitOption[] = [];
    ids.forEach((id, i) => {
      const name = names[i]?.replace(/ \(Franchise\)$/, '') || user?.branch?.name;
      if (name && !units.some(u => u.id === id && (AddUserForm.typeOf(u.type) ?? 'branch') === type)) {
        extra.push({ id, name, shortName: name, type });
      }
    });
    return [...units, ...extra];
  }

  /** Super Admin and Admin see every branch and franchise, so they are not tied to one. */
  get isAllAccessRole(): boolean {
    const role = this.roles.find(r => r.id === Number(this.userForm?.get('role_id')?.value));
    return role?.slug === 'super_admin' || role?.slug === 'admin';
  }

  /** At least one branch / franchise is mandatory for every role except Super Admin / Admin (who get all of them). */
  private syncUnitValidators(): void {
    const type = this.userForm.get('branch_or_franchise_type');
    const ids = this.userForm.get('branch_or_franchise_ids');
    if (this.isAllAccessRole) {
      type?.clearValidators();
      ids?.clearValidators();
      ids?.setValue([], { emitEvent: false });
    } else {
      type?.setValidators(Validators.required);
      ids?.setValidators(Validators.required);
    }
    type?.updateValueAndValidity({ emitEvent: false });
    ids?.updateValueAndValidity({ emitEvent: false });
  }

  /** Telecaller calls are routed to their extension, so it is mandatory for that role (and unused for others). */
  get isTelecallerRole(): boolean {
    const role = this.roles.find(r => r.id === Number(this.userForm?.get('role_id')?.value));
    return role?.slug === 'telecaller';
  }

  private syncExtensionValidator(): void {
    const extension = this.userForm.get('extension');
    const rules = [Validators.maxLength(30), Validators.pattern(/^[A-Za-z0-9*#_-]+$/)];
    extension?.setValidators(this.isTelecallerRole ? [Validators.required, ...rules] : rules);
    extension?.updateValueAndValidity({ emitEvent: false });
  }

  /** Confirm must equal the password whenever a password is being set (always on create, optional on edit). */
  private static passwordsMatch(group: AbstractControl): ValidationErrors | null {
    const password = group.get('password')?.value;
    const confirm = group.get('password_confirmation')?.value;
    return (password || confirm) && password !== confirm ? { passwordMismatch: true } : null;
  }

  get passwordMismatch(): boolean {
    const confirm = this.userForm.get('password_confirmation');
    return this.userForm.hasError('passwordMismatch') && !!(confirm?.dirty || confirm?.touched);
  }

  onPhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.photoError = 'Choose an image file (JPG, PNG, WebP).';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      this.photoError = 'Image must be 2 MB or smaller.';
      return;
    }

    this.photoError = '';
    this.photoRemoved = false;
    this.photoFile = file;
    const reader = new FileReader();
    reader.onload = () => (this.photoPreview = String(reader.result));
    reader.readAsDataURL(file);
  }

  removePhoto(): void {
    this.photoFile = null;
    this.photoPreview = null;
    this.photoRemoved = !!this.data.user?.profile_photo;
  }

  initials(): string {
    return (this.userForm.get('name')?.value || '?').trim().split(/\s+/).slice(0, 2).map((p: string) => p[0]?.toUpperCase()).join('');
  }

  /** users.status is a 1/0 column. */
  private resolveStatus(status: unknown): number {
    const value = String(status ?? '').trim().toLowerCase();
    return value === 'inactive' || value === '0' ? 0 : 1;
  }

  saveUser(): void {
    if (this.userForm.invalid) {
      this.userForm.markAllAsTouched();
      return;
    }

    const value = this.userForm.getRawValue();
    // Multipart so the avatar file can travel with the fields.
    const payload = new FormData();
    payload.append('name', value.name);
    payload.append('email', value.email);
    payload.append('role_id', String(value.role_id));
    payload.append('user_type', value.user_type);
    // None for Super Admin / Admin: the API stores no unit and the user sees every branch and franchise.
    // Otherwise the type plus every picked id; the first id is the login's main unit.
    if (this.isAllAccessRole) {
      payload.append('branch_or_franchise_type', '');
      payload.append('branch_or_franchise_id', '');
    } else {
      payload.append('branch_or_franchise_type', String(value.branch_or_franchise_type));
      (value.branch_or_franchise_ids as number[]).forEach(id => payload.append('branch_or_franchise_ids[]', String(id)));
    }
    payload.append('phone_no', value.phone_no ?? '');
    payload.append('status', String(value.status));
    if (value.password) {
      payload.append('password', value.password);
      payload.append('password_confirmation', value.password_confirmation);
    }
    if (this.isTelecallerRole) {
      payload.append('extension', value.extension);
      payload.append('device_type', value.device_type || 'sip');
      payload.append('sip_username', value.sip_username || '');
      payload.append('sip_domain', value.sip_domain || '');
    }
    if (this.photoFile) payload.append('profile_photo', this.photoFile);
    else if (this.photoRemoved) payload.append('remove_profile_photo', '1');

    this.isSaving = true;

    const request = this.isEdit
      ? this.apiDataService.POST(`${ApiRoutesConstants.USER_ADD}/${this.data.user.id}`, this.withMethodPut(payload))
      : this.apiDataService.POST(ApiRoutesConstants.USER_ADD, payload);

    request.subscribe({
      next: (response: any) => {
        this.isSaving = false;

        if (response && response.success !== false) {
          this.toast.success(this.isEdit ? 'User updated successfully' : 'User created successfully');
          this.dialogRef.close(response.data ?? true);
        } else {
          this.toast.error(response?.message || 'Failed to save user. Please try again.');
        }
      },
      error: (err: any) => {
        this.isSaving = false;
        const firstError = err?.error?.errors ? (Object.values(err.error.errors)[0] as string[])?.[0] : null;
        this.toast.error(firstError || err?.error?.message || 'Failed to save user. Please try again.');
        console.error('Failed to save user:', err);
      },
    });
  }

  /** PHP only parses multipart bodies on POST, so an update is a POST with Laravel's `_method` override. */
  private withMethodPut(payload: FormData): FormData {
    payload.append('_method', 'PUT');
    return payload;
  }

  close(): void {
    this.dialogRef.close();
  }

  isInvalid(controlName: string): boolean {
    const control = this.userForm.get(controlName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }
}
