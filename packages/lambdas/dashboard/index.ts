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
} from '@dashboard-app/core';

const logger = new Logger('DashboardHandlers');

const { TABLE_NAME } = process.env;

if (!TABLE_NAME) {
  throw new exception.MissingEnvironmentVariable('TABLE_NAME');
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
