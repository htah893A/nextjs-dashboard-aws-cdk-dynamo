import { Pool, PoolClient, PoolConfig } from 'pg';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { Logger } from './logger';
import { DatabaseError } from './appException';

const logger = new Logger('Database');

export interface DatabaseConfig {
  secretArn?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
}

export interface DbCredentials {
  username: string;
  password: string;
  host: string;
  port: number;
  dbname: string;
}

let pool: Pool | null = null;

async function getSecretCredentials(secretArn: string): Promise<DbCredentials> {
  const client = new SecretsManagerClient({});
  
  try {
    const response = await client.send(
      new GetSecretValueCommand({
        SecretId: secretArn,
      })
    );

    if (!response.SecretString) {
      throw new DatabaseError('Secret value is empty');
    }

    const secret = JSON.parse(response.SecretString);
    return {
      username: secret.username,
      password: secret.password,
      host: secret.host,
      port: secret.port || 5432,
      dbname: secret.dbname || 'postgres',
    };
  } catch (error: any) {
    logger.error('Failed to retrieve database credentials', error);
    throw new DatabaseError('Failed to retrieve database credentials');
  }
}

export async function initializePool(config: DatabaseConfig): Promise<Pool> {
  if (pool) {
    return pool;
  }

  let poolConfig: PoolConfig;

  if (config.secretArn) {
    const credentials = await getSecretCredentials(config.secretArn);
    // DB_HOST overrides the secret's host — used to route through RDS Proxy
    const host = process.env.DB_HOST || credentials.host;
    poolConfig = {
      host,
      port: credentials.port,
      database: credentials.dbname,
      user: credentials.username,
      password: credentials.password,
      max: 1,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: {
        rejectUnauthorized: false,
      },
    };
  } else {
    poolConfig = {
      host: process.env.DB_HOST || config.host,
      port: config.port || 5432,
      database: config.database || 'postgres',
      user: config.user,
      password: config.password,
      max: 1,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: process.env.NODE_ENV === 'production' ? {
        rejectUnauthorized: true,
      } : false,
    };
  }

  pool = new Pool(poolConfig);

  pool.on('error', (err) => {
    logger.error('Unexpected database pool error', err);
  });

  logger.info('Database connection pool initialized');
  return pool;
}

export function getPool(): Pool {
  if (!pool) {
    throw new DatabaseError('Database pool not initialized. Call initializePool first.');
  }
  return pool;
}

export async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const client = getPool();
  
  try {
    const result = await client.query(text, params);
    return result.rows as T[];
  } catch (error: any) {
    logger.error('Database query error', error, { query: text });
    throw new DatabaseError(error.message);
  }
}

export async function queryOne<T = any>(text: string, params?: any[]): Promise<T | null> {
  const results = await query<T>(text, params);
  return results.length > 0 ? results[0] : null;
}

export async function execute(text: string, params?: any[]): Promise<number> {
  const client = getPool();
  
  try {
    const result = await client.query(text, params);
    return result.rowCount || 0;
  } catch (error: any) {
    logger.error('Database execute error', error, { query: text });
    throw new DatabaseError(error.message);
  }
}

export async function transaction<T>(
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error: any) {
    await client.query('ROLLBACK');
    logger.error('Database transaction error', error);
    throw new DatabaseError(error.message);
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    logger.info('Database connection pool closed');
  }
}
