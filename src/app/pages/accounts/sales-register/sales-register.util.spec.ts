import { Bill } from '../../../shared/models/accounts.model';
import { customerSales, saleBills, saleLines, saleTotals } from './sales-register.util';

const bill = (over: Partial<Bill>): Bill => ({
  id: '1', billNo: 'SB/26-27/0001', kind: 'Service', date: '2026-12-10', dueDate: null, customerName: 'Asha', customerPhone: '9000000000',
  customerAddress: '', customerGstin: '', branch: '', notes: '', status: 'Unpaid', paidAmount: 0, createdBy: '', createdAt: '',
  items: [
    { description: 'PRP', sac: '999722', qty: 1, rate: 1000, discountPercent: 10, gstPercent: 18 },
    { description: 'Shampoo', sac: '3305', qty: 2, rate: 250, discountPercent: 0, gstPercent: 5 },
  ],
  ...over,
});

describe('sales register', () => {
  it('splits service and product lines and totals the GST', () => {
    const bills = [bill({})];
    expect(saleLines(bills, 'Product').map(l => l.product)).toEqual(['Shampoo']);
    const t = saleTotals(saleLines(bills));
    expect(t.taxable).toBeCloseTo(1400);
    expect(t.cgst).toBeCloseTo(93.5);
    expect(t.payable).toBeCloseTo(1587);
    expect(t.grandTotal).toBe(1587);
  });

  it('leaves out proformas, cancelled bills and other dates', () => {
    const bills = [bill({}), bill({ kind: 'Proforma' }), bill({ status: 'Cancelled' }), bill({ date: '2026-11-30' })];
    expect(saleBills(bills, '2026-12-01', '2026-12-31').length).toBe(1);
  });

  it('adds up each customer', () => {
    const [c] = customerSales([bill({ paidAmount: 500 }), bill({ id: '2' })]);
    expect(c.bills).toBe(2);
    expect(c.service).toBeCloseTo(2124);
    expect(c.product).toBeCloseTo(1050);
    expect(c.balance).toBe(2674);
  });
});
