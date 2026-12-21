import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, catchError, expand, map, of, reduce, switchMap } from 'rxjs';
import { ApiDataService } from './api-data.service';
import { ApiRoutesConstants } from './api-route-constants';
import { BranchOptionsService } from './branch-options.service';

export type DiscountType = 'percentage' | 'fixed';

export interface TreatmentMaterialRow {
  /** Product reference (null if the product was since deleted). */
  product_id: number | null;
  name: string;
  unit: string;
  quantity: number | string;
}

export interface TreatmentComboRow {
  /** Encrypted id of the included (single) treatment. */
  id?: string;
  name: string;
  /** Sittings this treatment adds to the combo. */
  sittings?: number | string;
  price: number | string;
}

/** A saved (non-combo) treatment offered in the combo's treatment dropdown. */
export interface ComboTreatmentOption {
  /** Encrypted treatment id. */
  id: string;
  name: string;
  /** Base price (before discount / GST). */
  price: number;
  sittings: number;
}

export interface TreatmentRecord {
  /** Encrypted id - use as-is in URLs. */
  id: string;
  name: string;
  description: string;
  category: { id: number; name: string } | null;
  /** A franchise's name reads "Name (Franchise)"; key = "branch:9" / "franchise:7". */
  branch: { type: 'branch' | 'franchise'; id: number; key: string; name: string } | null;
  is_combo: boolean;
  materials: TreatmentMaterialRow[];
  combo_items: TreatmentComboRow[];
  amount: number | string;
  discount_type: DiscountType;
  discount: number | string;
  gst_rate: number | string;
  gst: number | string;
  total_amount: number | string;
  default_sittings: number;
  is_active: boolean;
  created_at?: string | null;
}

export interface TreatmentPayload {
  treatment_category_id: number;
  name: string;
  description: string;
  amount: number;
  discount_type: DiscountType;
  discount: number;
  gst_rate: number;
  default_sittings: number;
  is_active: boolean;
  materials: { product_id: number; unit?: string; quantity: number }[];
  /** Encrypted ids of the single treatments this combo includes. */
  combo_treatment_ids: string[];
  combo_sittings?: Record<string, number>;
  combo_prices?: Record<string, number>;
}

export interface TreatmentListQuery {
  page: number;
  perPage: number;
  search?: string;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  categoryId?: number | null;
  /** Branch / franchise key ("branch:9" / "franchise:7"). */
  branchKey?: string | null;
  isActive?: boolean | null;
}

export interface LookupOption {
  id: number | string;
  name: string;
}

@Injectable({ providedIn: 'root' })
export class TreatmentManagementService {
  private readonly api = inject(ApiDataService);
  private readonly branchOptions = inject(BranchOptionsService);

  list(query: TreatmentListQuery): Observable<any> {
    const params = new URLSearchParams({ page: String(query.page), per_page: String(query.perPage) });
    if (query.search) params.set('search', query.search);
    if (query.sortBy) params.set('sort_by', query.sortBy);
    if (query.sortDirection) params.set('sort_direction', query.sortDirection);
    if (query.categoryId) params.set('treatment_category_id', String(query.categoryId));
    if (query.branchKey) params.set('branch_id', query.branchKey);
    if (query.isActive !== null && query.isActive !== undefined) params.set('is_active', query.isActive ? '1' : '0');
    return this.api.GET(`${ApiRoutesConstants.TREATMENT_GET_List}?${params.toString()}`);
  }

  /** Every active, non-combo treatment (name, base price, default sittings) - what a combo is made of. */
  comboOptions(): Observable<ComboTreatmentOption[]> {
    const pageSize = 100;
    const fetchPage = (page: number): Observable<ComboTreatmentOption[]> =>
      this.list({ page, perPage: pageSize, isActive: true }).pipe(
        switchMap((res: any) => {
          const rows: any[] = Array.isArray(res?.data) ? res.data : (res?.data?.data ?? []);
          const last = Number(res?.pagination?.last_page ?? res?.data?.last_page ?? 1);
          const mine = rows
            .filter(t => !t.is_combo && t.is_active !== false)
            .map(t => ({ id: String(t.id), name: String(t.name), price: Number(t.amount) || 0, sittings: Math.max(1, Number(t.default_sittings) || 1) }));
          return page < last ? fetchPage(page + 1).pipe(map(rest => [...mine, ...rest])) : of(mine);
        }),
      );
    return fetchPage(1).pipe(
      map(list => list.sort((a, b) => a.name.localeCompare(b.name))),
      catchError(() => of([] as ComboTreatmentOption[])),
    );
  }

  get(id: string): Observable<any> {
    return this.api.GET(`${ApiRoutesConstants.TREATMENT_GET_List}/${id}`);
  }

  create(payload: TreatmentPayload): Observable<any> {
    return this.api.POST(ApiRoutesConstants.TREATMENT_ADD, payload);
  }

  update(id: string, payload: TreatmentPayload): Observable<any> {
    return this.api.PUT(`${ApiRoutesConstants.TREATMENT_ADD}/${id}`, payload);
  }

  remove(id: string): Observable<any> {
    return this.api.Delete(`${ApiRoutesConstants.TREATMENT_DELETE}/${id}`, {});
  }

  /** Active categories (Laravel paginator: data.data). One of them is named "Combo". */
  categories(): Observable<LookupOption[]> {
    return this.api.GetAllPages(`${ApiRoutesConstants.TREATMENT_CATEGORY_OPTIONS}?status=1&per_page=100`).pipe(
      // The service-category list holds categories and their sub-treatments; only top-level rows are categories.
      map((rows: any[]) => rows.filter(r => r.parent_id === null || r.parent_id === undefined).map(r => ({ id: r.id, name: r.name }))),
      catchError(() => of([])),
    );
  }

  /** Active products for the Consumables / materials dropdown (custom envelope: data[] + pagination). */
  products(): Observable<LookupOption[]> {
    const fetchPage = (page: number) =>
      this.api.GET(`${ApiRoutesConstants.TREATMENT_PRODUCT_OPTIONS}?status=Active&per_page=100&page=${page}`) as Observable<any>;

    return fetchPage(1).pipe(
      expand((res: any) => {
        const current = Number(res?.pagination?.current_page ?? 1);
        const last = Number(res?.pagination?.last_page ?? 1);
        return current < last ? fetchPage(current + 1) : EMPTY;
      }),
      reduce((all: LookupOption[], res: any) => [
        ...all,
        ...((res?.data ?? []) as any[]).map(p => ({ id: p.product_ref, name: p.name })),
      ], [] as LookupOption[]),
      catchError(() => of([])),
    );
  }

  /** Active branches + franchises (GET /scope/options); id is the key "branch:9" / "franchise:7". */
  branches(): Observable<LookupOption[]> {
    return this.branchOptions.load().pipe(map(rows => rows.map(r => ({ id: r.key, name: r.name }))));
  }
}
