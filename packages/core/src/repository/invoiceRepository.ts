import { query, queryOne, execute } from '../database';
import { DatabaseError, NotFoundError } from '../appException';
import { Logger } from '../logger';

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

export class InvoiceRepository {
  async findAll(): Promise<Invoice[]> {
    try {
      logger.debug('Finding all invoices');
      const invoices = await query<Invoice>(
        'SELECT id, customer_id, amount, status, date FROM invoices ORDER BY date DESC'
      );
      logger.debug('Found invoices', { count: invoices.length });
      return invoices;
    } catch (error) {
      logger.error('Failed to find all invoices', error);
      throw new DatabaseError('Failed to retrieve invoices');
    }
  }

  async findById(id: string): Promise<Invoice | null> {
    try {
      logger.debug('Finding invoice by ID', { id });
      return await queryOne<Invoice>(
        'SELECT id, customer_id, amount, status, date FROM invoices WHERE id = $1',
        [id]
      );
    } catch (error) {
      logger.error('Failed to find invoice by ID', error, { id });
      throw new DatabaseError('Failed to retrieve invoice');
    }
  }

  async findByCustomerId(customerId: string): Promise<Invoice[]> {
    try {
      logger.debug('Finding invoices by customer ID', { customerId });
      return await query<Invoice>(
        'SELECT id, customer_id, amount, status, date FROM invoices WHERE customer_id = $1 ORDER BY date DESC',
        [customerId]
      );
    } catch (error) {
      logger.error('Failed to find invoices by customer ID', error, { customerId });
      throw new DatabaseError('Failed to retrieve invoices');
    }
  }

  async findByStatus(status: string): Promise<Invoice[]> {
    try {
      logger.debug('Finding invoices by status', { status });
      return await query<Invoice>(
        'SELECT id, customer_id, amount, status, date FROM invoices WHERE status = $1 ORDER BY date DESC',
        [status]
      );
    } catch (error) {
      logger.error('Failed to find invoices by status', error, { status });
      throw new DatabaseError('Failed to retrieve invoices');
    }
  }

  async create(input: CreateInvoiceInput): Promise<Invoice> {
    try {
      logger.debug('Creating invoice', { customer_id: input.customer_id });
      const invoice = await queryOne<Invoice>(
        `INSERT INTO invoices (customer_id, amount, status, date)
         VALUES ($1, $2, $3, $4)
         RETURNING id, customer_id, amount, status, date`,
        [input.customer_id, input.amount, input.status, input.date]
      );

      if (!invoice) {
        throw new DatabaseError('Failed to create invoice - no data returned');
      }

      logger.info('Invoice created successfully', { id: invoice.id });
      return invoice;
    } catch (error: any) {
      logger.error('Failed to create invoice', error);
      throw new DatabaseError('Failed to create invoice');
    }
  }

  async update(id: string, input: UpdateInvoiceInput): Promise<Invoice> {
    try {
      logger.debug('Updating invoice', { id });

      const setClauses: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (input.customer_id !== undefined) {
        setClauses.push(`customer_id = $${paramIndex++}`);
        values.push(input.customer_id);
      }

      if (input.amount !== undefined) {
        setClauses.push(`amount = $${paramIndex++}`);
        values.push(input.amount);
      }

      if (input.status !== undefined) {
        setClauses.push(`status = $${paramIndex++}`);
        values.push(input.status);
      }

      if (input.date !== undefined) {
        setClauses.push(`date = $${paramIndex++}`);
        values.push(input.date);
      }

      if (setClauses.length === 0) {
        throw new DatabaseError('No fields to update');
      }

      values.push(id);

      const invoice = await queryOne<Invoice>(
        `UPDATE invoices SET ${setClauses.join(', ')}
         WHERE id = $${paramIndex}
         RETURNING id, customer_id, amount, status, date`,
        values
      );

      if (!invoice) {
        throw new NotFoundError('Invoice');
      }

      logger.info('Invoice updated successfully', { id: invoice.id });
      return invoice;
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to update invoice', error, { id });
      throw new DatabaseError('Failed to update invoice');
    }
  }

  async delete(id: string): Promise<void> {
    try {
      logger.debug('Deleting invoice', { id });
      const rowCount = await execute('DELETE FROM invoices WHERE id = $1', [id]);

      if (rowCount === 0) {
        throw new NotFoundError('Invoice');
      }

      logger.info('Invoice deleted successfully', { id });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete invoice', error, { id });
      throw new DatabaseError('Failed to delete invoice');
    }
  }
}
