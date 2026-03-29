import type {
  APIGatewayProxyEvent,
  APIGatewayProxyHandler,
  Context,
} from 'aws-lambda';
import {
  gateway,
  exception,
  UserRepository,
  Logger,
  initializePool,
} from '@dashboard-app/core';

const logger = new Logger('UserHandlers');

const { DB_SECRET_ARN } = process.env;

if (!DB_SECRET_ARN) {
  throw new exception.MissingEnvironmentVariable('DB_SECRET_ARN');
}

let dbInitialized = false;

async function ensureDbInitialized() {
  if (!dbInitialized) {
    await initializePool({ secretArn: DB_SECRET_ARN });
    dbInitialized = true;
  }
}

const getUsername = (event: APIGatewayProxyEvent): string => {
  const claims = event.requestContext.authorizer?.claims;
  if (!claims) {
    throw new exception.UnauthorizedError('User not authenticated');
  }

  const username = claims['cognito:username'];
  if (!username) {
    throw new exception.UnauthorizedError("Username doesn't exist");
  }
  return username;
};

const getOrigin = (event: APIGatewayProxyEvent): string | undefined => {
  return event.headers?.origin || event.headers?.Origin;
};

export const getUsers: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get users request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const userRepo = new UserRepository();
    const users = await userRepo.findAll();

    logger.info('Users retrieved successfully', {
      requestId,
      count: users.length,
    });

    return gateway.createSuccessJsonResponse(users, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(
      new Error('Internal server error'),
      500,
      origin,
    );
  }
};

export const getUserById: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get user by ID request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const userId = event.pathParameters?.id;
    if (!userId) {
      throw new exception.MissingParameters('id');
    }

    const userRepo = new UserRepository();
    const user = await userRepo.findById(userId);

    if (!user) {
      throw new exception.NotFoundError('User');
    }

    logger.info('User retrieved successfully', { requestId, userId });

    return gateway.createSuccessJsonResponse(user, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('User not found', { requestId });
      return gateway.createErrorJsonResponse(e, 404, origin);
    }

    if (e instanceof exception.MissingParameters) {
      logger.warn('Bad request', { requestId, error: e.message });
      return gateway.createErrorJsonResponse(e, 400, origin);
    }

    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(
      new Error('Internal server error'),
      500,
      origin,
    );
  }
};

export const createUser: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Create user request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    if (!event.body) {
      throw new exception.MissingBodyData();
    }

    let requestBody;
    try {
      requestBody = JSON.parse(event.body);
    } catch (error) {
      throw new exception.InvalidJsonError('Request body is not valid JSON');
    }

    if (!requestBody.name) {
      throw new exception.MissingParameters('name');
    }

    if (!requestBody.email) {
      throw new exception.MissingParameters('email');
    }

    if (!requestBody.password) {
      throw new exception.MissingParameters('password');
    }

    const userRepo = new UserRepository();
    const newUser = await userRepo.create({
      name: requestBody.name,
      email: requestBody.email,
      password: requestBody.password,
    });

    logger.info('User created successfully', { requestId, userId: newUser.id });

    return gateway.createSuccessJsonResponse(newUser, origin, 201);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (
      e instanceof exception.MissingBodyData ||
      e instanceof exception.MissingParameters ||
      e instanceof exception.InvalidJsonError
    ) {
      logger.warn('Bad request', { requestId, error: e.message });
      return gateway.createErrorJsonResponse(e, 400, origin);
    }

    if (e instanceof exception.DatabaseError && e.message.includes('already exists')) {
      logger.warn('Duplicate user creation attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 409, origin);
    }

    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(
      new Error('Internal server error'),
      500,
      origin,
    );
  }
};

export const updateUser: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Update user request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const userId = event.pathParameters?.id;
    if (!userId) {
      throw new exception.MissingParameters('id');
    }

    if (!event.body) {
      throw new exception.MissingBodyData();
    }

    let requestBody;
    try {
      requestBody = JSON.parse(event.body);
    } catch (error) {
      throw new exception.InvalidJsonError('Request body is not valid JSON');
    }

    const userRepo = new UserRepository();
    const updatedUser = await userRepo.update(userId, {
      name: requestBody.name,
      email: requestBody.email,
      password: requestBody.password,
    });

    logger.info('User updated successfully', { requestId, userId });

    return gateway.createSuccessJsonResponse(updatedUser, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('User not found', { requestId });
      return gateway.createErrorJsonResponse(e, 404, origin);
    }

    if (
      e instanceof exception.MissingBodyData ||
      e instanceof exception.MissingParameters ||
      e instanceof exception.InvalidJsonError
    ) {
      logger.warn('Bad request', { requestId, error: e.message });
      return gateway.createErrorJsonResponse(e, 400, origin);
    }

    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(
      new Error('Internal server error'),
      500,
      origin,
    );
  }
};

export const deleteUser: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Delete user request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const userId = event.pathParameters?.id;
    if (!userId) {
      throw new exception.MissingParameters('id');
    }

    const userRepo = new UserRepository();
    await userRepo.delete(userId);

    logger.info('User deleted successfully', { requestId, userId });

    return gateway.createSuccessJsonResponse(
      { message: 'User deleted successfully' },
      origin,
    );
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('User not found', { requestId });
      return gateway.createErrorJsonResponse(e, 404, origin);
    }

    if (e instanceof exception.MissingParameters) {
      logger.warn('Bad request', { requestId, error: e.message });
      return gateway.createErrorJsonResponse(e, 400, origin);
    }

    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(
      new Error('Internal server error'),
      500,
      origin,
    );
  }
};
