import type {
  APIGatewayProxyEvent,
  APIGatewayProxyHandler,
  Context,
} from 'aws-lambda';
import {
  gateway,
  exception,
  CustomerRepository,
  Logger,
  initializePool,
} from '@dashboard-app/core';

const logger = new Logger('CustomerHandlers');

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

export const getCustomers: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get customers request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const repo = new CustomerRepository();
    const customers = await repo.findAll();

    logger.info('Customers retrieved successfully', {
      requestId,
      count: customers.length,
    });

    return gateway.createSuccessJsonResponse(customers, origin);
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

export const getCustomerById: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get customer by ID request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const customerId = event.pathParameters?.id;
    if (!customerId) {
      throw new exception.MissingParameters('id');
    }

    const repo = new CustomerRepository();
    const customer = await repo.findById(customerId);

    if (!customer) {
      throw new exception.NotFoundError('Customer');
    }

    logger.info('Customer retrieved successfully', { requestId, customerId });

    return gateway.createSuccessJsonResponse(customer, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Customer not found', { requestId });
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

export const createCustomer: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Create customer request started', { requestId });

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

    if (!requestBody.image_url) {
      throw new exception.MissingParameters('image_url');
    }

    const repo = new CustomerRepository();
    const newCustomer = await repo.create({
      name: requestBody.name,
      email: requestBody.email,
      image_url: requestBody.image_url,
    });

    logger.info('Customer created successfully', { requestId, customerId: newCustomer.id });

    return gateway.createSuccessJsonResponse(newCustomer, origin, 201);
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
      logger.warn('Duplicate customer creation attempt', { requestId });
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

export const updateCustomer: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Update customer request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const customerId = event.pathParameters?.id;
    if (!customerId) {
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

    const repo = new CustomerRepository();
    const updatedCustomer = await repo.update(customerId, {
      name: requestBody.name,
      email: requestBody.email,
      image_url: requestBody.image_url,
    });

    logger.info('Customer updated successfully', { requestId, customerId });

    return gateway.createSuccessJsonResponse(updatedCustomer, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Customer not found', { requestId });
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

export const deleteCustomer: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Delete customer request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const customerId = event.pathParameters?.id;
    if (!customerId) {
      throw new exception.MissingParameters('id');
    }

    const repo = new CustomerRepository();
    await repo.delete(customerId);

    logger.info('Customer deleted successfully', { requestId, customerId });

    return gateway.createSuccessJsonResponse(
      { message: 'Customer deleted successfully' },
      origin,
    );
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Customer not found', { requestId });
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
