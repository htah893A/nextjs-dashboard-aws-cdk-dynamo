import {
  CustomerField,
  CustomersTableType,
  InvoiceForm,
  InvoicesTable,
  LatestInvoiceRaw,
  Revenue,
} from '@dashboard-app/types';
import { formatCurrency } from './utils';
import { apiFetch } from './api-client';

export async function fetchRevenue() {
  try {
    return await apiFetch<Revenue[]>('/revenue');
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch revenue data.');
  }
}

export async function fetchLatestInvoices() {
  try {
    const data = await apiFetch<LatestInvoiceRaw[]>(
      '/dashboard/latest-invoices',
    );
    return data.map((invoice) => ({
      ...invoice,
      amount: formatCurrency(invoice.amount),
    }));
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch the latest invoices.');
  }
}

export async function fetchCardData() {
  try {
    const data = await apiFetch<{
      numberOfCustomers: number;
      numberOfInvoices: number;
      totalPaidInvoices: number;
      totalPendingInvoices: number;
    }>('/dashboard/card-data');

    return {
      numberOfCustomers: data.numberOfCustomers,
      numberOfInvoices: data.numberOfInvoices,
      totalPaidInvoices: formatCurrency(data.totalPaidInvoices),
      totalPendingInvoices: formatCurrency(data.totalPendingInvoices),
    };
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch card data.');
  }
}

export async function fetchFilteredInvoices(
  query: string,
  currentPage: number,
) {
  try {
    return await apiFetch<InvoicesTable[]>(
      `/dashboard/filtered-invoices?query=${encodeURIComponent(query)}&page=${currentPage}`,
    );
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch invoices.');
  }
}

export async function fetchInvoicesPages(query: string) {
  try {
    const data = await apiFetch<{ totalPages: number }>(
      `/dashboard/invoices-pages?query=${encodeURIComponent(query)}`,
    );
    return data.totalPages;
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch total number of invoices.');
  }
}

export async function fetchInvoiceById(id: string) {
  try {
    const data = await apiFetch<InvoiceForm>(`/invoices/${id}`);
    return {
      ...data,
      amount: data.amount / 100,
    };
  } catch (error: any) {
    if (error.message?.includes('404')) {
      return null;
    }
    console.error('API Error:', error);
    throw new Error('Failed to fetch invoice.');
  }
}

export async function fetchCustomers() {
  try {
    return await apiFetch<CustomerField[]>('/customers');
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch all customers.');
  }
}

export async function fetchFilteredCustomers(query: string) {
  try {
    const data = await apiFetch<CustomersTableType[]>(
      `/dashboard/filtered-customers?query=${encodeURIComponent(query)}`,
    );
    return data.map((customer) => ({
      ...customer,
      total_pending: formatCurrency(customer.total_pending),
      total_paid: formatCurrency(customer.total_paid),
    }));
  } catch (error) {
    console.error('API Error:', error);
    throw new Error('Failed to fetch customer table.');
  }
}
