import { query, queryOne, execute } from '../database';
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
  async findAll(): Promise<Revenue[]> {
    try {
      logger.debug('Finding all revenue');
      return await query<Revenue>(
        'SELECT month, revenue FROM revenue ORDER BY month ASC'
      );
    } catch (error) {
      logger.error('Failed to find all revenue', error);
      throw new DatabaseError('Failed to retrieve revenue');
    }
  }

  async findByMonth(month: string): Promise<Revenue | null> {
    try {
      logger.debug('Finding revenue by month', { month });
      return await queryOne<Revenue>(
        'SELECT month, revenue FROM revenue WHERE month = $1',
        [month]
      );
    } catch (error) {
      logger.error('Failed to find revenue by month', error, { month });
      throw new DatabaseError('Failed to retrieve revenue');
    }
  }

  async upsert(input: CreateRevenueInput): Promise<Revenue> {
    try {
      logger.debug('Upserting revenue', { month: input.month });
      const rev = await queryOne<Revenue>(
        `INSERT INTO revenue (month, revenue)
         VALUES ($1, $2)
         ON CONFLICT (month) DO UPDATE SET revenue = $2
         RETURNING month, revenue`,
        [input.month, input.revenue]
      );

      if (!rev) {
        throw new DatabaseError('Failed to upsert revenue - no data returned');
      }

      logger.info('Revenue upserted successfully', { month: rev.month });
      return rev;
    } catch (error: any) {
      logger.error('Failed to upsert revenue', error);
      throw new DatabaseError('Failed to upsert revenue');
    }
  }

  async delete(month: string): Promise<void> {
    try {
      logger.debug('Deleting revenue', { month });
      const rowCount = await execute('DELETE FROM revenue WHERE month = $1', [month]);

      if (rowCount === 0) {
        throw new NotFoundError('Revenue');
      }

      logger.info('Revenue deleted successfully', { month });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete revenue', error, { month });
      throw new DatabaseError('Failed to delete revenue');
    }
  }
}
