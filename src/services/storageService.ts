import {
  Customer,
  CreditPayment,
  Expense,
  Product,
  Sale,
  StoreConfig,
  DailyProfitLossReport,
  AppUser,
  PaymentMethod,
} from '../types/pos.ts';
import {
  INITIAL_CUSTOMERS,
  INITIAL_EXPENSES,
  INITIAL_PRODUCTS,
  INITIAL_SALES,
  INITIAL_STORE_CONFIG,
  STORE_PAYMENT_ACCOUNTS,
} from '../data/seedData.ts';
import {
  configureSupabase,
  getSupabaseCredentials,
  isSupabaseConfigured,
} from '../lib/supabase.ts';
import { getNextSequenceNumber } from '../utils/dateUtils.ts';
import {
  DuplicateProductConflict,
  findDuplicateProduct,
} from '../utils/productValidation.ts';

const STORAGE_KEYS = {
  INITIALIZED: 'sappy_pos_initialized_v2',
  PRODUCTS: 'sappy_pos_products_v1',
  SALES: 'sappy_pos_sales_v1',
  CUSTOMERS: 'sappy_pos_customers_v1',
  PAYMENTS: 'sappy_pos_credit_payments_v1',
  EXPENSES: 'sappy_pos_expenses_v1',
  CONFIG: 'sappy_pos_config_v1',
  USERS: 'sappy_pos_users_v1',
  CURRENT_USER: 'sappy_pos_current_user_v1',
  DELETED_USER_IDS: 'sappy_pos_deleted_user_ids_v1',
  DELETED_CUSTOMER_IDS: 'sappy_pos_deleted_customer_ids_v1',
  WELCOMED_USER_IDS: 'sappy_pos_welcomed_user_ids_v1',
};

export const DEFAULT_INITIAL_USERS: AppUser[] = [
  {
    id: 'usr-owner-amanuel',
    email: 'amanuealhailu007@gmail.com',
    fullName: 'Amanuel Hailu',
    role: 'owner',
    storeName: 'Sappy Stationary',
    phone: '+251 91 123 4567',
    pinCode: '1313',
    status: 'active',
    createdAt: '2026-01-01T08:00:00Z',
    notes: 'Store Owner & Commercial Administrator',
  },
  {
    id: 'usr-owner-yohannes',
    email: 'yohannesleulseged802@gmail.com',
    fullName: 'Yohannes Leulseged',
    role: 'owner',
    storeName: 'Sappy Stationary',
    phone: '+251 91 222 3344',
    pinCode: '1313',
    status: 'active',
    createdAt: '2026-01-02T08:00:00Z',
    notes: 'Store Owner & Commercial Administrator',
  },
];

export const DEFAULT_MASTER_PASSCODE = 'Sappy#1313';

class StorageService {
  private changeListeners: Set<() => void> = new Set();

  /**
   * Subscribes to any local storage data mutation (product, sale, customer, payment, expense, config, user).
   * Called immediately whenever any action completes.
   */
  public subscribeToChanges(fn: () => void): () => void {
    this.changeListeners.add(fn);
    return () => {
      this.changeListeners.delete(fn);
    };
  }

  public notifyChange(): void {
    this.changeListeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.warn('Storage change listener warning:', err);
      }
    });
  }

  private get<T>(key: string, fallback: T): T {
    try {
      const data = localStorage.getItem(key);
      if (!data) return fallback;
      return JSON.parse(data) as T;
    } catch {
      return fallback;
    }
  }

  private set<T>(key: string, value: T, notify = true): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      if (notify) {
        this.notifyChange();
      }
    } catch (e) {
      console.error('LocalStorage write failed:', e);
    }
  }

  private isCleanOrReset(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      if (localStorage.getItem(STORAGE_KEYS.INITIALIZED) === 'true') return true;
      const epoch = Number(localStorage.getItem('sappy_pos_reset_epoch') || 0);
      return Number.isFinite(epoch) && epoch > 0;
    } catch {
      return false;
    }
  }

  // --- Store Configuration ---
  getStoreConfig(): StoreConfig {
    const rawConfig = this.get<Partial<StoreConfig>>(STORAGE_KEYS.CONFIG, {});
    const isFreshReset = Object.keys(rawConfig).length === 0 && this.isCleanOrReset();
    const creds = getSupabaseCredentials();
    const config: StoreConfig = {
      ...INITIAL_STORE_CONFIG,
      ...(isFreshReset
        ? {
            storeName: 'Sappy Stationary',
            tagline: 'Quality Paper, Pens, Art & Office Essentials',
            address: '',
            phone: '',
            email: '',
            taxId: '',
            bankDetails: '',
            receiptFooter: 'Thank you for your business!',
          }
        : {}),
      ...rawConfig,
      storeName: rawConfig.storeName || INITIAL_STORE_CONFIG.storeName,
      currencySymbol: rawConfig.currencySymbol || INITIAL_STORE_CONFIG.currencySymbol,
      currencyCode: rawConfig.currencyCode || INITIAL_STORE_CONFIG.currencyCode,
      taxId: isFreshReset ? (rawConfig.taxId || '') : (rawConfig.taxId || INITIAL_STORE_CONFIG.taxId),
      defaultTaxRate: rawConfig.defaultTaxRate ?? INITIAL_STORE_CONFIG.defaultTaxRate,
      paymentAccounts:
        rawConfig.paymentAccounts && rawConfig.paymentAccounts.length > 0
          ? rawConfig.paymentAccounts
          : isFreshReset
            ? []
            : STORE_PAYMENT_ACCOUNTS,
      masterPasscode: rawConfig.masterPasscode || DEFAULT_MASTER_PASSCODE,
    };
    let changed =
      !isFreshReset &&
      (!rawConfig.currencySymbol ||
        !rawConfig.currencyCode ||
        !rawConfig.masterPasscode ||
        !rawConfig.paymentAccounts ||
        rawConfig.paymentAccounts.length === 0);

    // Upgrade legacy placeholder bankDetails to real store accounts (only when not freshly reset)
    if (
      !isFreshReset &&
      (!rawConfig.bankDetails ||
        rawConfig.bankDetails.includes('1000123456789') ||
        rawConfig.bankDetails.includes('0911234567'))
    ) {
      config.bankDetails = INITIAL_STORE_CONFIG.bankDetails;
      changed = true;
    }

    // Auto-migrate old dollar currency symbol to Ethiopian Birr (Br)
    if (config.currencySymbol === '$' || config.currencyCode === 'USD') {
      config.currencySymbol = 'Br ';
      config.currencyCode = 'ETB';
      config.defaultTaxRate = config.defaultTaxRate || 15;
      changed = true;
    }

    // Auto-populate Supabase public config from build environment or permanent defaults
    const envUrl = (creds.url || ((import.meta as any).env?.VITE_SUPABASE_URL || 'https://fegfrjhxxpojmalytbku.supabase.co') as string).trim();
    const envKey = (creds.anonKey || ((import.meta as any).env?.VITE_SUPABASE_ANON_KEY || (import.meta as any).env?.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_Ym9JdgLbipg5KGouA2UGEg_smmRkqd2') as string).trim();
    if (!config.supabaseUrl || config.supabaseUrl.includes('your-project')) {
      config.supabaseUrl = envUrl;
      if (!isFreshReset) changed = true;
    }
    if (!config.supabaseAnonKey || config.supabaseAnonKey.includes('...') || config.supabaseAnonKey.startsWith('sb_secret_')) {
      config.supabaseAnonKey = envKey;
      if (!isFreshReset) changed = true;
    }

    if (changed) {
      this.saveStoreConfig(config, false);
    }
    return config;
  }

  saveStoreConfig(config: StoreConfig, notify = true): void {
    if (!config.masterPasscode) {
      config.masterPasscode = DEFAULT_MASTER_PASSCODE;
    }
    this.set(STORAGE_KEYS.CONFIG, config, notify);

    if (config.supabaseUrl && config.supabaseAnonKey) {
      try {
        const creds = getSupabaseCredentials();
        if (
          creds.url !== config.supabaseUrl ||
          creds.anonKey !== config.supabaseAnonKey ||
          !isSupabaseConfigured()
        ) {
          configureSupabase(config.supabaseUrl, config.supabaseAnonKey);
        }
      } catch (e) {
        console.warn('Error auto-configuring Supabase from store config:', e);
      }
    }
  }

  getMasterPasscode(): string {
    return this.getStoreConfig().masterPasscode || DEFAULT_MASTER_PASSCODE;
  }

  verifyMasterPasscode(entered: string): boolean {
    if (!entered) return false;
    const current = this.getMasterPasscode();
    return entered.trim() === current.trim();
  }

  updateMasterPasscode(
    newPasscode: string,
    requester: AppUser | null
  ): { success: boolean; error?: string } {
    if (!requester || requester.role !== 'owner') {
      return {
        success: false,
        error: 'Permission denied. The Master Passcode can only be changed by Store Owner(s).',
      };
    }
    const clean = newPasscode ? newPasscode.trim() : '';
    if (clean.length < 4) {
      return {
        success: false,
        error: 'Master Passcode must be at least 4 characters long.',
      };
    }
    const config = this.getStoreConfig();
    config.masterPasscode = clean;
    this.saveStoreConfig(config);
    return { success: true };
  }

  // --- Products & Inventory ---
  getProducts(): Product[] {
    const raw = localStorage.getItem(STORAGE_KEYS.PRODUCTS);
    if (raw !== null) {
      try {
        return JSON.parse(raw) as Product[];
      } catch {
        return [];
      }
    }
    if (this.isCleanOrReset()) {
      return [];
    }
    this.set(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS, false);
    return INITIAL_PRODUCTS;
  }

  trySaveProduct(
    product: Product
  ): { ok: true; products: Product[] } | { ok: false; error: string; conflict: DuplicateProductConflict } {
    const products = this.getProducts();
    const index = products.findIndex((p) => p.id === product.id);
    const existingById = index >= 0 ? products[index] : undefined;

    const normalizedProduct: Product = {
      ...product,
      name: product.name.trim().replace(/\s+/g, ' '),
      sku: product.sku.trim(),
      barcode: (product.barcode || '').trim(),
    };

    const conflict = findDuplicateProduct(
      products,
      normalizedProduct,
      existingById ? { excludeId: existingById.id, onlyChangedAgainst: existingById } : undefined
    );

    if (conflict) {
      return { ok: false, error: conflict.message, conflict };
    }

    let updated: Product[];
    const now = new Date().toISOString();
    const toSave = { ...normalizedProduct, updatedAt: now };

    if (index >= 0) {
      updated = [...products];
      updated[index] = toSave;
    } else {
      updated = [toSave, ...products];
    }
    this.set(STORAGE_KEYS.PRODUCTS, updated);
    return { ok: true, products: updated };
  }

  saveProduct(product: Product): Product[] {
    const result = this.trySaveProduct(product);
    if (result.ok) {
      return result.products;
    }
    return this.getProducts();
  }

  deleteProduct(productId: string): Product[] {
    const products = this.getProducts().filter((p) => p.id !== productId);
    this.set(STORAGE_KEYS.PRODUCTS, products);
    return products;
  }

  adjustStock(productId: string, quantityDelta: number): Product[] {
    const products = this.getProducts();
    const index = products.findIndex((p) => p.id === productId);
    if (index >= 0) {
      products[index] = {
        ...products[index],
        stockLevel: Math.max(0, products[index].stockLevel + quantityDelta),
        updatedAt: new Date().toISOString(),
      };
      this.set(STORAGE_KEYS.PRODUCTS, products);
    }
    return products;
  }

  // --- Customers & Credit Accounts ---
  getDeletedCustomerIds(): string[] {
    const raw = localStorage.getItem(STORAGE_KEYS.DELETED_CUSTOMER_IDS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  recordDeletedCustomerId(customerId: string): void {
    if (!customerId) return;
    const current = this.getDeletedCustomerIds();
    if (!current.includes(customerId)) {
      const updated = [...current, customerId];
      this.set(STORAGE_KEYS.DELETED_CUSTOMER_IDS, updated, false);
    }
  }

  clearDeletedCustomerId(customerId: string): void {
    if (!customerId) return;
    const current = this.getDeletedCustomerIds();
    if (current.includes(customerId)) {
      this.set(STORAGE_KEYS.DELETED_CUSTOMER_IDS, current.filter((id) => id !== customerId), false);
    }
  }

  getCustomers(): Customer[] {
    const raw = localStorage.getItem(STORAGE_KEYS.CUSTOMERS);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as Customer[];
        const deletedIds = new Set(this.getDeletedCustomerIds());
        return parsed.filter((c) => !deletedIds.has(c.id) && !c.id.startsWith('__system_'));
      } catch {
        return [];
      }
    }
    if (this.isCleanOrReset()) {
      return [];
    }
    const deletedIds = new Set(this.getDeletedCustomerIds());
    const initial = INITIAL_CUSTOMERS.filter((c) => !deletedIds.has(c.id) && !c.id.startsWith('__system_'));
    this.set(STORAGE_KEYS.CUSTOMERS, initial, false);
    return initial;
  }

  saveCustomer(customer: Customer): Customer[] {
    this.clearDeletedCustomerId(customer.id);
    const customers = this.getCustomers();
    const index = customers.findIndex((c) => c.id === customer.id);
    const customerToSave: Customer = {
      ...customer,
      updatedAt: new Date().toISOString(),
    };
    let updated: Customer[];
    if (index >= 0) {
      updated = [...customers];
      updated[index] = customerToSave;
    } else {
      updated = [customerToSave, ...customers];
    }
    this.set(STORAGE_KEYS.CUSTOMERS, updated);
    return updated;
  }

  deleteCustomer(customerId: string): Customer[] {
    const customers = this.getCustomers().filter((c) => c.id !== customerId);
    this.set(STORAGE_KEYS.CUSTOMERS, customers);
    this.recordDeletedCustomerId(customerId);
    return customers;
  }

  recordCreditPayment(
    payment: Omit<CreditPayment, 'id' | 'timestamp' | 'receiptNumber'> & { timestamp?: string }
  ): {
    payment: CreditPayment;
    customers: Customer[];
  } {
    const existingPayments = this.getCreditPayments();
    const prefix = payment.isExternal ? 'RCPT-EXT' : 'RCPT-PAY';
    const nextSeq = getNextSequenceNumber(
      existingPayments.map((p) => p.receiptNumber),
      `${prefix}-`
    );
    const receiptNumber = `${prefix}-${String(nextSeq).padStart(4, '0')}`;
    const newPayment: CreditPayment = {
      ...payment,
      id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: payment.timestamp || new Date().toISOString(),
      receiptNumber,
    };

    const payments = [newPayment, ...existingPayments];
    this.set(STORAGE_KEYS.PAYMENTS, payments, false);

    // Reduce customer's credit balance
    const customers = this.getCustomers();
    const custIndex = customers.findIndex((c) => c.id === payment.customerId);
    if (custIndex >= 0) {
      customers[custIndex] = {
        ...customers[custIndex],
        creditBalance: Math.max(0, customers[custIndex].creditBalance - payment.amount),
        updatedAt: new Date().toISOString(),
      };
      this.set(STORAGE_KEYS.CUSTOMERS, customers, false);
    }

    this.notifyChange();
    return { payment: newPayment, customers };
  }

  // Manually add or adjust customer credit balance
  adjustCustomerCredit(
    customerId: string,
    amountDelta: number,
    reason: string
  ): Customer[] {
    const customers = this.getCustomers();
    const custIndex = customers.findIndex((c) => c.id === customerId);
    if (custIndex >= 0) {
      const updatedBalance = Math.max(0, customers[custIndex].creditBalance + amountDelta);
      customers[custIndex] = {
        ...customers[custIndex],
        creditBalance: updatedBalance,
        updatedAt: new Date().toISOString(),
        notes: reason
          ? `${customers[custIndex].notes ? customers[custIndex].notes + ' • ' : ''}[Manual Credit Adjustment: ${amountDelta > 0 ? '+' : ''}${amountDelta} Br - ${reason}]`
          : customers[custIndex].notes,
      };
      this.set(STORAGE_KEYS.CUSTOMERS, customers);
    }
    return customers;
  }

  getCreditPayments(): CreditPayment[] {
    return this.get<CreditPayment[]>(STORAGE_KEYS.PAYMENTS, []);
  }

  // --- Sales & Invoicing ---
  getSales(): Sale[] {
    const raw = localStorage.getItem(STORAGE_KEYS.SALES);
    if (raw !== null) {
      try {
        return JSON.parse(raw) as Sale[];
      } catch {
        return [];
      }
    }
    if (this.isCleanOrReset()) {
      return [];
    }
    this.set(STORAGE_KEYS.SALES, INITIAL_SALES, false);
    return INITIAL_SALES;
  }

  recordSale(saleData: Omit<Sale, 'id' | 'invoiceNumber' | 'timestamp'>): Sale {
    const sales = this.getSales();
    const year = new Date().getFullYear();
    const invoicePrefix = `INV-${year}-`;
    const nextSeq = getNextSequenceNumber(
      sales.map((s) => s.invoiceNumber),
      invoicePrefix
    );
    const invoiceNumber = `${invoicePrefix}${String(nextSeq).padStart(4, '0')}`;
    const nowIso = new Date().toISOString();

    const newSale: Sale = {
      ...saleData,
      id: `sale-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      invoiceNumber,
      timestamp: nowIso,
    };

    // 1. Save Sale (batch notifications until stock and customer balances are also written)
    const updatedSales = [newSale, ...sales];
    this.set(STORAGE_KEYS.SALES, updatedSales, false);

    // 2. Deduct Inventory Stock
    const products = this.getProducts();
    let productsModified = false;
    newSale.items.forEach((item) => {
      let pIndex = products.findIndex((p) => p.id === item.productId);
      if (pIndex < 0 && item.sku) {
        const normalizedSku = item.sku.trim().toLowerCase();
        pIndex = products.findIndex(
          (p) => p.sku && p.sku.trim().toLowerCase() === normalizedSku
        );
      }
      if (pIndex >= 0) {
        const currentStock = Number(products[pIndex].stockLevel || 0);
        const soldQty = Number(item.quantity || 0);
        products[pIndex] = {
          ...products[pIndex],
          stockLevel: Math.max(0, currentStock - soldQty),
          updatedAt: nowIso,
        };
        productsModified = true;
      }
    });
    if (productsModified) {
      this.set(STORAGE_KEYS.PRODUCTS, products, false);
    }

    // 3. If Credit Sale, add debt to Customer Account
    if (newSale.paymentMethod === 'credit' && newSale.customerId) {
      const customers = this.getCustomers();
      const cIndex = customers.findIndex((c) => c.id === newSale.customerId);
      if (cIndex >= 0) {
        const remainingUnpaid = newSale.totalAmount - (newSale.paidAmount || 0);
        customers[cIndex] = {
          ...customers[cIndex],
          creditBalance: customers[cIndex].creditBalance + remainingUnpaid,
          totalPurchased: customers[cIndex].totalPurchased + newSale.totalAmount,
          updatedAt: nowIso,
        };
        this.set(STORAGE_KEYS.CUSTOMERS, customers, false);
      }
    } else if (newSale.customerId) {
      // Cash/card sale for existing customer
      const customers = this.getCustomers();
      const cIndex = customers.findIndex((c) => c.id === newSale.customerId);
      if (cIndex >= 0) {
        customers[cIndex] = {
          ...customers[cIndex],
          totalPurchased: customers[cIndex].totalPurchased + newSale.totalAmount,
          updatedAt: nowIso,
        };
        this.set(STORAGE_KEYS.CUSTOMERS, customers, false);
      }
    }

    this.notifyChange();
    return newSale;
  }

  // --- Sales Reversals & Returns ---
  returnSale(
    saleId: string,
    returnData: {
      reason: string;
      refundMethod?: PaymentMethod | 'credit_reversal' | 'store_credit';
      returnedBy?: string;
    }
  ): { success: boolean; sale?: Sale; error?: string } {
    const sales = this.getSales();
    const saleIndex = sales.findIndex((s) => s.id === saleId);
    if (saleIndex < 0) {
      return { success: false, error: 'Sale transaction not found.' };
    }

    const targetSale = sales[saleIndex];
    if (targetSale.isReturned) {
      return { success: false, error: 'This sale has already been returned / reversed.' };
    }

    const nowIso = new Date().toISOString();
    const refundMethod =
      returnData.refundMethod ||
      (targetSale.paymentMethod === 'credit' ? 'credit_reversal' : targetSale.paymentMethod);

    // 1. Mark sale as returned
    const updatedSale: Sale = {
      ...targetSale,
      isReturned: true,
      status: 'returned',
      returnedAt: nowIso,
      returnReason: returnData.reason || 'Customer Return',
      refundMethod,
      returnedBy: returnData.returnedBy || 'Store Staff',
    };

    sales[saleIndex] = updatedSale;
    this.set(STORAGE_KEYS.SALES, sales, false);

    // 2. Automatically increment product stock back into inventory
    const products = this.getProducts();
    let productsModified = false;
    targetSale.items.forEach((item) => {
      let pIndex = products.findIndex((p) => p.id === item.productId);
      if (pIndex < 0 && item.sku) {
        const normalizedSku = item.sku.trim().toLowerCase();
        pIndex = products.findIndex(
          (p) => p.sku && p.sku.trim().toLowerCase() === normalizedSku
        );
      }
      if (pIndex >= 0) {
        products[pIndex] = {
          ...products[pIndex],
          stockLevel: Number(products[pIndex].stockLevel || 0) + Number(item.quantity || 0),
          updatedAt: nowIso,
        };
        productsModified = true;
      }
    });
    if (productsModified) {
      this.set(STORAGE_KEYS.PRODUCTS, products, false);
    }

    // 3. Reverse customer debt if credit sale or adjust customer spend
    if (targetSale.customerId) {
      const customers = this.getCustomers();
      const cIndex = customers.findIndex((c) => c.id === targetSale.customerId);
      if (cIndex >= 0) {
        const cust = customers[cIndex];
        const newTotalPurchased = Math.max(0, cust.totalPurchased - targetSale.totalAmount);
        let newCreditBalance = cust.creditBalance;

        if (targetSale.paymentMethod === 'credit') {
          const unpaidOnThisSale = targetSale.totalAmount - (targetSale.paidAmount || 0);
          newCreditBalance = Math.max(0, cust.creditBalance - unpaidOnThisSale);
        }

        customers[cIndex] = {
          ...cust,
          creditBalance: newCreditBalance,
          totalPurchased: newTotalPurchased,
          updatedAt: nowIso,
          notes: cust.notes
            ? `${cust.notes} • [Return: Reversed ${targetSale.invoiceNumber}]`
            : `[Return: Reversed ${targetSale.invoiceNumber}]`,
        };
        this.set(STORAGE_KEYS.CUSTOMERS, customers, false);
      }
    }

    this.notifyChange();
    return { success: true, sale: updatedSale };
  }

  // --- Expenses ---
  getExpenses(): Expense[] {
    const raw = localStorage.getItem(STORAGE_KEYS.EXPENSES);
    if (raw !== null) {
      try {
        return JSON.parse(raw) as Expense[];
      } catch {
        return [];
      }
    }
    if (this.isCleanOrReset()) {
      return [];
    }
    this.set(STORAGE_KEYS.EXPENSES, INITIAL_EXPENSES, false);
    return INITIAL_EXPENSES;
  }

  saveExpense(expenseData: Omit<Expense, 'id' | 'createdAt'>): Expense[] {
    const expenses = this.getExpenses();
    const newExpense: Expense = {
      ...expenseData,
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    const updated = [newExpense, ...expenses];
    this.set(STORAGE_KEYS.EXPENSES, updated);
    return updated;
  }

  deleteExpense(expenseId: string): Expense[] {
    const expenses = this.getExpenses().filter((e) => e.id !== expenseId);
    this.set(STORAGE_KEYS.EXPENSES, expenses);
    return expenses;
  }

  // --- Daily Profit & Loss Calculations ---
  getDailyProfitLoss(dateStr: string): DailyProfitLossReport {
    // dateStr format: YYYY-MM-DD
    const allSales = this.getSales();
    const allExpenses = this.getExpenses();
    const allPayments = this.getCreditPayments();

    const daySales = allSales.filter((s) => s.timestamp.startsWith(dateStr));
    const activeDaySales = daySales.filter((s) => !s.isReturned);
    const returnedDaySales = daySales.filter((s) => s.isReturned);

    const dayExpenses = allExpenses.filter((e) => e.date === dateStr);
    const dayCreditPayments = allPayments.filter((p) => p.timestamp.startsWith(dateStr));

    const grossSales = activeDaySales.reduce((acc, s) => acc + s.totalAmount, 0);
    const taxCollected = activeDaySales.reduce((acc, s) => acc + s.taxAmount, 0);
    const netSales = grossSales - taxCollected;
    const cogs = activeDaySales.reduce((acc, s) => acc + s.totalCost, 0);
    const grossProfit = netSales - cogs;
    const grossMarginPercent = netSales > 0 ? (grossProfit / netSales) * 100 : 0;

    const totalExpenses = dayExpenses.reduce((acc, e) => acc + e.amount, 0);
    const netProfit = grossProfit - totalExpenses;
    const netMarginPercent = netSales > 0 ? (netProfit / netSales) * 100 : 0;

    const creditSalesTotal = activeDaySales
      .filter((s) => s.paymentMethod === 'credit')
      .reduce((acc, s) => acc + s.totalAmount, 0);

    const creditCollectedTotal = dayCreditPayments.reduce((acc, p) => acc + p.amount, 0);
    const returnsTotal = returnedDaySales.reduce((acc, s) => acc + s.totalAmount, 0);
    const returnedCount = returnedDaySales.length;

    return {
      date: dateStr,
      grossSales,
      taxCollected,
      netSales,
      cogs,
      grossProfit,
      grossMarginPercent,
      totalExpenses,
      netProfit,
      netMarginPercent,
      transactionCount: activeDaySales.length,
      creditSalesTotal,
      creditCollectedTotal,
      returnsTotal,
      returnedCount,
    };
  }

  // Range-based P&L Summary
  getRangeProfitLoss(startDateStr: string, endDateStr: string): {
    grossSales: number;
    taxCollected: number;
    netSales: number;
    cogs: number;
    grossProfit: number;
    grossMarginPercent: number;
    totalExpenses: number;
    netProfit: number;
    netMarginPercent: number;
    totalTransactions: number;
    returnsTotal: number;
    returnedCount: number;
    dailyBreakdown: DailyProfitLossReport[];
  } {
    const allSales = this.getSales();
    const allExpenses = this.getExpenses();

    const filteredSales = allSales.filter((s) => {
      const d = s.timestamp.slice(0, 10);
      return d >= startDateStr && d <= endDateStr;
    });

    const activeSales = filteredSales.filter((s) => !s.isReturned);
    const returnedSales = filteredSales.filter((s) => s.isReturned);

    const filteredExpenses = allExpenses.filter((e) => {
      return e.date >= startDateStr && e.date <= endDateStr;
    });

    const grossSales = activeSales.reduce((acc, s) => acc + s.totalAmount, 0);
    const taxCollected = activeSales.reduce((acc, s) => acc + s.taxAmount, 0);
    const netSales = grossSales - taxCollected;
    const cogs = activeSales.reduce((acc, s) => acc + s.totalCost, 0);
    const grossProfit = netSales - cogs;
    const grossMarginPercent = netSales > 0 ? (grossProfit / netSales) * 100 : 0;

    const totalExpenses = filteredExpenses.reduce((acc, e) => acc + e.amount, 0);
    const netProfit = grossProfit - totalExpenses;
    const netMarginPercent = netSales > 0 ? (netProfit / netSales) * 100 : 0;
    const returnsTotal = returnedSales.reduce((acc, s) => acc + s.totalAmount, 0);
    const returnedCount = returnedSales.length;

    // Collect all unique dates in the range
    const datesSet = new Set<string>();
    filteredSales.forEach((s) => datesSet.add(s.timestamp.slice(0, 10)));
    filteredExpenses.forEach((e) => datesSet.add(e.date));

    // Sort dates descending
    const sortedDates = Array.from(datesSet).sort().reverse();
    const dailyBreakdown = sortedDates.map((date) => this.getDailyProfitLoss(date));

    return {
      grossSales,
      taxCollected,
      netSales,
      cogs,
      grossProfit,
      grossMarginPercent,
      totalExpenses,
      netProfit,
      netMarginPercent,
      totalTransactions: activeSales.length,
      returnsTotal,
      returnedCount,
      dailyBreakdown,
    };
  }

  // --- Full Cross-Device Export & Import ---
  exportBackup(): string {
    const payload = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      storeName: 'Sappy Stationary',
      config: this.getStoreConfig(),
      products: this.getProducts(),
      customers: this.getCustomers(),
      sales: this.getSales(),
      creditPayments: this.getCreditPayments(),
      expenses: this.getExpenses(),
      users: this.getUsers(),
    };
    return JSON.stringify(payload, null, 2);
  }

  importBackup(jsonString: string): boolean {
    try {
      const data = JSON.parse(jsonString);
      if (data.products && Array.isArray(data.products)) {
        this.set(STORAGE_KEYS.PRODUCTS, data.products);
      }
      if (data.customers && Array.isArray(data.customers)) {
        this.set(STORAGE_KEYS.CUSTOMERS, data.customers);
      }
      if (data.sales && Array.isArray(data.sales)) {
        this.set(STORAGE_KEYS.SALES, data.sales);
      }
      if (data.creditPayments && Array.isArray(data.creditPayments)) {
        this.set(STORAGE_KEYS.PAYMENTS, data.creditPayments);
      }
      if (data.expenses && Array.isArray(data.expenses)) {
        this.set(STORAGE_KEYS.EXPENSES, data.expenses);
      }
      if (data.config) {
        this.set(STORAGE_KEYS.CONFIG, data.config);
      }
      if (data.users && Array.isArray(data.users)) {
        this.set(STORAGE_KEYS.USERS, data.users);
      }
      return true;
    } catch (e) {
      console.error('Import failed:', e);
      return false;
    }
  }

  // --- Reset Operations ---
  yearlyReset(year: number, options: { resetCustomerBalances?: boolean } = {}): {
    clearedSalesCount: number;
    clearedExpensesCount: number;
    clearedPaymentsCount: number;
  } {
    const yearStr = year.toString();
    const allSales = this.getSales();
    const allExpenses = this.getExpenses();
    const allPayments = this.getCreditPayments();

    const remainingSales = allSales.filter((s) => !s.timestamp.startsWith(yearStr));
    const remainingExpenses = allExpenses.filter((e) => !e.date.startsWith(yearStr));
    const remainingPayments = allPayments.filter((p) => !p.timestamp.startsWith(yearStr));

    const clearedSalesCount = allSales.length - remainingSales.length;
    const clearedExpensesCount = allExpenses.length - remainingExpenses.length;
    const clearedPaymentsCount = allPayments.length - remainingPayments.length;

    this.set(STORAGE_KEYS.SALES, remainingSales);
    this.set(STORAGE_KEYS.EXPENSES, remainingExpenses);
    this.set(STORAGE_KEYS.PAYMENTS, remainingPayments);

    // If requested, zero-out customer credit balances
    if (options.resetCustomerBalances) {
      const customers = this.getCustomers().map((c) => ({
        ...c,
        creditBalance: 0,
        updatedAt: new Date().toISOString(),
      }));
      this.set(STORAGE_KEYS.CUSTOMERS, customers);
    }

    return {
      clearedSalesCount,
      clearedExpensesCount,
      clearedPaymentsCount,
    };
  }

  resetTransactionsOnly(): {
    clearedSalesCount: number;
    clearedExpensesCount: number;
  } {
    const salesCount = this.getSales().length;
    const expCount = this.getExpenses().length;

    this.set(STORAGE_KEYS.SALES, []);
    this.set(STORAGE_KEYS.EXPENSES, []);
    this.set(STORAGE_KEYS.PAYMENTS, []);

    // Also zero out customer balances
    const customers = this.getCustomers().map((c) => ({
      ...c,
      creditBalance: 0,
      updatedAt: new Date().toISOString(),
    }));
    this.set(STORAGE_KEYS.CUSTOMERS, customers);

    return { clearedSalesCount: salesCount, clearedExpensesCount: expCount };
  }

  resetEverything(notify = true): void {
    localStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
    this.set(STORAGE_KEYS.PRODUCTS, [], false);
    this.set(STORAGE_KEYS.CUSTOMERS, [], false);
    this.set(STORAGE_KEYS.SALES, [], false);
    this.set(STORAGE_KEYS.EXPENSES, [], false);
    this.set(STORAGE_KEYS.PAYMENTS, [], false);
    this.set(STORAGE_KEYS.USERS, [], false);
    this.setCurrentUser(null);
    localStorage.removeItem(STORAGE_KEYS.CONFIG);
    localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    try {
      sessionStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    } catch {}
    localStorage.removeItem(STORAGE_KEYS.DELETED_USER_IDS);
    localStorage.removeItem(STORAGE_KEYS.DELETED_CUSTOMER_IDS);
    localStorage.removeItem(STORAGE_KEYS.WELCOMED_USER_IDS);
    localStorage.removeItem('sappy_reorder_threshold_mode');
    localStorage.removeItem('sappy_reorder_threshold_val');
    localStorage.removeItem('sappy_invoice_qr_mode');
    localStorage.removeItem('sappy_preferred_camera_id');
    localStorage.removeItem('sappy_pos_sound_muted');
    localStorage.removeItem('sappy_pos_last_reset_ack');
    if (notify) {
      this.notifyChange();
    }
  }

  // --- User Authentication & Session Management ---
  hasUsers(): boolean {
    return this.getUsers().length > 0;
  }

  getUsers(): AppUser[] {
    const raw = localStorage.getItem(STORAGE_KEYS.USERS);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as AppUser[];
        if (Array.isArray(parsed)) {
          // If explicitly empty (e.g. wiped after Reset Everything), strictly return empty list
          if (parsed.length === 0) {
            return [];
          }
          // Filter out the three unknown mock users: Abebe, Bethelhem, and Dawit
          const filtered = parsed.filter((u) => {
            const email = (u?.email || '').toLowerCase().trim();
            return (
              email !== 'owner@sappystationery.et' &&
              email !== 'cashier@sappystationery.et' &&
              email !== 'manager@sappystationery.et'
            );
          });

          if (filtered.length !== parsed.length) {
            this.set(STORAGE_KEYS.USERS, filtered, false);
          }
          return filtered;
        }
      } catch {
        return [];
      }
    }
    // If store has been initialized or reset, keep empty clean slate — NEVER resurrect default owners
    if (this.isCleanOrReset()) {
      return [];
    }
    this.set(STORAGE_KEYS.USERS, DEFAULT_INITIAL_USERS, false);
    return DEFAULT_INITIAL_USERS;
  }

  getCurrentUser(): AppUser | null {
    if (typeof window === 'undefined') return null;
    // Wipe any legacy localStorage auto-login if present
    try {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    } catch {}

    // Strictly check active tab sessionStorage
    try {
      const raw = sessionStorage.getItem(STORAGE_KEYS.CURRENT_USER);
      if (!raw || raw === 'null' || raw === 'logged_out') {
        return null;
      }
      const user = JSON.parse(raw) as AppUser;
      const users = this.getUsers();
      const match = users.find((u) => u.id === user.id || u.email.toLowerCase() === user.email.toLowerCase());
      return match || null;
    } catch {
      return null;
    }
  }

  setCurrentUser(user: AppUser | null): void {
    if (typeof window === 'undefined') return;
    try {
      // Clear legacy localStorage
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);

      if (user === null) {
        sessionStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
      } else {
        user.lastLoginAt = new Date().toISOString();
        sessionStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user));
      }
    } catch (e) {
      console.warn('Session write error:', e);
    }
  }

  // --- First-Login Welcome Animation Tracking ---
  hasUserCompletedWelcome(userId: string): boolean {
    if (typeof window === 'undefined' || !userId) return true;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WELCOMED_USER_IDS);
      if (!raw) return false;
      const ids = JSON.parse(raw) as string[];
      return ids.includes(userId);
    } catch {
      return false;
    }
  }

  setUserCompletedWelcome(userId: string): void {
    if (typeof window === 'undefined' || !userId) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WELCOMED_USER_IDS);
      const ids: string[] = raw ? JSON.parse(raw) : [];
      if (!ids.includes(userId)) {
        ids.push(userId);
        localStorage.setItem(STORAGE_KEYS.WELCOMED_USER_IDS, JSON.stringify(ids));
      }
    } catch (e) {
      console.warn('Failed to save welcomed user status:', e);
    }
  }

  resetUserWelcome(userId: string): void {
    if (typeof window === 'undefined' || !userId) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WELCOMED_USER_IDS);
      if (!raw) return;
      const ids: string[] = JSON.parse(raw);
      const updated = ids.filter((id) => id !== userId);
      localStorage.setItem(STORAGE_KEYS.WELCOMED_USER_IDS, JSON.stringify(updated));
    } catch {}
  }

  registerUser(userData: Omit<AppUser, 'id' | 'createdAt'>): AppUser {
    const users = this.getUsers();
    const now = new Date().toISOString();
    const cleanPassword =
      typeof userData.password === 'string' && userData.password.trim().length > 0
        ? userData.password.trim()
        : undefined;
    const existing = users.find((u) => u.email.toLowerCase() === userData.email.toLowerCase());
    if (existing) {
      // Update existing
      const updated: AppUser = {
        ...existing,
        ...userData,
        password: cleanPassword || existing.password,
        status: userData.status || existing.status || 'active',
        updatedAt: now,
        lastLoginAt: now,
      };
      const list = users.map((u) => (u.id === existing.id ? updated : u));
      this.set(STORAGE_KEYS.USERS, list);
      this.setCurrentUser(updated);
      return updated;
    }

    const newUser: AppUser = {
      ...userData,
      password: cleanPassword,
      id: `usr-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      status: userData.status || 'active',
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };

    const updatedList = [newUser, ...users];
    this.set(STORAGE_KEYS.USERS, updatedList);
    this.setCurrentUser(newUser);
    return newUser;
  }

  getDeletedUserIds(): string[] {
    const raw = localStorage.getItem(STORAGE_KEYS.DELETED_USER_IDS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  recordDeletedUserId(userId: string): void {
    if (!userId) return;
    const current = this.getDeletedUserIds();
    if (!current.includes(userId)) {
      const updated = [...current, userId];
      this.set(STORAGE_KEYS.DELETED_USER_IDS, updated);
    }
  }

  clearDeletedUserId(userId: string): void {
    if (!userId) return;
    const current = this.getDeletedUserIds();
    if (current.includes(userId)) {
      this.set(STORAGE_KEYS.DELETED_USER_IDS, current.filter((id) => id !== userId));
    }
  }

  saveUser(user: AppUser): AppUser[] {
    const users = this.getUsers();
    const index = users.findIndex((u) => u.id === user.id);
    let updated: AppUser[];

    const sanitizedUser: AppUser = {
      ...user,
      status: user.status || 'active',
      updatedAt: new Date().toISOString(),
    };

    this.clearDeletedUserId(user.id);

    if (index >= 0) {
      updated = [...users];
      updated[index] = sanitizedUser;
    } else {
      updated = [sanitizedUser, ...users];
    }

    this.set(STORAGE_KEYS.USERS, updated);

    // If current session user is being edited, sync current user
    const current = this.getCurrentUser();
    if (current && current.id === sanitizedUser.id) {
      this.setCurrentUser({ ...current, ...sanitizedUser });
    }

    return updated;
  }

  deleteUser(userId: string): { success: boolean; error?: string; users: AppUser[] } {
    const users = this.getUsers();
    const target = users.find((u) => u.id === userId);
    if (!target) {
      return { success: false, error: 'User account not found', users };
    }

    // Safeguard: Check if this is the only owner
    if (target.role === 'owner') {
      const ownerCount = users.filter((u) => u.role === 'owner').length;
      if (ownerCount <= 1) {
        return {
          success: false,
          error: 'Cannot delete the only remaining Store Owner. Sappy POS requires at least one active Owner account.',
          users,
        };
      }
    }

    // Safeguard: Cannot delete self
    const current = this.getCurrentUser();
    if (current && current.id === userId) {
      return {
        success: false,
        error: 'You cannot delete your own currently active staff account.',
        users,
      };
    }

    const updated = users.filter((u) => u.id !== userId);
    this.set(STORAGE_KEYS.USERS, updated);
    this.recordDeletedUserId(userId);
    return { success: true, users: updated };
  }

  updateUserStatus(userId: string, status: 'active' | 'suspended'): AppUser[] {
    const users = this.getUsers();
    const now = new Date().toISOString();
    const updated = users.map((u) => (u.id === userId ? { ...u, status, updatedAt: now } : u));
    this.set(STORAGE_KEYS.USERS, updated);

    const current = this.getCurrentUser();
    if (current && current.id === userId) {
      this.setCurrentUser({ ...current, status, updatedAt: now });
    }

    return updated;
  }

  setUserPin(userId: string, pin: string): AppUser[] {
    const users = this.getUsers();
    const cleanPin = pin.trim();
    const now = new Date().toISOString();
    const updated = users.map((u) => (u.id === userId ? { ...u, pinCode: cleanPin || undefined, updatedAt: now } : u));
    this.set(STORAGE_KEYS.USERS, updated);

    const current = this.getCurrentUser();
    if (current && current.id === userId) {
      this.setCurrentUser({ ...current, pinCode: cleanPin || undefined, updatedAt: now });
    }

    return updated;
  }

  verifyUserLoginCredential(user: AppUser, entered: string): boolean {
    const raw = typeof entered === 'string' ? entered : '';
    const clean = raw.trim();
    if (!clean || !user) return false;

    // 1. User's 4-digit PIN (if set)
    if (user.pinCode && user.pinCode.trim() === clean) {
      return true;
    }

    // 2. User's personal Password (PW)
    if (user.password) {
      return (
        user.password === raw ||
        user.password === clean ||
        user.password.trim() === clean
      );
    }

    // 3. Legacy fallback before user sets a personal PW: current Store Master Passcode
    return this.verifyMasterPasscode(clean);
  }

  updateUserCredentials(
    userId: string,
    options: {
      currentCredential?: string;
      newPassword?: string;
      clearPassword?: boolean;
      newPin?: string;
      clearPin?: boolean;
      actingUser?: AppUser | null;
    }
  ): { success: boolean; error?: string; user?: AppUser } {
    const users = this.getUsers();
    const target = users.find((u) => u.id === userId);
    if (!target) {
      return { success: false, error: 'User account not found.' };
    }

    const actingUser = options.actingUser ?? this.getCurrentUser();
    const isSelf = actingUser?.id === target.id;
    const isOwnerActing = actingUser?.role === 'owner';

    if (!isSelf && !isOwnerActing) {
      return {
        success: false,
        error: 'Permission denied. Only Store Owners can modify another staff member’s password or PIN.',
      };
    }

    // Verify authorization credential
    const enteredAuth = (options.currentCredential || '').trim();
    if (!enteredAuth) {
      return {
        success: false,
        error: isSelf
          ? 'Please enter your current Password or 4-digit PIN to authorize changes.'
          : 'Please enter your Owner Password, Owner PIN, or Master Passcode to authorize changes.',
      };
    }

    const isSelfValid = isSelf && this.verifyUserLoginCredential(target, enteredAuth);
    const isOwnerAuthValid =
      isOwnerActing &&
      actingUser &&
      (this.verifyMasterPasscode(enteredAuth) || this.verifyUserLoginCredential(actingUser, enteredAuth));

    if (!isSelfValid && !isOwnerAuthValid) {
      return {
        success: false,
        error: isSelf
          ? 'Current Password / PIN is incorrect.'
          : 'Owner authorization credential or Master Passcode is incorrect.',
      };
    }

    const wantPasswordChange = Boolean(options.clearPassword || (options.newPassword !== undefined && options.newPassword.trim().length > 0));
    const wantPinChange = Boolean(options.clearPin || (options.newPin !== undefined && options.newPin.trim().length > 0));

    if (!wantPasswordChange && !wantPinChange) {
      return { success: false, error: 'Please provide a new Password or a new 4-digit PIN to update.' };
    }

    let nextPassword = target.password;
    if (options.clearPassword) {
      nextPassword = undefined;
    } else if (options.newPassword && options.newPassword.trim().length > 0) {
      const cleanPw = options.newPassword.trim();
      if (cleanPw.length < 6) {
        return { success: false, error: 'New Password must be at least 6 characters long.' };
      }
      nextPassword = cleanPw;
    }

    let nextPin = target.pinCode;
    if (options.clearPin) {
      nextPin = undefined;
    } else if (options.newPin && options.newPin.trim().length > 0) {
      const cleanPin = options.newPin.trim();
      if (!/^\d{4}$/.test(cleanPin)) {
        return { success: false, error: 'Quick Terminal PIN must be exactly 4 numeric digits.' };
      }
      // Prevent accidental collision with a different active user who already claimed this custom PIN
      if (cleanPin !== target.pinCode) {
        const collision = users.find(
          (u) => u.id !== target.id && u.status !== 'suspended' && u.pinCode === cleanPin && cleanPin !== '1313'
        );
        if (collision) {
          return {
            success: false,
            error: `PIN "${cleanPin}" is already in use by ${collision.fullName}. Please choose a unique 4-digit PIN.`,
          };
        }
      }
      nextPin = cleanPin;
    }

    const now = new Date().toISOString();
    const updatedUser: AppUser = {
      ...target,
      password: nextPassword,
      pinCode: nextPin,
      updatedAt: now,
    };

    const updatedList = users.map((u) => (u.id === target.id ? updatedUser : u));
    this.set(STORAGE_KEYS.USERS, updatedList);

    const current = this.getCurrentUser();
    if (current && current.id === updatedUser.id) {
      this.setCurrentUser({ ...current, ...updatedUser });
    }

    return { success: true, user: updatedUser };
  }

  verifyUserPin(pin: string): AppUser | null {
    if (!pin) return null;
    const cleanPin = pin.trim();
    const users = this.getUsers();
    return users.find((u) => u.pinCode === cleanPin && u.status !== 'suspended') || null;
  }

  findUserByEmail(email: string): AppUser | null {
    const users = this.getUsers();
    return users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase()) || null;
  }


  // --- Cross-Device Cloud Synchronization Helpers ---
  getAllData() {
    return {
      products: this.getProducts(),
      customers: this.getCustomers(),
      sales: this.getSales(),
      expenses: this.getExpenses(),
      creditPayments: this.getCreditPayments(),
      config: this.getStoreConfig(),
      users: this.getUsers(),
      deletedUserIds: this.getDeletedUserIds(),
      deletedCustomerIds: this.getDeletedCustomerIds(),
    };
  }

  mergeUserArrays(localList: AppUser[], incomingList: AppUser[]): AppUser[] {
    const deletedIds = new Set(this.getDeletedUserIds());
    const userMap = new Map<string, AppUser>();

    const getKey = (u: AppUser) => (u.email ? u.email.toLowerCase().trim() : u.id);

    // 1. Seed with local users (ignoring deleted)
    for (const u of localList) {
      if (!deletedIds.has(u.id)) {
        userMap.set(getKey(u), u);
      }
    }

    // 2. Merge with incoming remote users
    for (const inc of incomingList) {
      if (deletedIds.has(inc.id)) continue;
      const key = getKey(inc);
      const existing = userMap.get(key);
      if (!existing) {
        userMap.set(key, inc);
      } else {
        const existingTime = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
        const incomingTime = inc.updatedAt ? new Date(inc.updatedAt).getTime() : 0;
        if (incomingTime > existingTime) {
          userMap.set(key, {
            ...existing,
            ...inc,
            pinCode: inc.pinCode !== undefined ? inc.pinCode : existing.pinCode,
            password: inc.password !== undefined ? inc.password : existing.password,
          });
        } else if (incomingTime === existingTime) {
          userMap.set(key, {
            ...existing,
            ...inc,
            pinCode: inc.pinCode || existing.pinCode,
            password: inc.password !== undefined ? inc.password : existing.password,
          });
        } else {
          userMap.set(key, {
            ...inc,
            ...existing,
            pinCode: existing.pinCode,
            password: existing.password !== undefined ? existing.password : inc.password,
          });
        }
      }
    }

    // 3. Purge mock demo accounts without ever resurrecting default owners after sync/reset
    return Array.from(userMap.values()).filter((u) => {
      const email = (u?.email || '').toLowerCase().trim();
      return (
        email !== 'owner@sappystationery.et' &&
        email !== 'cashier@sappystationery.et' &&
        email !== 'manager@sappystationery.et'
      );
    });
  }

  mergeProductArrays(
    localList: Product[],
    incomingList: Product[],
    minLocalTimeMs = 0,
    canonicalRemote = false
  ): Product[] {
    const parseTime = (iso?: string) => {
      if (!iso) return 0;
      const t = new Date(iso).getTime();
      return Number.isNaN(t) ? 0 : t;
    };

    if (canonicalRemote) {
      const localMap = new Map(localList.map((p) => [p.id, p]));
      const mergedMap = new Map<string, Product>();

      for (const rp of incomingList) {
        const lp = localMap.get(rp.id);
        if (!lp) {
          mergedMap.set(rp.id, rp);
        } else {
          const localTime = parseTime(lp.updatedAt);
          const remoteTime = parseTime(rp.updatedAt);
          if ((minLocalTimeMs > 0 && localTime >= minLocalTimeMs) || localTime > remoteTime) {
            mergedMap.set(rp.id, lp);
          } else {
            mergedMap.set(rp.id, rp);
          }
        }
      }

      // Preserve brand new local products created during an in-flight sync
      for (const lp of localList) {
        if (!mergedMap.has(lp.id)) {
          const localTime = parseTime(lp.updatedAt);
          if (minLocalTimeMs > 0 && localTime >= minLocalTimeMs) {
            mergedMap.set(lp.id, lp);
          }
        }
      }

      return Array.from(mergedMap.values());
    }

    // Additive bi-directional merge (e.g. Supabase sync): preserve newer local edits & sales deductions
    const mergedMap = new Map(localList.map((p) => [p.id, p]));
    for (const rp of incomingList) {
      const lp = mergedMap.get(rp.id);
      if (!lp) {
        mergedMap.set(rp.id, rp);
      } else {
        const localTime = parseTime(lp.updatedAt);
        const remoteTime = parseTime(rp.updatedAt);
        if (minLocalTimeMs > 0 && localTime >= minLocalTimeMs) {
          continue;
        }
        if (remoteTime > localTime) {
          mergedMap.set(rp.id, rp);
        }
      }
    }
    return Array.from(mergedMap.values());
  }

  mergeProductsFromRemote(remoteProducts: Product[], minLocalTimeMs = 0): Product[] {
    const merged = this.mergeProductArrays(
      this.getProducts(),
      remoteProducts,
      minLocalTimeMs,
      false
    );
    this.set(STORAGE_KEYS.PRODUCTS, merged, false);
    return merged;
  }

  mergeCustomerArrays(
    localList: Customer[],
    incomingList: Customer[],
    minLocalTimeMs = 0,
    canonicalRemote = false
  ): Customer[] {
    const localDeleted = new Set(this.getDeletedCustomerIds());
    const parseTime = (iso?: string) => {
      if (!iso) return 0;
      const t = new Date(iso).getTime();
      return Number.isNaN(t) ? 0 : t;
    };

    const filteredIncoming = incomingList.filter(
      (c) => !localDeleted.has(c.id) && !c.id.startsWith('__system_')
    );
    const localMap = new Map(
      localList
        .filter((c) => !localDeleted.has(c.id) && !c.id.startsWith('__system_'))
        .map((c) => [c.id, c])
    );

    if (canonicalRemote) {
      const mergedMap = new Map<string, Customer>();
      for (const rc of filteredIncoming) {
        const lc = localMap.get(rc.id);
        if (!lc) {
          mergedMap.set(rc.id, rc);
        } else {
          const localTime = parseTime(lc.updatedAt);
          const remoteTime = parseTime(rc.updatedAt);
          if ((minLocalTimeMs > 0 && localTime >= minLocalTimeMs) || localTime > remoteTime) {
            mergedMap.set(rc.id, lc);
          } else {
            mergedMap.set(rc.id, rc);
          }
        }
      }
      for (const lc of localMap.values()) {
        if (!mergedMap.has(lc.id)) {
          const localTime = parseTime(lc.updatedAt);
          if (minLocalTimeMs > 0 && localTime >= minLocalTimeMs) {
            mergedMap.set(lc.id, lc);
          }
        }
      }
      return Array.from(mergedMap.values());
    }

    const mergedMap = new Map(localMap);
    for (const rc of filteredIncoming) {
      const lc = mergedMap.get(rc.id);
      if (!lc) {
        mergedMap.set(rc.id, rc);
      } else {
        const localTime = parseTime(lc.updatedAt);
        const remoteTime = parseTime(rc.updatedAt);
        if (minLocalTimeMs > 0 && localTime >= minLocalTimeMs) {
          continue;
        }
        if (remoteTime > localTime) {
          mergedMap.set(rc.id, rc);
        }
      }
    }
    return Array.from(mergedMap.values());
  }

  mergeCustomersFromRemote(remoteCustomers: Customer[], minLocalTimeMs = 0): Customer[] {
    const merged = this.mergeCustomerArrays(
      this.getCustomers(),
      remoteCustomers,
      minLocalTimeMs,
      false
    );
    this.set(STORAGE_KEYS.CUSTOMERS, merged, false);
    return merged;
  }

  hydrateFromServer(
    state: {
      products?: Product[];
      customers?: Customer[];
      sales?: Sale[];
      expenses?: Expense[];
      creditPayments?: CreditPayment[];
      config?: StoreConfig | null;
      users?: AppUser[];
      deletedUserIds?: string[];
      deletedCustomerIds?: string[];
      isReset?: boolean;
      initialized?: boolean;
      resetEpoch?: number;
    },
    minLocalTimeMs = 0
  ): void {
    if (state.isReset) {
      this.resetEverything(false);
      return;
    }

    // Mark local store initialized BEFORE reading getters so a fresh browser tab
    // never seeds DEFAULT_INITIAL_USERS or INITIAL_PRODUCTS prior to merging server state.
    if (
      state.initialized ||
      (state.resetEpoch && state.resetEpoch > 0) ||
      Array.isArray(state.users) ||
      Array.isArray(state.products)
    ) {
      try {
        localStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
      } catch {}
    }

    const parseTime = (iso?: string) => {
      if (!iso) return 0;
      const t = new Date(iso).getTime();
      return Number.isNaN(t) ? 0 : t;
    };

    if (state.products && Array.isArray(state.products)) {
      const mergedProducts = this.mergeProductArrays(
        this.getProducts(),
        state.products,
        minLocalTimeMs,
        true
      );
      this.set(STORAGE_KEYS.PRODUCTS, mergedProducts, false);
    }
    if (state.customers && Array.isArray(state.customers)) {
      const mergedCustomers = this.mergeCustomerArrays(
        this.getCustomers(),
        state.customers,
        minLocalTimeMs,
        true
      );
      this.set(STORAGE_KEYS.CUSTOMERS, mergedCustomers, false);
    }
    if (state.sales && Array.isArray(state.sales)) {
      const localSales = this.getSales();
      const salesMap = new Map(state.sales.map((s) => [s.id, s]));
      for (const ls of localSales) {
        const rs = salesMap.get(ls.id);
        if (!rs) {
          if (minLocalTimeMs > 0 && parseTime(ls.timestamp) >= minLocalTimeMs) {
            salesMap.set(ls.id, ls);
          }
        } else if (ls.isReturned && !rs.isReturned) {
          salesMap.set(ls.id, ls);
        }
      }
      const mergedSales = Array.from(salesMap.values()).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
      this.set(STORAGE_KEYS.SALES, mergedSales, false);
    }
    if (state.expenses && Array.isArray(state.expenses)) {
      const localExpenses = this.getExpenses();
      const expMap = new Map(state.expenses.map((e) => [e.id, e]));
      for (const le of localExpenses) {
        if (!expMap.has(le.id) && minLocalTimeMs > 0 && parseTime(le.createdAt) >= minLocalTimeMs) {
          expMap.set(le.id, le);
        }
      }
      this.set(STORAGE_KEYS.EXPENSES, Array.from(expMap.values()), false);
    }
    if (state.creditPayments && Array.isArray(state.creditPayments)) {
      const localPayments = this.getCreditPayments();
      const payMap = new Map(state.creditPayments.map((p) => [p.id, p]));
      for (const lp of localPayments) {
        if (!payMap.has(lp.id) && minLocalTimeMs > 0 && parseTime(lp.timestamp) >= minLocalTimeMs) {
          payMap.set(lp.id, lp);
        }
      }
      this.set(STORAGE_KEYS.PAYMENTS, Array.from(payMap.values()), false);
    }
    if (state.config === null) {
      try {
        localStorage.removeItem(STORAGE_KEYS.CONFIG);
      } catch {}
    } else if (state.config && typeof state.config === 'object') {
      const currentConfig = this.getStoreConfig();
      const mergedConfig: StoreConfig = {
        ...INITIAL_STORE_CONFIG,
        ...currentConfig,
        ...state.config,
        storeName: state.config.storeName || currentConfig.storeName || INITIAL_STORE_CONFIG.storeName,
        currencySymbol: state.config.currencySymbol || currentConfig.currencySymbol || INITIAL_STORE_CONFIG.currencySymbol,
        currencyCode: state.config.currencyCode || currentConfig.currencyCode || INITIAL_STORE_CONFIG.currencyCode,
        taxId: state.config.taxId ?? currentConfig.taxId ?? INITIAL_STORE_CONFIG.taxId,
        defaultTaxRate: state.config.defaultTaxRate ?? currentConfig.defaultTaxRate ?? INITIAL_STORE_CONFIG.defaultTaxRate,
        masterPasscode: state.config.masterPasscode || currentConfig.masterPasscode || DEFAULT_MASTER_PASSCODE,
      };
      this.set(STORAGE_KEYS.CONFIG, mergedConfig, false);
      if (mergedConfig.supabaseUrl && mergedConfig.supabaseAnonKey) {
        try {
          const creds = getSupabaseCredentials();
          if (
            creds.url !== mergedConfig.supabaseUrl ||
            creds.anonKey !== mergedConfig.supabaseAnonKey ||
            !isSupabaseConfigured()
          ) {
            configureSupabase(mergedConfig.supabaseUrl, mergedConfig.supabaseAnonKey);
          }
        } catch (e) {
          console.warn('Auto-configuring Supabase from server state failed:', e);
        }
      }
    }
    if (state.users && Array.isArray(state.users)) {
      if (state.users.length === 0 && minLocalTimeMs === 0) {
        this.set(STORAGE_KEYS.USERS, [], false);
        this.setCurrentUser(null);
      } else {
        const localUsers = this.getUsers();
        const merged = this.mergeUserArrays(localUsers, state.users);
        this.set(STORAGE_KEYS.USERS, merged, false);
      }
    }
  }
}

export const storageService = new StorageService();
