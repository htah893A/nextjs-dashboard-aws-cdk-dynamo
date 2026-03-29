import type {
  APIGatewayProxyEvent,
  APIGatewayProxyHandler,
  Context,
} from 'aws-lambda';
import {
  gateway,
  exception,
  DashboardRepository,
  Logger,
  initializePool,
} from '@dashboard-app/core';

const logger = new Logger('DashboardHandlers');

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
  if (!claims) throw new exception.UnauthorizedError('User not authenticated');
  const username = claims['cognito:username'];
  if (!username) throw new exception.UnauthorizedError("Username doesn't exist");
  return username;
};

const getOrigin = (event: APIGatewayProxyEvent): string | undefined =>
  event.headers?.origin || event.headers?.Origin;

export const getLatestInvoices: APIGatewayProxyHandler = async (event, context) => {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);
  try {
    await ensureDbInitialized();
    getUsername(event);
    const repo = new DashboardRepository();
    const data = await repo.getLatestInvoices();
    return gateway.createSuccessJsonResponse(data, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError)
      return gateway.createErrorJsonResponse(e, 401, origin);
    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(new Error('Internal server error'), 500, origin);
  }
};

export const getCardData: APIGatewayProxyHandler = async (event, context) => {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);
  try {
    await ensureDbInitialized();
    getUsername(event);
    const repo = new DashboardRepository();
    const data = await repo.getCardData();
    return gateway.createSuccessJsonResponse(data, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError)
      return gateway.createErrorJsonResponse(e, 401, origin);
    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(new Error('Internal server error'), 500, origin);
  }
};

export const getFilteredInvoices: APIGatewayProxyHandler = async (event, context) => {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);
  try {
    await ensureDbInitialized();
    getUsername(event);
    const query = event.queryStringParameters?.query || '';
    const page = parseInt(event.queryStringParameters?.page || '1');
    const repo = new DashboardRepository();
    const data = await repo.getFilteredInvoices(query, page);
    return gateway.createSuccessJsonResponse(data, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError)
      return gateway.createErrorJsonResponse(e, 401, origin);
    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(new Error('Internal server error'), 500, origin);
  }
};

export const getInvoicesPages: APIGatewayProxyHandler = async (event, context) => {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);
  try {
    await ensureDbInitialized();
    getUsername(event);
    const query = event.queryStringParameters?.query || '';
    const repo = new DashboardRepository();
    const totalPages = await repo.getInvoicesPageCount(query);
    return gateway.createSuccessJsonResponse({ totalPages }, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError)
      return gateway.createErrorJsonResponse(e, 401, origin);
    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(new Error('Internal server error'), 500, origin);
  }
};

export const getFilteredCustomers: APIGatewayProxyHandler = async (event, context) => {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);
  try {
    await ensureDbInitialized();
    getUsername(event);
    const query = event.queryStringParameters?.query || '';
    const repo = new DashboardRepository();
    const data = await repo.getFilteredCustomers(query);
    return gateway.createSuccessJsonResponse(data, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError)
      return gateway.createErrorJsonResponse(e, 401, origin);
    logger.error('Internal server error', e, { requestId });
    return gateway.createErrorJsonResponse(new Error('Internal server error'), 500, origin);
  }
};
