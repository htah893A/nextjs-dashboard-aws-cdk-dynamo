import { query, queryOne, execute } from '../database';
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
  async findAll(): Promise<User[]> {
    try {
      logger.debug('Finding all users');
      const users = await query<User>(
        'SELECT id, name, email, password FROM users ORDER BY name ASC'
      );
      logger.debug('Found users', { count: users.length });
      return users;
    } catch (error) {
      logger.error('Failed to find all users', error);
      throw new DatabaseError('Failed to retrieve users');
    }
  }

  async findById(id: string): Promise<User | null> {
    try {
      logger.debug('Finding user by ID', { id });
      return await queryOne<User>(
        'SELECT id, name, email, password FROM users WHERE id = $1',
        [id]
      );
    } catch (error) {
      logger.error('Failed to find user by ID', error, { id });
      throw new DatabaseError('Failed to retrieve user');
    }
  }

  async findByEmail(email: string): Promise<User | null> {
    try {
      logger.debug('Finding user by email', { email });
      return await queryOne<User>(
        'SELECT id, name, email, password FROM users WHERE email = $1',
        [email]
      );
    } catch (error) {
      logger.error('Failed to find user by email', error, { email });
      throw new DatabaseError('Failed to retrieve user');
    }
  }

  async create(input: CreateUserInput): Promise<User> {
    try {
      logger.debug('Creating user', { name: input.name });
      const user = await queryOne<User>(
        `INSERT INTO users (name, email, password)
         VALUES ($1, $2, $3)
         RETURNING id, name, email, password`,
        [input.name, input.email, input.password]
      );

      if (!user) {
        throw new DatabaseError('Failed to create user - no data returned');
      }

      logger.info('User created successfully', { id: user.id });
      return user;
    } catch (error: any) {
      if (error.code === '23505') {
        logger.warn('Duplicate user creation attempt', { email: input.email });
        throw new DatabaseError('User with this email already exists');
      }
      logger.error('Failed to create user', error);
      throw new DatabaseError('Failed to create user');
    }
  }

  async update(id: string, input: UpdateUserInput): Promise<User> {
    try {
      logger.debug('Updating user', { id });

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

      if (input.password !== undefined) {
        setClauses.push(`password = $${paramIndex++}`);
        values.push(input.password);
      }

      if (setClauses.length === 0) {
        throw new DatabaseError('No fields to update');
      }

      values.push(id);

      const user = await queryOne<User>(
        `UPDATE users SET ${setClauses.join(', ')}
         WHERE id = $${paramIndex}
         RETURNING id, name, email, password`,
        values
      );

      if (!user) {
        throw new NotFoundError('User');
      }

      logger.info('User updated successfully', { id: user.id });
      return user;
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to update user', error, { id });
      throw new DatabaseError('Failed to update user');
    }
  }

  async delete(id: string): Promise<void> {
    try {
      logger.debug('Deleting user', { id });
      const rowCount = await execute('DELETE FROM users WHERE id = $1', [id]);

      if (rowCount === 0) {
        throw new NotFoundError('User');
      }

      logger.info('User deleted successfully', { id });
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      logger.error('Failed to delete user', error, { id });
      throw new DatabaseError('Failed to delete user');
    }
  }
}
