import { PhoneInput } from '../../../../shared/directives/phone-input.directive';
import { CommonModule } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { ApiDataService } from '../../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../../shared/common-services/api-route-constants';
import { InventoryService, ProductRecord } from '../../../../shared/common-services/inventory.service';
import { PurchaseService } from '../../../../shared/common-services/purchase.service';
import { HrService } from '../../../../shared/common-services/hr.service';
import { isTreatmentStaff } from '../../../../shared/models/targets.model';
import { Bill, BillItem, COMPANY_GSTIN, billDue, billTotals, isOpenProforma, lineAmount, INDIAN_STATES } from '../../../../shared/models/accounts.model';
import { addDays, displayDate, isoDate } from '../../../../shared/utils/format.util';

/**
 * New proforma bill for products, to a customer (retail products only) or a vendor (every product). Payments are collected
 * against it; the server generates the tax invoice once it is fully paid. Treatments are billed by the Treatment module.
 */
type PartyType = 'customer' | 'vendor';

/** A customer or vendor record found by ID, mobile or name. */
interface Party { id: number; code: string; name: string; phone: string; address: string; gstin: string; branch: string }

/** A treatment plan of the chosen customer. It has its own treatment invoice, so it is shown here and never copied to a bill. */
interface Plan { id: number; treatment: string; total_amount: number; paid_amount: number; balance_amount: number }

/** A product in stock at the chosen branch. */
interface StockedProduct { id: number; product: ProductRecord; qty: number }

@Component({
  selector: 'app-bill-form',
  standalone: true,
  imports: [PhoneInput, CommonModule, FormsModule, MatDialogModule],
  templateUrl: './bill-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './bill-form.scss'],
})
export class BillForm {
  private readonly dialogRef = inject(MatDialogRef<BillForm, Bill>);
  readonly acc = inject(AccountsService);
  private readonly auth = inject(AuthService);
  readonly displayDate = displayDate;

  private readonly api = inject(ApiDataService);
  private readonly inventory = inject(InventoryService);
  private readonly purchase = inject(PurchaseService);
  private readonly hr = inject(HrService);
  /** Treatment staff of the selected branch - the person the sale is credited to. */
  readonly sellers = () => this.hr.activeEmployees().filter(e => isTreatmentStaff(e) && e.branch === this.branch);

  readonly companyGstin = COMPANY_GSTIN;
  readonly gstRates = [0, 5, 12, 18, 28];
  readonly today = isoDate();
  readonly submitted = signal(false);
  readonly saving = signal(false);
  readonly serverError = signal<string | null>(null);

  readonly partyType = signal<PartyType>('customer');
  readonly parties = signal<Party[]>([]);
  private readonly products = signal<ProductRecord[]>([]);
  readonly productsLoading = signal(false);
  /** What could not be loaded (usually a missing permission): the form still works by typing. */
  readonly loadNote = signal('');
  readonly searchText = signal('');
  readonly searching = signal(false);
  /** The result list is open under the search box. */
  readonly showResults = signal(false);
  /** The record picked: the bill is linked to it. Null = a name typed by hand. */
  readonly party = signal<Party | null>(null);
  readonly plans = signal<Plan[]>([]);

  /** Earlier bills of the picked customer / vendor, newest first. */
  readonly history = computed<Bill[]>(() => {
    const p = this.party();
    if (!p) return [];
    const phone = this.tenDigits(p.phone);
    return this.acc.bills()
      .filter(b => (b.partyType ?? 'customer') === this.partyType())
      .filter(b => (b.partyId ? b.partyId === p.id : b.customerName.trim().toLowerCase() === p.name.trim().toLowerCase() && this.tenDigits(b.customerPhone) === phone))
      // A converted proforma is listed as the bill it became.
      .filter(b => b.status !== 'Converted')
      .sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id));
  });
  readonly summary = computed(() => {
    // A proforma is a quotation: it is counted apart, not as money billed or due.
    const live = this.history().filter(b => b.kind === 'Service' && b.status !== 'Cancelled');
    return {
      bills: live.length,
      billed: live.reduce((s, b) => s + this.billTotal(b), 0),
      due: live.reduce((s, b) => s + this.dueOf(b), 0),
      openProformas: this.history().filter(b => isOpenProforma(b)).length,
    };
  });
  private searchTimer?: ReturnType<typeof setTimeout>;
  private searchNo = 0;
  private readonly stopSearch = inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));

  date = this.today;
  dueDate: string | null = addDays(this.today, 15);
  private readonly branchName = signal(this.acc.branches[0] ?? '');
  get branch(): string { return this.branchName(); }
  set branch(name: string) {
    if (name === this.branchName()) return;
    this.branchName.set(name);
    // Products are the stock of one branch.
    this.items = [this.blankItem()];
  }
  employeeId = '';
  customerName = '';
  customerPhone = '';
  customerAddress = '';
  customerGstin = '';
  notes = '';
  items: BillItem[] = [this.blankItem()];

  constructor() {
    // Default to the first branch once GET /branches/options has answered.
    this.acc.loadBranches().subscribe(list => { if (!this.branch && list.length) this.branch = list[0].name; });
    this.loadProducts();
  }

  private loadProducts(): void {
    this.productsLoading.set(true);
    void this.purchase.reload('stock').catch(() => undefined).then(() => this.inventory.listProducts({ page: 1, perPage: 500, status: 'Active' }).subscribe({
      next: (res: any) => { this.products.set(res?.data ?? []); this.productsLoading.set(false); },
      error: () => { this.loadNote.set('Products could not be loaded. Check your Product permission.'); this.productsLoading.set(false); },
    }));
  }

  /** Products in stock at the chosen branch, with the units left. A customer is offered retail products, a vendor every product. */
  readonly stocked = computed<StockedProduct[]>(() => {
    const key = this.acc.branchKey(this.branchName());
    const stock = new Map<string, { id: number; qty: number }>();
    for (const b of this.purchase.stock()) {
      if (b.storeKey !== key || b.qty <= 0) continue;
      stock.set(b.productCode, { id: Number(b.productId), qty: (stock.get(b.productCode)?.qty ?? 0) + b.qty });
    }
    const retailOnly = this.partyType() === 'customer';
    return this.products().filter(p => stock.has(p.code) && (!retailOnly || p.product_type === 'Retail')).map(product => ({ product, ...stock.get(product.code)! }));
  });

  setParty(party: PartyType): void {
    if (party === this.partyType()) return;
    this.partyType.set(party);
    this.items = [this.blankItem()]; // the product list changes with the party
    this.clearParty();
  }

  /** Back to an empty search. */
  clearParty(): void {
    clearTimeout(this.searchTimer);
    this.searchNo++; // an answer still on its way belongs to the old search
    this.party.set(null);
    this.plans.set([]);
    this.parties.set([]);
    this.searchText.set('');
    this.searching.set(false);
    this.showResults.set(false);
    this.customerName = this.customerPhone = this.customerAddress = this.customerGstin = '';
  }

  /** Customer / vendor ID, mobile number or name. A full ID or mobile that fits one record loads it straight away. */
  onSearch(text: string): void {
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchNo++;
    const term = text.trim();
    if (term.length < 2) {
      this.parties.set([]);
      this.searching.set(false);
      this.showResults.set(false);
      return;
    }
    this.searching.set(true);
    this.showResults.set(true);
    this.searchTimer = setTimeout(() => this.findParties(term), 300);
  }

  private findParties(term: string): void {
    const vendor = this.partyType() === 'vendor';
    const no = ++this.searchNo;
    const path = vendor ? ApiRoutesConstants.VENDOR_GET_List : ApiRoutesConstants.CUSTOMERS;
    this.api.GET(`${path}?per_page=20&status=Active&search=${encodeURIComponent(term)}`).subscribe({
      next: (res: any) => {
        if (no !== this.searchNo) return; // a newer search is running
        const rows: any[] = vendor ? res?.data ?? [] : res?.data?.data ?? [];
        const found = rows.map((r): Party => ({
          id: Number(r.id), code: r.code ?? r.customer_code ?? '', name: r.name, phone: String(r.phone ?? r.mobile_no ?? ''),
          address: [r.address, r.city].filter(Boolean).join(', '), gstin: r.gst_no ?? '', branch: r.branch_name ?? '',
        }));
        this.parties.set(found);
        this.searching.set(false);
        const exact = found.filter(p => p.code.toLowerCase() === term.toLowerCase() || (/^\d{10}$/.test(term) && this.tenDigits(p.phone) === term));
        if (exact.length === 1) this.pick(exact[0]);
      },
      error: () => {
        if (no !== this.searchNo) return;
        this.searching.set(false);
        this.showResults.set(false);
        this.loadNote.set(`${vendor ? 'Vendors' : 'Customers'} could not be loaded. Type the details below.`);
      },
    });
  }

  /** Links the bill to this record and fills its details. A customer record has no GSTIN: it comes from their ledger. */
  pick(p: Party): void {
    const ledger = this.acc.ledgersIn(['Sundry Debtors']).find(l => l.name === p.name && this.tenDigits(l.phone ?? '') === this.tenDigits(p.phone));
    this.party.set(p);
    this.plans.set([]);
    this.showResults.set(false);
    this.searchText.set('');
    this.customerName = p.name;
    this.customerPhone = this.tenDigits(p.phone);
    this.customerAddress = p.address || ledger?.address || '';
    this.customerGstin = p.gstin || ledger?.gstin || '';
    if (this.partyType() === 'customer' && this.auth.hasActionAccess('customer-payments')) this.loadPlans(p.id);
  }

  private loadPlans(customerId: number): void {
    this.api.GET(`${ApiRoutesConstants.CUSTOMERS}/${customerId}/payments`).subscribe({
      next: (res: any) => { if (this.party()?.id === customerId) this.plans.set(res?.data?.plans ?? []); },
      error: () => { /* the bill does not need the treatments */ },
    });
  }

  /** A name typed over the picked one is somebody else: the bill is no longer linked to the record. */
  onNameTyped(): void {
    this.party.set(null);
    this.plans.set([]);
  }

  /** Only a bill made of Inventory products can be copied: a service bill comes from its treatment. */
  canCopy(b: Bill): boolean {
    return b.items.length > 0 && b.items.every(i => !!i.productId);
  }

  /** Starts this bill with the lines of an earlier one. */
  useItems(b: Bill): void {
    this.items = b.items.map(i => ({ ...i }));
  }

  billTotal(b: Bill): number {
    return billTotals(b.items).grandTotal;
  }

  dueOf(b: Bill): number {
    return b.status === 'Cancelled' ? 0 : Math.max(0, billDue(b));
  }

  private tenDigits(phone: string): string {
    return phone.replace(/\D/g, '').slice(-10);
  }

  onProduct(item: BillItem, id: number): void {
    const hit = this.stocked().find(s => s.id === id);
    if (!hit) return;
    const p = hit.product;
    Object.assign(item, { productId: hit.id, description: p.name, sac: p.hsn_code ?? '', rate: Number(p.selling_price) || 0, discountPercent: Number(p.discount_percent) || 0, gstPercent: Number(p.gst_percent) || 0 });
  }

  /** GST rates offered, with the line's own rate when the product or treatment uses another one. */
  ratesFor(item: BillItem): number[] {
    return this.gstRates.includes(item.gstPercent) ? this.gstRates : [...this.gstRates, item.gstPercent].sort((a, b) => a - b);
  }
  placeOfSupply = '';
  readonly states = INDIAN_STATES;

  private blankItem(): BillItem {
    return { description: '', sac: '', qty: 1, rate: 0, discountPercent: 0, gstPercent: 18 };
  }

  addItem(): void {
    this.items = [...this.items, this.blankItem()];
  }

  removeItem(i: number): void {
    if (this.items.length > 1) this.items = this.items.filter((_, x) => x !== i);
  }

  line(item: BillItem) {
    return lineAmount(item);
  }

  totals() {
    return billTotals(this.items);
  }

  error(): string | null {
    if (!this.customerName.trim()) return `Enter the ${this.partyType()} name.`;
    if (this.customerPhone && !/^[6-9]\d{9}$/.test(this.customerPhone)) return 'Enter a valid 10-digit mobile.';
    if (this.customerGstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(this.customerGstin.toUpperCase())) return 'GSTIN format looks wrong.';
    if (!this.branch) return 'Select a branch / franchise.';
    if (this.items.some(i => !i.productId)) return 'Choose a product on every line.';
    const wanted = new Map<number, number>();
    for (const i of this.items) wanted.set(i.productId!, (wanted.get(i.productId!) ?? 0) + Number(i.qty));
    for (const [id, qty] of wanted) {
      const hit = this.stocked().find(s => s.id === id);
      const name = this.items.find(i => i.productId === id)!.description;
      if (!hit) return `${name} is not a ${this.partyType() === 'customer' ? 'retail ' : ''}product in stock at ${this.branch}.`;
      if (qty > hit.qty) return `${name}: only ${hit.qty} in stock at ${this.branch}.`;
    }
    if (this.items.some(i => !i.description.trim())) return 'Every line needs a description.';
    if (this.items.some(i => !(i.qty > 0) || i.rate < 0)) return 'Quantity must be above 0 and rate cannot be negative.';
    if (this.items.some(i => i.discountPercent < 0 || i.discountPercent > 100)) return 'Discount must be 0-100%.';
    if (!this.totals().grandTotal) return 'Bill total is zero.';
    return null;
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.error()) return;
    this.saving.set(true);
    const result = await this.acc.createBill(
      {
        kind: 'Proforma', partyType: this.partyType(), partyId: this.party()?.id, date: this.date, placeOfSupply: this.placeOfSupply, dueDate: this.dueDate, branch: this.branch, employeeId: this.employeeId || undefined, notes: this.notes.trim(),
        customerName: this.customerName.trim(), customerPhone: this.customerPhone.trim(), customerAddress: this.customerAddress.trim(),
        customerGstin: this.customerGstin.trim().toUpperCase(),
        items: this.items.map(i => ({ ...i, description: i.description.trim(), qty: Number(i.qty), rate: Number(i.rate), discountPercent: Number(i.discountPercent), gstPercent: Number(i.gstPercent) })),
      },
      null,
    );
    this.saving.set(false);
    if (typeof result === 'string') {
      this.serverError.set(result);
      return;
    }
    this.dialogRef.close(result);
  }

  close(): void {
    this.dialogRef.close();
  }
}
