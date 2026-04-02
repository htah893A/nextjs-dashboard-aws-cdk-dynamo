import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'crypto';
import { ENTITY, gsiKeys, keys, normalizeEmail } from '@dashboard-app/types/dynamo';
import { getDocumentClient, TABLE_NAME } from '../database';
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
  private db = getDocumentClient();

  private async emailTakenByCustomer(email: string, exceptId?: string): Promise<boolean> {
    const result = await this.db.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        IndexName: 'GSI3',
        KeyConditionExpression: 'GSI3PK = :pk AND begins_with(GSI3SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `EMAIL#${normalizeEmail(email)}`,
          ':prefix': 'CUSTOMER#',
        },
      }),
    );
    const items = result.Items ?? [];
    if (exceptId) {
      return items.some((i) => (i.id as string) !== exceptId);
    }
    return items.length > 0;
  }

  async findAll(): Promise<Customer[]> {
    try {
      const result = await this.db.send(
        new ScanCommand({
          TableName: TABLE_NAME,
          FilterExpression: 'entityType = :t',
          ExpressionAttributeValues: { ':t': ENTITY.CUSTOMER },
        }),
      );
      const rows = (result.Items ?? []) as Customer[];
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      logger.error('Failed to find all customers', error);
      throw new DatabaseError('Failed to retrieve customers');
    }
  }

  async findById(id: string): Promise<Customer | null> {
    try {
      const result = await this.db.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: keys.customer.profile(id),
        }),
      );
      const item = result.Item;
      if (!item || item.entityType !== ENTITY.CUSTOMER) return null;
      return this.toCustomer(item);
    } catch (error) {
      logger.error('Failed to find customer by ID', error, { id });
      throw new DatabaseError('Failed to retrieve customer');
    }
  }

  async findByEmail(email: string): Promise<Customer | null> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: 'GSI3',
          KeyConditionExpression: 'GSI3PK = :pk AND begins_with(GSI3SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': `EMAIL#${normalizeEmail(email)}`,
            ':prefix': 'CUSTOMER#',
          },
          Limit: 1,
        }),
      );
      const item = result.Items?.[0];
      if (!item) return null;
      return this.toCustomer(item);
    } catch (error) {
      logger.error('Failed to find customer by email', error, { email });
      throw new DatabaseError('Failed to retrieve customer');
    }
  }

  async create(input: CreateCustomerInput): Promise<Customer> {
    try {
      if (await this.emailTakenByCustomer(input.email)) {
        logger.warn('Duplicate customer creation attempt', { email: input.email });
        throw new DatabaseError('Customer already exists');
      }
      const id = randomUUID();
      const item = {
        ...keys.customer.profile(id),
        ...gsiKeys.email(input.email, 'CUSTOMER', id),
        id,
        name: input.name,
        email: input.email,
        image_url: input.image_url,
        entityType: ENTITY.CUSTOMER,
      };
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: TABLE_NAME,
                Item: item,
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              Update: {
                TableName: TABLE_NAME,
                Key: keys.stats,
                UpdateExpression: 'ADD totalCustomers :one',
                ExpressionAttributeValues: { ':one': 1 },
              },
            },
          ],
        }),
      );
      logger.info('Customer created successfully', { id });
      return this.toCustomer(item);
    } catch (error: unknown) {
      if (error instanceof DatabaseError) throw error;
      logger.error('Failed to create customer', error);
      throw new DatabaseError('Failed to create customer');
    }
  }

  async update(id: string, input: UpdateCustomerInput): Promise<Customer> {
    try {
      const existing = await this.findById(id);
      if (!existing) throw new NotFoundError('Customer');

      const nextEmail = input.email ?? existing.email;
      if (nextEmail !== existing.email && (await this.emailTakenByCustomer(nextEmail, id))) {
        logger.warn('Duplicate customer email update attempt', { email: nextEmail });
        throw new DatabaseError('Customer already exists');
      }

      const item = {
        ...keys.customer.profile(id),
        ...gsiKeys.email(nextEmail, 'CUSTOMER', id),
        id,
        name: input.name ?? existing.name,
        email: nextEmail,
        image_url: input.image_url ?? existing.image_url,
        entityType: ENTITY.CUSTOMER,
      };
      await this.db.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: item,
        }),
      );
      logger.info('Customer updated successfully', { id });
      return this.toCustomer(item);
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      if (error instanceof DatabaseError) throw error;
      logger.error('Failed to update customer', error, { id });
      throw new DatabaseError('Failed to update customer');
    }
  }

  async delete(id: string): Promise<void> {
    try {
      const existing = await this.findById(id);
      if (!existing) throw new NotFoundError('Customer');

      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName: TABLE_NAME,
                Key: keys.customer.profile(id),
              },
            },
            {
              Update: {
                TableName: TABLE_NAME,
                Key: keys.stats,
                UpdateExpression: 'ADD totalCustomers :neg',
                ExpressionAttributeValues: { ':neg': -1 },
              },
            },
          ],
        }),
      );
      logger.info('Customer deleted successfully', { id });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete customer', error, { id });
      throw new DatabaseError('Failed to delete customer');
    }
  }

  private toCustomer(item: Record<string, unknown>): Customer {
    return {
      id: item.id as string,
      name: item.name as string,
      email: item.email as string,
      image_url: item.image_url as string,
    };
  }
}
