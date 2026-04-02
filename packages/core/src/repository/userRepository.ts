import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'crypto';
import { ENTITY, gsiKeys, keys, normalizeEmail } from '@dashboard-app/types/dynamo';
import { getDocumentClient, TABLE_NAME } from '../database';
import { DatabaseError, NotFoundError } from '../appException';
import { Logger } from '../logger';

const logger = new Logger('UserRepository');

export interface User {
  id: string;
  name: string;
  email: string;
  password: string;
}

export interface CreateUserInput {
  name: string;
  email: string;
  password: string;
}

export interface UpdateUserInput {
  name?: string;
  email?: string;
  password?: string;
}

export class UserRepository {
  private db = getDocumentClient();

  private async emailTakenByUser(email: string, exceptId?: string): Promise<boolean> {
    const result = await this.db.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        IndexName: 'GSI3',
        KeyConditionExpression: 'GSI3PK = :pk AND begins_with(GSI3SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `EMAIL#${normalizeEmail(email)}`,
          ':prefix': 'USER#',
        },
      }),
    );
    const items = result.Items ?? [];
    if (exceptId) {
      return items.some((i) => (i.id as string) !== exceptId);
    }
    return items.length > 0;
  }

  async findAll(): Promise<User[]> {
    try {
      const result = await this.db.send(
        new ScanCommand({
          TableName: TABLE_NAME,
          FilterExpression: 'entityType = :t',
          ExpressionAttributeValues: { ':t': ENTITY.USER },
        }),
      );
      const rows = (result.Items ?? []) as User[];
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      logger.error('Failed to find all users', error);
      throw new DatabaseError('Failed to retrieve users');
    }
  }

  async findById(id: string): Promise<User | null> {
    try {
      const result = await this.db.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: keys.user.profile(id),
        }),
      );
      const item = result.Item;
      if (!item || item.entityType !== ENTITY.USER) return null;
      return this.toUser(item);
    } catch (error) {
      logger.error('Failed to find user by ID', error, { id });
      throw new DatabaseError('Failed to retrieve user');
    }
  }

  async findByEmail(email: string): Promise<User | null> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: 'GSI3',
          KeyConditionExpression: 'GSI3PK = :pk AND begins_with(GSI3SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': `EMAIL#${normalizeEmail(email)}`,
            ':prefix': 'USER#',
          },
          Limit: 1,
        }),
      );
      const item = result.Items?.[0];
      if (!item) return null;
      return this.toUser(item);
    } catch (error) {
      logger.error('Failed to find user by email', error, { email });
      throw new DatabaseError('Failed to retrieve user');
    }
  }

  async create(input: CreateUserInput): Promise<User> {
    try {
      if (await this.emailTakenByUser(input.email)) {
        logger.warn('Duplicate user creation attempt', { email: input.email });
        throw new DatabaseError('User with this email already exists');
      }
      const id = randomUUID();
      const item = {
        ...keys.user.profile(id),
        ...gsiKeys.email(input.email, 'USER', id),
        id,
        name: input.name,
        email: input.email,
        password: input.password,
        entityType: ENTITY.USER,
      };
      await this.db.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: item,
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      logger.info('User created successfully', { id });
      return this.toUser(item);
    } catch (error: unknown) {
      if (error instanceof DatabaseError) throw error;
      logger.error('Failed to create user', error);
      throw new DatabaseError('Failed to create user');
    }
  }

  async update(id: string, input: UpdateUserInput): Promise<User> {
    try {
      const existing = await this.findById(id);
      if (!existing) throw new NotFoundError('User');

      const nextEmail = input.email ?? existing.email;
      if (nextEmail !== existing.email && (await this.emailTakenByUser(nextEmail, id))) {
        logger.warn('Duplicate user email update attempt', { email: nextEmail });
        throw new DatabaseError('User with this email already exists');
      }

      const item = {
        ...keys.user.profile(id),
        ...gsiKeys.email(nextEmail, 'USER', id),
        id,
        name: input.name ?? existing.name,
        email: nextEmail,
        password: input.password ?? existing.password,
        entityType: ENTITY.USER,
      };
      await this.db.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: item,
        }),
      );
      logger.info('User updated successfully', { id });
      return this.toUser(item);
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      if (error instanceof DatabaseError) throw error;
      logger.error('Failed to update user', error, { id });
      throw new DatabaseError('Failed to update user');
    }
  }

  async delete(id: string): Promise<void> {
    try {
      const existing = await this.findById(id);
      if (!existing) throw new NotFoundError('User');

      await this.db.send(
        new DeleteCommand({
          TableName: TABLE_NAME,
          Key: keys.user.profile(id),
        }),
      );
      logger.info('User deleted successfully', { id });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete user', error, { id });
      throw new DatabaseError('Failed to delete user');
    }
  }

  private toUser(item: Record<string, unknown>): User {
    return {
      id: item.id as string,
      name: item.name as string,
      email: item.email as string,
      password: item.password as string,
    };
  }
}
