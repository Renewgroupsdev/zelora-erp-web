import { CommonModule } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AbstractControl, FormArray, FormBuilder, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { ComboTreatmentOption, DiscountType, LookupOption, TreatmentManagementService, TreatmentPayload, TreatmentRecord } from '../../shared/common-services/treatment-management.service';
import { Breadcrumb } from '../../shared/components/breadcrumb/breadcrumb';
import { PageLoader } from '../../shared/components/page-loader/page-loader';
import { BreadcrumbItem } from '../../shared/models/common-components.model';
import { ToastService } from '../../shared/common-services/toast.service';
import { SearchSelect, SelectOption } from '../../shared/components/search-select/search-select';
import { CanActionDirective } from '../../shared/directives/can-action.directive';
import { AutoModuleTabs } from '../../shared/components/module-tabs/auto-module-tabs';

/** A product may be listed once per treatment: flags the FormArray (and marks each repeated row) when it is picked twice. */
function uniqueProducts(array: AbstractControl): ValidationErrors | null {
  const rows = (array as FormArray).controls;
  const seen = new Set<number>();
  let duplicate = false;
  for (const row of rows) {
    const control = row.get('product_id');
    const id = control?.value;
    const repeated = id != null && seen.has(Number(id));
    if (id != null) seen.add(Number(id));
    if (repeated) duplicate = true;
    const errors = { ...(control?.errors ?? {}) };
    if (repeated) errors['duplicate'] = true; else delete errors['duplicate'];
    control?.setErrors(Object.keys(errors).length ? errors : null, { emitEvent: false });
  }
  return duplicate ? { duplicateProduct: true } : null;
}

@Component({
  selector: 'app-treatment-create',
  standalone: true,
  imports: [AutoModuleTabs, CommonModule, ReactiveFormsModule, Breadcrumb, PageLoader, CanActionDirective, SearchSelect],
  templateUrl: './treatment-create.html',
  styleUrl: './treatment-create.scss',
})
export class TreatmentCreate implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly service = inject(TreatmentManagementService);

  /** Encrypted treatment id when editing / viewing. */
  editingId: string | null = null;
  readonly readOnly = this.route.snapshot.queryParamMap.get('mode') === 'view';

  readonly categories = signal<LookupOption[]>([]);
  readonly products = signal<LookupOption[]>([]);
  /** Saved non-combo treatments a combo can be made of. */
  readonly comboOptions = signal<ComboTreatmentOption[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);

  readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(255)]],
    treatment_category_id: [null as number | null, Validators.required],
    description: ['', Validators.maxLength(255)],
    price: [0, [Validators.required, Validators.min(0)]],
    discount: [0, [Validators.min(0)]],
    discountType: ['percentage' as DiscountType, Validators.required],
    gstRate: [18, [Validators.required, Validators.min(0), Validators.max(100)]],
    maxSessions: [1, [Validators.required, Validators.min(1)]],
    is_active: [true],
    comboTreatments: this.fb.array([]),
    // View / Edit start with no rows - the saved rows are added when the treatment arrives, so a
    // blank default row never flashes (or stays) while it loads. Create starts with one empty row.
    materials: this.fb.array(
      (this.route.snapshot.queryParamMap.get('id') ? [] : [this.createMaterial()]) as any[],
      uniqueProducts,
    ),
  });

  private readonly categoryId = toSignal(this.form.controls.treatment_category_id.valueChanges, {
    initialValue: this.form.controls.treatment_category_id.value,
  });

  /** The API has a category named "Combo" - picking it switches the form to a bundle of treatments. */
  readonly isCombo = computed(() => this.isComboCategory(this.categoryId()));
  readonly categoryName = computed(() => this.categories().find(c => c.id === this.categoryId())?.name ?? 'Category');

  private readonly nameValue = toSignal(this.form.controls.name.valueChanges, { initialValue: this.form.controls.name.value });
  private readonly descriptionValue = toSignal(this.form.controls.description.valueChanges, { initialValue: this.form.controls.description.value });
  private readonly sessionsValue = toSignal(this.form.controls.maxSessions.valueChanges, { initialValue: this.form.controls.maxSessions.value });
  private readonly priceValue = toSignal(this.form.controls.price.valueChanges, { initialValue: this.form.controls.price.value });
  private readonly discountValue = toSignal(this.form.controls.discount.valueChanges, { initialValue: this.form.controls.discount.value });
  private readonly discountTypeValue = toSignal(this.form.controls.discountType.valueChanges, { initialValue: this.form.controls.discountType.value });
  private readonly gstRateValue = toSignal(this.form.controls.gstRate.valueChanges, { initialValue: this.form.controls.gstRate.value });
  private readonly materialCount = signal(1);

  readonly previewName = computed(() => this.nameValue() || 'Your treatment name');
  readonly previewDescription = computed(() => this.descriptionValue() || 'Treatment description will appear here.');
  readonly previewSessions = computed(() => Number(this.sessionsValue()) || 1);
  readonly previewGstRate = computed(() => Number(this.gstRateValue()) || 0);
  readonly previewMaterials = computed(() => this.materialCount());

  readonly subtotal = computed(() => {
    const price = Number(this.priceValue()) || 0;
    const discount = Number(this.discountValue()) || 0;
    return Math.max(0, price - (this.discountTypeValue() === 'percentage'
      ? price * Math.min(discount, 100) / 100
      : discount));
  });

  readonly gstAmount = computed(() => this.subtotal() * (Number(this.gstRateValue()) || 0) / 100);
  readonly total = computed(() => this.subtotal() + this.gstAmount());

  readonly originalTotal = computed(() => {
    const price = Number(this.priceValue()) || 0;
    const gstRate = Number(this.gstRateValue()) || 0;
    return price + (price * gstRate / 100);
  });

  readonly hasDiscount = computed(() => this.originalTotal() > this.total());

  readonly discountPercent = computed(() => {
    const original = this.originalTotal();
    return original > 0 ? Math.round((1 - this.total() / original) * 100) : 0;
  });

  /** Combo: the selling (offer) price before GST = total value - discount. Typing it sets a fixed discount. */
  readonly offerPrice = computed(() => Math.round(this.subtotal() * 100) / 100);
  readonly priceValueNumber = computed(() => Number(this.priceValue()) || 0);
  readonly offerDiscount = computed(() => Math.max(0, (Number(this.priceValue()) || 0) - this.offerPrice()));
  readonly offerError = signal<string | null>(null);
  /** The offer price the user typed; kept when the combo's total value changes (rows / sittings edited). */
  private offerLocked: number | null = null;

  setOfferPrice(raw: string): void {
    const value = Number(this.form.controls.price.getRawValue()) || 0;
    const offer = raw === '' ? value : Number(raw);
    if (!Number.isFinite(offer) || offer < 0) {
      this.offerError.set('Enter a valid offer price.');
      return;
    }
    this.offerLocked = raw === '' ? null : offer;
    this.applyOffer(value);
  }

  /** The discount was edited by hand: the offer price follows it again. */
  clearOffer(): void {
    this.offerLocked = null;
    this.offerError.set(null);
  }

  private applyOffer(value: number): void {
    if (this.offerLocked === null) return;
    if (this.offerLocked > value) {
      this.offerError.set(`Offer price cannot be more than the total value (₹${value.toFixed(2)}).`);
      this.form.patchValue({ discountType: 'fixed', discount: 0 });
      return;
    }
    this.offerError.set(null);
    this.form.patchValue({ discountType: 'fixed', discount: Math.round((value - this.offerLocked) * 100) / 100 });
  }

  get materials(): FormArray { return this.form.controls.materials; }
  get comboTreatments(): FormArray { return this.form.controls.comboTreatments; }

  createMaterial(productId: number | null = null, quantity = 1) {
    return this.fb.group({
      product_id: [productId, Validators.required],
      quantity: [quantity, [Validators.required, Validators.min(0.01)]],
    });
  }

  createComboItem(name = '', price: number | null = null, sittings = 1, id = '') {
    const row = this.fb.group({
      id: [id],
      name: [name, Validators.required],
      sittings: [sittings, [Validators.required, Validators.min(1)]],
      price: [price, [Validators.required, Validators.min(0)]],
    });
    // Picking a treatment in the search dropdown fills its id, sittings and price.
    row.controls.name.valueChanges.subscribe(picked => {
      const hit = this.comboOptions().find(o => o.name === picked);
      if (hit) row.patchValue({ id: hit.id, sittings: hit.sittings, price: hit.price });
    });
    return row;
  }

  /** Dropdown options of one combo row: the saved treatments not used by another row (a saved name that is no longer listed stays selectable). */
  comboChoices(rowIndex: number): ComboTreatmentOption[] {
    const taken = new Set(this.comboTreatments.controls.filter((_, i) => i !== rowIndex).map(r => String(r.get('name')?.value ?? '')));
    const current = String(this.comboTreatments.at(rowIndex)?.get('name')?.value ?? '');
    const list = this.comboOptions().filter(o => o.id !== this.editingId && !taken.has(o.name));
    if (current && !list.some(o => o.name === current)) {
      list.unshift({ id: String(this.comboTreatments.at(rowIndex)?.get('id')?.value ?? ''), name: current, price: Number(this.comboTreatments.at(rowIndex)?.get('price')?.value) || 0, sittings: Number(this.comboTreatments.at(rowIndex)?.get('sittings')?.value) || 1 });
    }
    return list;
  }

  /** Search-dropdown options of one combo row (value = treatment name, price shown on the right). */
  comboSelectOptions(rowIndex: number): SelectOption[] {
    return this.comboChoices(rowIndex).map(o => ({ value: o.name, label: o.name, hint: `₹${o.price}` }));
  }

  /** Search-dropdown options for the materials rows. */
  readonly productSelectOptions = computed<SelectOption[]>(() => this.products().map(p => ({ value: p.id, label: p.name })));

  /** Products already used by another material row. */
  takenProducts(rowIndex: number): unknown[] {
    return this.materials.controls.filter((_, i) => i !== rowIndex).map(r => r.get('product_id')?.value).filter(v => v !== null && v !== '');
  }

  get breadcrumbItems(): BreadcrumbItem[] {
    return [
      { label: 'Dashboard', link: ['/app/dashboard'], icon: 'bi-house-fill' },
      { label: 'Treatment Management', link: ['/app/treatments'], icon: 'bi-heart-pulse-fill' },
      { label: this.editingId ? (this.readOnly ? 'View Treatment' : 'Edit Treatment') : 'Create Treatment' },
    ];
  }

  invalid(control: AbstractControl | null | undefined): boolean {
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  /** True when another row already uses this product (its option is disabled in the dropdown). */
  productTaken(productId: number | string, rowIndex: number): boolean {
    return this.materials.controls.some((row, i) => i !== rowIndex && Number(row.get('product_id')?.value) === Number(productId));
  }

  addMaterial(): void {
    const last = this.materials.at(this.materials.length - 1) as FormGroup | undefined;
    if (last && last.invalid) {
      last.markAllAsTouched();
      this.toast.warning('Complete this item first', 'Select a product and fill in the quantity before adding another.');
      return;
    }
    this.materials.push(this.createMaterial());
    this.materialCount.set(this.materials.length);
  }

  removeMaterial(index: number): void {
    if (this.materials.length > 1) this.materials.removeAt(index);
    this.materialCount.set(this.materials.length);
  }

  addComboTreatment(): void {
    const last = this.comboTreatments.at(this.comboTreatments.length - 1) as FormGroup | undefined;
    if (last && last.invalid) {
      last.markAllAsTouched();
      this.toast.warning('Complete this treatment first', 'Select the treatment before adding another.');
      return;
    }
    this.comboTreatments.push(this.createComboItem());
  }

  removeComboTreatment(index: number): void {
    if (this.comboTreatments.length > 1) this.comboTreatments.removeAt(index);
  }

  ngOnInit(): void {
    this.comboTreatments.valueChanges.subscribe(() => this.syncComboPrice());
    this.form.controls.treatment_category_id.valueChanges.subscribe(id => this.applyComboPriceLock(this.isComboCategory(id)));

    this.editingId = this.route.snapshot.queryParamMap.get('id');
    this.loading.set(true);

    forkJoin({
      categories: this.service.categories(),
      products: this.service.products(),
      comboOptions: this.service.comboOptions(),
    }).subscribe(({ categories, products, comboOptions }) => {
      this.categories.set(categories);
      this.products.set(products);
      this.comboOptions.set(comboOptions);

      if (this.editingId) {
        this.loadTreatment(this.editingId);
      } else {
        this.loading.set(false);
        this.applyReadOnly();
      }
    });
  }

  private loadTreatment(id: string): void {
    this.service.get(id).subscribe({
      next: (res: any) => {
        this.loading.set(false);
        if (!res?.success) {
          this.toast.error('Treatment not found', res?.message || 'Please try again.');
          this.router.navigate(['/app/treatments']);
          return;
        }
        this.patchTreatment(res.data as TreatmentRecord);
        this.applyReadOnly();
      },
      error: (err: any) => {
        this.loading.set(false);
        this.toast.error('Failed to load treatment', err?.error?.message || 'Please try again.');
        this.router.navigate(['/app/treatments']);
      },
    });
  }

  private applyReadOnly(): void {
    if (this.readOnly) this.form.disable({ emitEvent: false });
  }

  private isComboCategory(id: number | string | null | undefined): boolean {
    const name = this.categories().find(c => c.id === id)?.name ?? '';
    return name.trim().toLowerCase() === 'combo';
  }

  private syncComboPrice(): void {
    if (!this.isCombo()) return;
    // Combo price = sum of (sittings x price) of every treatment row.
    const total = (this.comboTreatments.getRawValue() as { price: number; sittings: number }[])
      .reduce((sum, item) => sum + (Number(item.sittings) || 0) * (Number(item.price) || 0), 0);
    this.form.controls.price.setValue(total);
    // A typed offer price stays put: the discount follows the new total value.
    this.applyOffer(total);
    // The combo's sittings are the sum of its treatments' sittings.
    const sittings = (this.comboTreatments.getRawValue() as { sittings: number }[]).reduce((sum, item) => sum + (Number(item.sittings) || 0), 0);
    this.form.controls.maxSessions.setValue(Math.max(1, sittings));
  }

  private applyComboPriceLock(isCombo: boolean): void {
    if (isCombo) {
      if (!this.comboTreatments.length) this.addComboTreatment();
      this.syncComboPrice();
      this.form.controls.price.disable({ emitEvent: false });
    } else {
      while (this.comboTreatments.length) this.comboTreatments.removeAt(0);
      this.form.controls.price.enable({ emitEvent: false });
    }
  }

  private patchTreatment(t: TreatmentRecord): void {
    this.form.patchValue({
      name: t.name,
      treatment_category_id: t.category?.id ?? null,
      description: t.description ?? '',
      price: Number(t.amount),
      discount: Number(t.discount),
      discountType: t.discount_type,
      gstRate: Number(t.gst_rate),
      maxSessions: t.default_sittings,
      is_active: t.is_active,
    });

    while (this.comboTreatments.length) this.comboTreatments.removeAt(0);
    (t.combo_items ?? []).forEach(c => this.comboTreatments.push(this.createComboItem(c.name, Number(c.price), Number(c.sittings) || 1, c.id ?? '')));
    if (this.isCombo() && !this.comboTreatments.length) this.addComboTreatment();

    while (this.materials.length) this.materials.removeAt(0);
    const rows = t.materials?.length ? t.materials : [{ product_id: null, name: '', unit: '', quantity: 1 }];
    // A product that is inactive (or since renamed) is missing from the dropdown - keep it selectable.
    const known = new Set(this.products().map(p => p.id));
    const missing = rows.filter(m => m.product_id && !known.has(m.product_id))
      .map(m => ({ id: m.product_id as number, name: m.name }));
    // Two rows can use the same missing product - list it once.
    const seen = new Set<number | string>();
    const uniqueMissing = missing.filter(m => !seen.has(m.id) && !!seen.add(m.id));
    if (uniqueMissing.length) this.products.set([...this.products(), ...uniqueMissing]);
    rows.forEach(m => this.materials.push(this.createMaterial(m.product_id, Number(m.quantity))));
    this.materialCount.set(this.materials.length);
  }

  save(): void {
    if (this.readOnly || this.saving()) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      if (this.materials.errors?.['duplicateProduct']) {
        this.toast.warning('Duplicate product', 'Each product can be added only once. Remove the repeated item.');
      }
      return;
    }

    const raw = this.form.getRawValue();
    const isCombo = this.isCombo();
    const payload: TreatmentPayload = {
      treatment_category_id: Number(raw.treatment_category_id),
      name: (raw.name ?? '').trim(),
      description: (raw.description ?? '').trim(),
      amount: Number(raw.price) || 0,
      discount_type: raw.discountType!,
      discount: Number(raw.discount) || 0,
      gst_rate: Number(raw.gstRate),
      default_sittings: Number(raw.maxSessions),
      is_active: !!raw.is_active,
      materials: (raw.materials ?? []).map((m: any) => ({
        product_id: m.product_id,
        quantity: Number(m.quantity),
      })),
      combo_treatment_ids: !isCombo ? [] : (raw.comboTreatments ?? [])
        .map((c: any) => String(c.id ?? ''))
        .filter((id: string) => !!id),
      combo_prices: !isCombo ? undefined : Object.fromEntries(
        (raw.comboTreatments ?? []).filter((c: any) => !!c.id).map((c: any) => [String(c.id), Math.max(0, Number(c.price) || 0)]),
      ),
      combo_sittings: !isCombo ? undefined : Object.fromEntries(
        (raw.comboTreatments ?? []).filter((c: any) => !!c.id).map((c: any) => [String(c.id), Math.max(1, Number(c.sittings) || 1)]),
      ),
    };

    this.saving.set(true);
    const request$ = this.editingId ? this.service.update(this.editingId, payload) : this.service.create(payload);

    request$.subscribe({
      next: (res: any) => {
        this.saving.set(false);
        if (!res?.success) {
          this.toast.error('Save failed', res?.message || 'Please try again.');
          return;
        }
        this.toast.success(
          this.editingId ? 'Treatment updated' : 'Treatment created',
          this.editingId
            ? `${payload.name} has been updated successfully.`
            : `${payload.name} has been added to Treatment Management.`,
        );
        this.router.navigate(['/app/treatments']);
      },
      error: (err: any) => {
        this.saving.set(false);
        const errors = err?.error?.errors as Record<string, string[]> | undefined;
        const firstError = errors ? Object.values(errors)[0]?.[0] : undefined;
        this.toast.error('Save failed', firstError || err?.error?.message || 'Please try again.');
        console.error('Failed to save treatment:', err);
      },
    });
  }

  reset(): void {
    this.clearOffer();
    this.form.reset({
      name: '',
      treatment_category_id: null,
      description: '',
      price: 0,
      discount: 0,
      discountType: 'percentage',
      gstRate: 18,
      maxSessions: 1,
      is_active: true,
    });
    while (this.comboTreatments.length) this.comboTreatments.removeAt(0);
    while (this.materials.length) this.materials.removeAt(0);
    this.materials.push(this.createMaterial());
    this.materialCount.set(1);
  }
}
