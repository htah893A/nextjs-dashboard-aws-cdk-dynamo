import { GetCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ENTITY, keys } from '@dashboard-app/types/dynamo';
import { getDocumentClient, TABLE_NAME } from '../database';
import { DatabaseError } from '../appException';
import { Logger } from '../logger';
import { InvoiceRepository } from './invoiceRepository';
import { CustomerRepository } from './customerRepository';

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
  private db = getDocumentClient();

  async getLatestInvoices(limit = 5): Promise<LatestInvoice[]> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: 'GSI2',
          KeyConditionExpression: 'GSI2PK = :pk',
          ExpressionAttributeValues: { ':pk': 'INVOICE' },
          ScanIndexForward: false,
          Limit: limit,
        }),
      );
      return (result.Items ?? []).map((item) => ({
        id: item.id as string,
        name: item.customerName as string,
        image_url: item.image_url as string,
        email: item.customerEmail as string,
        amount: item.amount as number,
      }));
    } catch (error) {
      logger.error('Failed to fetch latest invoices', error);
      throw new DatabaseError('Failed to fetch latest invoices');
    }
  }

  async getCardData(): Promise<CardData> {
    try {
      const result = await this.db.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: keys.stats,
        }),
      );
      const item = result.Item;
      return {
        numberOfInvoices: (item?.totalInvoices as number) ?? 0,
        numberOfCustomers: (item?.totalCustomers as number) ?? 0,
        totalPaidInvoices: (item?.paidAmount as number) ?? 0,
        totalPendingInvoices: (item?.pendingAmount as number) ?? 0,
      };
    } catch (error) {
      logger.error('Failed to fetch card data', error);
      throw new DatabaseError('Failed to fetch card data');
    }
  }

  private async scanInvoiceMetadata(): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const result = await this.db.send(
        new ScanCommand({
          TableName: TABLE_NAME,
          FilterExpression: 'entityType = :e',
          ExpressionAttributeValues: { ':e': ENTITY.INVOICE },
          ExclusiveStartKey: startKey,
        }),
      );
      items.push(...(result.Items ?? []));
      startKey = result.LastEvaluatedKey;
    } while (startKey);
    return items;
  }

  private matchesInvoiceSearch(item: Record<string, unknown>, q: string): boolean {
    if (!q.trim()) return true;
    const needle = q.trim().toLowerCase();
    const fields = [
      String(item.customerName ?? ''),
      String(item.customerEmail ?? ''),
      String(item.status ?? ''),
      String(item.amount ?? ''),
      String(item.date ?? ''),
    ];
    return fields.some((f) => f.toLowerCase().includes(needle));
  }

  private rowFromMetadata(item: Record<string, unknown>): InvoicesTableRow {
    return {
      id: item.id as string,
      customer_id: item.customer_id as string,
      name: item.customerName as string,
      email: item.customerEmail as string,
      image_url: item.image_url as string,
      date: item.date as string,
      amount: item.amount as number,
      status: item.status as string,
    };
  }

  async getFilteredInvoices(
    searchQuery: string,
    page: number,
    itemsPerPage = 6,
  ): Promise<InvoicesTableRow[]> {
    try {
      const all = await this.scanInvoiceMetadata();
      const filtered = all
        .filter((item) => this.matchesInvoiceSearch(item, searchQuery))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      const offset = (page - 1) * itemsPerPage;
      return filtered.slice(offset, offset + itemsPerPage).map((item) => this.rowFromMetadata(item));
    } catch (error) {
      logger.error('Failed to fetch filtered invoices', error);
      throw new DatabaseError('Failed to fetch filtered invoices');
    }
  }

  async getInvoicesPageCount(searchQuery: string, itemsPerPage = 6): Promise<number> {
    try {
      const all = await this.scanInvoiceMetadata();
      const filtered = all.filter((item) => this.matchesInvoiceSearch(item, searchQuery));
      return Math.ceil(filtered.length / itemsPerPage);
    } catch (error) {
      logger.error('Failed to fetch invoices page count', error);
      throw new DatabaseError('Failed to fetch invoices page count');
    }
  }

  async getFilteredCustomers(searchQuery: string): Promise<CustomerWithInvoices[]> {
    try {
      const customersRepo = new CustomerRepository();
      const invoiceRepo = new InvoiceRepository();
      const all = await customersRepo.findAll();
      const q = searchQuery.trim().toLowerCase();
      const filtered = q
        ? all.filter(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              c.email.toLowerCase().includes(q),
          )
        : all;

      const out: CustomerWithInvoices[] = [];
      for (const c of filtered) {
        const inv = await invoiceRepo.findByCustomerId(c.id);
        let total_pending = 0;
        let total_paid = 0;
        for (const i of inv) {
          if (i.status === 'pending') total_pending += i.amount;
          if (i.status === 'paid') total_paid += i.amount;
        }
        out.push({
          id: c.id,
          name: c.name,
          email: c.email,
          image_url: c.image_url,
          total_invoices: inv.length,
          total_pending,
          total_paid,
        });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      logger.error('Failed to fetch filtered customers', error);
      throw new DatabaseError('Failed to fetch filtered customers');
    }
  }
}
