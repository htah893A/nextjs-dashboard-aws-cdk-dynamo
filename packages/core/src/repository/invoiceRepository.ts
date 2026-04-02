import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'crypto';
import { ENTITY, gsiKeys, keys } from '@dashboard-app/types/dynamo';
import { getDocumentClient, TABLE_NAME } from '../database';
import { DatabaseError, NotFoundError } from '../appException';
import { Logger } from '../logger';
import { CustomerRepository } from './customerRepository';

const logger = new Logger('InvoiceRepository');

export interface Invoice {
  id: string;
  customer_id: string;
  amount: number;
  status: string;
  date: string;
}

export interface CreateInvoiceInput {
  customer_id: string;
  amount: number;
  status: string;
  date: string;
}

export interface UpdateInvoiceInput {
  customer_id?: string;
  amount?: number;
  status?: string;
  date?: string;
}

type InvoiceStatus = 'paid' | 'pending';

export class InvoiceRepository {
  private db = getDocumentClient();

  private toInvoice(item: Record<string, unknown>): Invoice {
    return {
      id: item.id as string,
      customer_id: item.customer_id as string,
      amount: item.amount as number,
      status: item.status as string,
      date: item.date as string,
    };
  }

  async findAll(): Promise<Invoice[]> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: 'GSI2',
          KeyConditionExpression: 'GSI2PK = :pk',
          ExpressionAttributeValues: { ':pk': 'INVOICE' },
          ScanIndexForward: false,
        }),
      );
      return (result.Items ?? []).map((item) => this.toInvoice(item));
    } catch (error) {
      logger.error('Failed to find all invoices', error);
      throw new DatabaseError('Failed to retrieve invoices');
    }
  }

  async findById(id: string): Promise<Invoice | null> {
    try {
      const result = await this.db.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: keys.invoice.metadata(id),
        }),
      );
      const item = result.Item;
      if (!item || item.entityType !== ENTITY.INVOICE) return null;
      return this.toInvoice(item);
    } catch (error) {
      logger.error('Failed to find invoice by ID', error, { id });
      throw new DatabaseError('Failed to retrieve invoice');
    }
  }

  async findByCustomerId(customerId: string): Promise<Invoice[]> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': `CUSTOMER#${customerId}`,
            ':prefix': 'INVOICE#',
          },
          ScanIndexForward: false,
        }),
      );
      const rows = (result.Items ?? []).map((item) => ({
        id: item.invoiceId as string,
        customer_id: item.customerId as string,
        amount: item.amount as number,
        status: item.status as string,
        date: item.date as string,
      }));
      return rows.sort((a, b) => b.date.localeCompare(a.date));
    } catch (error) {
      logger.error('Failed to find invoices by customer ID', error, { customerId });
      throw new DatabaseError('Failed to retrieve invoices');
    }
  }

  async findByStatus(status: string): Promise<Invoice[]> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': `STATUS#${status}` },
          ScanIndexForward: false,
        }),
      );
      return (result.Items ?? []).map((item) => this.toInvoice(item));
    } catch (error) {
      logger.error('Failed to find invoices by status', error, { status });
      throw new DatabaseError('Failed to retrieve invoices');
    }
  }

  async create(input: CreateInvoiceInput): Promise<Invoice> {
    try {
      const customers = new CustomerRepository();
      const customer = await customers.findById(input.customer_id);
      if (!customer) {
        throw new DatabaseError('Customer not found');
      }

      const id = randomUUID();
      const status = input.status as InvoiceStatus;
      const metadataItem = {
        ...keys.invoice.metadata(id),
        ...gsiKeys.latestInvoices(input.date, id),
        ...gsiKeys.byStatus(status, input.date, id),
        id,
        customer_id: input.customer_id,
        date: input.date,
        amount: input.amount,
        status: input.status,
        entityType: ENTITY.INVOICE,
        customerName: customer.name,
        customerEmail: customer.email,
        image_url: customer.image_url,
      };
      const refItem = {
        ...keys.customer.invoice(input.customer_id, input.date, id),
        invoiceId: id,
        customerId: input.customer_id,
        amount: input.amount,
        status: input.status,
        date: input.date,
        entityType: ENTITY.INVOICE_REF,
      };

      const paidAdd = status === 'paid' ? input.amount : 0;
      const pendingAdd = status === 'pending' ? input.amount : 0;

      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: TABLE_NAME,
                Item: metadataItem,
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            { Put: { TableName: TABLE_NAME, Item: refItem } },
            {
              Update: {
                TableName: TABLE_NAME,
                Key: keys.stats,
                UpdateExpression:
                  'ADD totalInvoices :one, paidAmount :padd, pendingAmount :qadd',
                ExpressionAttributeValues: {
                  ':one': 1,
                  ':padd': paidAdd,
                  ':qadd': pendingAdd,
                },
              },
            },
          ],
        }),
      );

      logger.info('Invoice created successfully', { id });
      return this.toInvoice(metadataItem);
    } catch (error: unknown) {
      if (error instanceof DatabaseError) throw error;
      logger.error('Failed to create invoice', error);
      throw new DatabaseError('Failed to create invoice');
    }
  }

  async update(id: string, input: UpdateInvoiceInput): Promise<Invoice> {
    try {
      const existing = await this.findById(id);
      if (!existing) throw new NotFoundError('Invoice');

      const merged = {
        customer_id: input.customer_id ?? existing.customer_id,
        amount: input.amount ?? existing.amount,
        status: (input.status ?? existing.status) as InvoiceStatus,
        date: input.date ?? existing.date,
      };

      const customers = new CustomerRepository();
      const customer = await customers.findById(merged.customer_id);
      if (!customer) {
        throw new DatabaseError('Customer not found');
      }

      const oldStatus = existing.status as InvoiceStatus;
      const oldAmount = existing.amount;
      const oldDate = existing.date;
      const oldCust = existing.customer_id;

      const oldPaid = oldStatus === 'paid' ? oldAmount : 0;
      const oldPending = oldStatus === 'pending' ? oldAmount : 0;
      const newPaid = merged.status === 'paid' ? merged.amount : 0;
      const newPending = merged.status === 'pending' ? merged.amount : 0;
      const dPaid = newPaid - oldPaid;
      const dPending = newPending - oldPending;

      const metadataItem = {
        ...keys.invoice.metadata(id),
        ...gsiKeys.latestInvoices(merged.date, id),
        ...gsiKeys.byStatus(merged.status, merged.date, id),
        id,
        customer_id: merged.customer_id,
        date: merged.date,
        amount: merged.amount,
        status: merged.status,
        entityType: ENTITY.INVOICE,
        customerName: customer.name,
        customerEmail: customer.email,
        image_url: customer.image_url,
      };

      const refItem = {
        ...keys.customer.invoice(merged.customer_id, merged.date, id),
        invoiceId: id,
        customerId: merged.customer_id,
        amount: merged.amount,
        status: merged.status,
        date: merged.date,
        entityType: ENTITY.INVOICE_REF,
      };

      const transactItems: NonNullable<TransactWriteCommandInput['TransactItems']> = [];

      if (oldDate !== merged.date || oldCust !== merged.customer_id) {
        transactItems.push({
          Delete: {
            TableName: TABLE_NAME,
            Key: keys.customer.invoice(oldCust, oldDate, id),
          },
        });
      }

      transactItems.push({ Put: { TableName: TABLE_NAME, Item: refItem } });
      transactItems.push({ Put: { TableName: TABLE_NAME, Item: metadataItem } });

      if (dPaid !== 0 || dPending !== 0) {
        transactItems.push({
          Update: {
            TableName: TABLE_NAME,
            Key: keys.stats,
            UpdateExpression: 'ADD paidAmount :dp, pendingAmount :dq',
            ExpressionAttributeValues: {
              ':dp': dPaid,
              ':dq': dPending,
            },
          },
        });
      }

      await this.db.send(new TransactWriteCommand({ TransactItems: transactItems }));

      logger.info('Invoice updated successfully', { id });
      return this.toInvoice(metadataItem);
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      if (error instanceof DatabaseError) throw error;
      logger.error('Failed to update invoice', error, { id });
      throw new DatabaseError('Failed to update invoice');
    }
  }

  async delete(id: string): Promise<void> {
    try {
      const existing = await this.findById(id);
      if (!existing) throw new NotFoundError('Invoice');

      const status = existing.status as InvoiceStatus;
      const paidSub = status === 'paid' ? -existing.amount : 0;
      const pendingSub = status === 'pending' ? -existing.amount : 0;

      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName: TABLE_NAME,
                Key: keys.invoice.metadata(id),
              },
            },
            {
              Delete: {
                TableName: TABLE_NAME,
                Key: keys.customer.invoice(existing.customer_id, existing.date, id),
              },
            },
            {
              Update: {
                TableName: TABLE_NAME,
                Key: keys.stats,
                UpdateExpression:
                  'ADD totalInvoices :neg, paidAmount :ps, pendingAmount :qs',
                ExpressionAttributeValues: {
                  ':neg': -1,
                  ':ps': paidSub,
                  ':qs': pendingSub,
                },
              },
            },
          ],
        }),
      );

      logger.info('Invoice deleted successfully', { id });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete invoice', error, { id });
      throw new DatabaseError('Failed to delete invoice');
    }
  }
}
