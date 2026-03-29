import { query, queryOne } from '../database';
import { DatabaseError } from '../appException';
import { Logger } from '../logger';

const logger = new Logger('DashboardRepository');

export interface LatestInvoice {
  id: string;
  name: string;
  image_url: string;
  email: string;
  amount: number;
}

export interface InvoicesTableRow {
  id: string;
  customer_id: string;
  name: string;
  email: string;
  image_url: string;
  date: string;
  amount: number;
  status: string;
}

export interface CardData {
  numberOfCustomers: number;
  numberOfInvoices: number;
  totalPaidInvoices: number;
  totalPendingInvoices: number;
}

export interface CustomerWithInvoices {
  id: string;
  name: string;
  email: string;
  image_url: string;
  total_invoices: number;
  total_pending: number;
  total_paid: number;
}

export class DashboardRepository {
  async getLatestInvoices(limit = 5): Promise<LatestInvoice[]> {
    try {
      return await query<LatestInvoice>(
        `SELECT invoices.id, invoices.amount, customers.name, customers.image_url, customers.email
         FROM invoices
         JOIN customers ON invoices.customer_id = customers.id
         ORDER BY invoices.date DESC
         LIMIT $1`,
        [limit],
      );
    } catch (error) {
      logger.error('Failed to fetch latest invoices', error);
      throw new DatabaseError('Failed to fetch latest invoices');
    }
  }

  async getCardData(): Promise<CardData> {
    try {
      const [invoiceCount, customerCount, invoiceStatus] = await Promise.all([
        queryOne<{ count: string }>('SELECT COUNT(*) FROM invoices'),
        queryOne<{ count: string }>('SELECT COUNT(*) FROM customers'),
        queryOne<{ paid: string; pending: string }>(
          `SELECT
             SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS "paid",
             SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END) AS "pending"
           FROM invoices`,
        ),
      ]);

      return {
        numberOfInvoices: Number(invoiceCount?.count ?? 0),
        numberOfCustomers: Number(customerCount?.count ?? 0),
        totalPaidInvoices: Number(invoiceStatus?.paid ?? 0),
        totalPendingInvoices: Number(invoiceStatus?.pending ?? 0),
      };
    } catch (error) {
      logger.error('Failed to fetch card data', error);
      throw new DatabaseError('Failed to fetch card data');
    }
  }

  async getFilteredInvoices(searchQuery: string, page: number, itemsPerPage = 6): Promise<InvoicesTableRow[]> {
    const offset = (page - 1) * itemsPerPage;
    const pattern = `%${searchQuery}%`;
    try {
      return await query<InvoicesTableRow>(
        `SELECT invoices.id, invoices.amount, invoices.date, invoices.status,
                customers.name, customers.email, customers.image_url
         FROM invoices
         JOIN customers ON invoices.customer_id = customers.id
         WHERE
           customers.name ILIKE $1 OR
           customers.email ILIKE $1 OR
           invoices.amount::text ILIKE $1 OR
           invoices.date::text ILIKE $1 OR
           invoices.status ILIKE $1
         ORDER BY invoices.date DESC
         LIMIT $2 OFFSET $3`,
        [pattern, itemsPerPage, offset],
      );
    } catch (error) {
      logger.error('Failed to fetch filtered invoices', error);
      throw new DatabaseError('Failed to fetch filtered invoices');
    }
  }

  async getInvoicesPageCount(searchQuery: string, itemsPerPage = 6): Promise<number> {
    const pattern = `%${searchQuery}%`;
    try {
      const result = await queryOne<{ count: string }>(
        `SELECT COUNT(*)
         FROM invoices
         JOIN customers ON invoices.customer_id = customers.id
         WHERE
           customers.name ILIKE $1 OR
           customers.email ILIKE $1 OR
           invoices.amount::text ILIKE $1 OR
           invoices.date::text ILIKE $1 OR
           invoices.status ILIKE $1`,
        [pattern],
      );
      return Math.ceil(Number(result?.count ?? 0) / itemsPerPage);
    } catch (error) {
      logger.error('Failed to fetch invoices page count', error);
      throw new DatabaseError('Failed to fetch invoices page count');
    }
  }

  async getFilteredCustomers(searchQuery: string): Promise<CustomerWithInvoices[]> {
    const pattern = `%${searchQuery}%`;
    try {
      return await query<CustomerWithInvoices>(
        `SELECT
           customers.id, customers.name, customers.email, customers.image_url,
           COUNT(invoices.id) AS total_invoices,
           SUM(CASE WHEN invoices.status = 'pending' THEN invoices.amount ELSE 0 END) AS total_pending,
           SUM(CASE WHEN invoices.status = 'paid' THEN invoices.amount ELSE 0 END) AS total_paid
         FROM customers
         LEFT JOIN invoices ON customers.id = invoices.customer_id
         WHERE customers.name ILIKE $1 OR customers.email ILIKE $1
         GROUP BY customers.id, customers.name, customers.email, customers.image_url
         ORDER BY customers.name ASC`,
        [pattern],
      );
    } catch (error) {
      logger.error('Failed to fetch filtered customers', error);
      throw new DatabaseError('Failed to fetch filtered customers');
    }
  }
}
