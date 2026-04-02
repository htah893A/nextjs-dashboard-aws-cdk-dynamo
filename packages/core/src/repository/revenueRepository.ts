import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { ENTITY, keys } from '@dashboard-app/types/dynamo';
import { getDocumentClient, TABLE_NAME } from '../database';
import { DatabaseError, NotFoundError } from '../appException';
import { Logger } from '../logger';

const logger = new Logger('RevenueRepository');

export interface Revenue {
  month: string;
  revenue: number;
}

export interface CreateRevenueInput {
  month: string;
  revenue: number;
}

export class RevenueRepository {
  private db = getDocumentClient();

  async findAll(): Promise<Revenue[]> {
    try {
      const result = await this.db.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: { ':pk': 'REVENUE' },
        }),
      );
      const rows = (result.Items ?? []).map((item) => ({
        month: (item.month as string) ?? (item.SK as string).replace(/^MONTH#/, ''),
        revenue: item.revenue as number,
      }));
      return rows.sort((a, b) => a.month.localeCompare(b.month));
    } catch (error) {
      logger.error('Failed to find all revenue', error);
      throw new DatabaseError('Failed to retrieve revenue');
    }
  }

  async findByMonth(month: string): Promise<Revenue | null> {
    try {
      const result = await this.db.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: keys.revenue.month(month),
        }),
      );
      const item = result.Item;
      if (!item || item.entityType !== ENTITY.REVENUE) return null;
      return { month: item.month as string, revenue: item.revenue as number };
    } catch (error) {
      logger.error('Failed to find revenue by month', error, { month });
      throw new DatabaseError('Failed to retrieve revenue');
    }
  }

  async upsert(input: CreateRevenueInput): Promise<Revenue> {
    try {
      const item = {
        ...keys.revenue.month(input.month),
        month: input.month,
        revenue: input.revenue,
        entityType: ENTITY.REVENUE,
      };
      await this.db.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: item,
        }),
      );
      logger.info('Revenue upserted successfully', { month: input.month });
      return { month: input.month, revenue: input.revenue };
    } catch (error) {
      logger.error('Failed to upsert revenue', error);
      throw new DatabaseError('Failed to upsert revenue');
    }
  }

  async delete(month: string): Promise<void> {
    try {
      const existing = await this.findByMonth(month);
      if (!existing) throw new NotFoundError('Revenue');

      await this.db.send(
        new DeleteCommand({
          TableName: TABLE_NAME,
          Key: keys.revenue.month(month),
        }),
      );
      logger.info('Revenue deleted successfully', { month });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete revenue', error, { month });
      throw new DatabaseError('Failed to delete revenue');
    }
  }
}
