import {
  CustomerField,
  CustomersTableType,
  InvoiceForm,
  InvoicesTable,
  LatestInvoiceRaw,
  Revenue,
} from '@dashboard-app/types';
import { formatCurrency } from './utils';
import { lambdaInvoke } from './lambda-client';
import { isRedirectError } from 'next/dist/client/components/redirect-error';

// Lambda function names — set via env vars from CDK outputs
const FN = {
  revenue: process.env.LAMBDA_GET_REVENUE!,
  latestInvoices: process.env.LAMBDA_GET_LATEST_INVOICES!,
  cardData: process.env.LAMBDA_GET_CARD_DATA!,
  filteredInvoices: process.env.LAMBDA_GET_FILTERED_INVOICES!,
  invoicesPages: process.env.LAMBDA_GET_INVOICES_PAGES!,
  invoiceById: process.env.LAMBDA_GET_INVOICE_BY_ID!,
  customers: process.env.LAMBDA_GET_CUSTOMERS!,
  filteredCustomers: process.env.LAMBDA_GET_FILTERED_CUSTOMERS!,
};

export async function fetchRevenue() {
  try {
    return await lambdaInvoke<Revenue[]>(FN.revenue);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch revenue data.');
  }
}

export async function fetchLatestInvoices() {
  try {
    const data = await lambdaInvoke<LatestInvoiceRaw[]>(FN.latestInvoices);
    return data.map((invoice) => ({
      ...invoice,
      amount: formatCurrency(invoice.amount),
    }));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch the latest invoices.');
  }
}

export async function fetchCardData() {
  try {
    const data = await lambdaInvoke<{
      numberOfCustomers: number;
      numberOfInvoices: number;
      totalPaidInvoices: number;
      totalPendingInvoices: number;
    }>(FN.cardData);

    return {
      numberOfCustomers: data.numberOfCustomers,
      numberOfInvoices: data.numberOfInvoices,
      totalPaidInvoices: formatCurrency(data.totalPaidInvoices),
      totalPendingInvoices: formatCurrency(data.totalPendingInvoices),
    };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch card data.');
  }
}

export async function fetchFilteredInvoices(
  query: string,
  currentPage: number,
) {
  try {
    return await lambdaInvoke<InvoicesTable[]>(FN.filteredInvoices, {
      queryStringParameters: {
        query,
        page: String(currentPage),
      },
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch invoices.');
  }
}

export async function fetchInvoicesPages(query: string) {
  try {
    const data = await lambdaInvoke<{ totalPages: number }>(FN.invoicesPages, {
      queryStringParameters: { query },
    });
    return data.totalPages;
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch total number of invoices.');
  }
}

export async function fetchInvoiceById(id: string) {
  try {
    const data = await lambdaInvoke<InvoiceForm>(FN.invoiceById, {
      pathParameters: { id },
    });
    return {
      ...data,
      amount: data.amount / 100,
    };
  } catch (error: any) {
    if (isRedirectError(error)) throw error;
    if (error.message?.includes('404')) {
      return null;
    }
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch invoice.');
  }
}

export async function fetchCustomers() {
  try {
    return await lambdaInvoke<CustomerField[]>(FN.customers);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch all customers.');
  }
}

export async function fetchFilteredCustomers(query: string) {
  try {
    const data = await lambdaInvoke<CustomersTableType[]>(
      FN.filteredCustomers,
      { queryStringParameters: { query } },
    );
    return data.map((customer) => ({
      ...customer,
      total_pending: formatCurrency(customer.total_pending),
      total_paid: formatCurrency(customer.total_paid),
    }));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    console.error('Lambda Error:', error);
    throw new Error('Failed to fetch customer table.');
  }
}
