import type {
  APIGatewayProxyEvent,
  APIGatewayProxyHandler,
  Context,
} from 'aws-lambda';
import {
  gateway,
  exception,
  RevenueRepository,
  Logger,
  initializePool,
} from '@dashboard-app/core';

const logger = new Logger('RevenueHandlers');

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

export const getRevenue: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get revenue request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const repo = new RevenueRepository();
    const revenue = await repo.findAll();

    logger.info('Revenue retrieved successfully', {
      requestId,
      count: revenue.length,
    });

    return gateway.createSuccessJsonResponse(revenue, origin);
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

export const getRevenueByMonth: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get revenue by month request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const month = event.pathParameters?.month;
    if (!month) {
      throw new exception.MissingParameters('month');
    }

    const repo = new RevenueRepository();
    const revenue = await repo.findByMonth(month);

    if (!revenue) {
      throw new exception.NotFoundError('Revenue');
    }

    logger.info('Revenue retrieved successfully', { requestId, month });

    return gateway.createSuccessJsonResponse(revenue, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Revenue not found', { requestId });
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

export const upsertRevenue: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Upsert revenue request started', { requestId });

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

    if (!requestBody.month) {
      throw new exception.MissingParameters('month');
    }

    if (requestBody.revenue === undefined) {
      throw new exception.MissingParameters('revenue');
    }

    const repo = new RevenueRepository();
    const revenue = await repo.upsert({
      month: requestBody.month,
      revenue: requestBody.revenue,
    });

    logger.info('Revenue upserted successfully', { requestId, month: revenue.month });

    return gateway.createSuccessJsonResponse(revenue, origin, 201);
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

    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(
      new Error('Internal server error'),
      500,
      origin,
    );
  }
};

export const deleteRevenue: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Delete revenue request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const month = event.pathParameters?.month;
    if (!month) {
      throw new exception.MissingParameters('month');
    }

    const repo = new RevenueRepository();
    await repo.delete(month);

    logger.info('Revenue deleted successfully', { requestId, month });

    return gateway.createSuccessJsonResponse(
      { message: 'Revenue deleted successfully' },
      origin,
    );
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Revenue not found', { requestId });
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
