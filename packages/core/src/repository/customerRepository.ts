import { query, queryOne, execute } from '../database';
import { DatabaseError, NotFoundError } from '../appException';
import { Logger } from '../logger';

const logger = new Logger('CustomerRepository');

export interface Customer {
  id: string;
  name: string;
  email: string;
  image_url: string;
}

export interface CreateCustomerInput {
  name: string;
  email: string;
  image_url: string;
}

export interface UpdateCustomerInput {
  name?: string;
  email?: string;
  image_url?: string;
}

export class CustomerRepository {
  async findAll(): Promise<Customer[]> {
    try {
      logger.debug('Finding all customers');
      const customers = await query<Customer>(
        'SELECT id, name, email, image_url FROM customers ORDER BY name ASC'
      );
      logger.debug('Found customers', { count: customers.length });
      return customers;
    } catch (error) {
      logger.error('Failed to find all customers', error);
      throw new DatabaseError('Failed to retrieve customers');
    }
  }

  async findById(id: string): Promise<Customer | null> {
    try {
      logger.debug('Finding customer by ID', { id });
      return await queryOne<Customer>(
        'SELECT id, name, email, image_url FROM customers WHERE id = $1',
        [id]
      );
    } catch (error) {
      logger.error('Failed to find customer by ID', error, { id });
      throw new DatabaseError('Failed to retrieve customer');
    }
  }

  async findByEmail(email: string): Promise<Customer | null> {
    try {
      logger.debug('Finding customer by email', { email });
      return await queryOne<Customer>(
        'SELECT id, name, email, image_url FROM customers WHERE email = $1',
        [email]
      );
    } catch (error) {
      logger.error('Failed to find customer by email', error, { email });
      throw new DatabaseError('Failed to retrieve customer');
    }
  }

  async create(input: CreateCustomerInput): Promise<Customer> {
    try {
      logger.debug('Creating customer', { name: input.name });
      const customer = await queryOne<Customer>(
        `INSERT INTO customers (name, email, image_url)
         VALUES ($1, $2, $3)
         RETURNING id, name, email, image_url`,
        [input.name, input.email, input.image_url]
      );

      if (!customer) {
        throw new DatabaseError('Failed to create customer - no data returned');
      }

      logger.info('Customer created successfully', { id: customer.id });
      return customer;
    } catch (error: any) {
      if (error.code === '23505') {
        logger.warn('Duplicate customer creation attempt', { email: input.email });
        throw new DatabaseError('Customer already exists');
      }
      logger.error('Failed to create customer', error);
      throw new DatabaseError('Failed to create customer');
    }
  }

  async update(id: string, input: UpdateCustomerInput): Promise<Customer> {
    try {
      logger.debug('Updating customer', { id });

      const setClauses: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (input.name !== undefined) {
        setClauses.push(`name = $${paramIndex++}`);
        values.push(input.name);
      }

      if (input.email !== undefined) {
        setClauses.push(`email = $${paramIndex++}`);
        values.push(input.email);
      }

      if (input.image_url !== undefined) {
        setClauses.push(`image_url = $${paramIndex++}`);
        values.push(input.image_url);
      }

      if (setClauses.length === 0) {
        throw new DatabaseError('No fields to update');
      }

      values.push(id);

      const customer = await queryOne<Customer>(
        `UPDATE customers SET ${setClauses.join(', ')}
         WHERE id = $${paramIndex}
         RETURNING id, name, email, image_url`,
        values
      );

      if (!customer) {
        throw new NotFoundError('Customer');
      }

      logger.info('Customer updated successfully', { id: customer.id });
      return customer;
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to update customer', error, { id });
      throw new DatabaseError('Failed to update customer');
    }
  }

  async delete(id: string): Promise<void> {
    try {
      logger.debug('Deleting customer', { id });
      const rowCount = await execute('DELETE FROM customers WHERE id = $1', [id]);

      if (rowCount === 0) {
        throw new NotFoundError('Customer');
      }

      logger.info('Customer deleted successfully', { id });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete customer', error, { id });
      throw new DatabaseError('Failed to delete customer');
    }
  }
}
