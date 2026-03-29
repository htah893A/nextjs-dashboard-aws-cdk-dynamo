import type {
  APIGatewayProxyEvent,
  APIGatewayProxyHandler,
  Context,
} from 'aws-lambda';
import {
  gateway,
  exception,
  InvoiceRepository,
  Logger,
  initializePool,
} from '@dashboard-app/core';

const logger = new Logger('InvoiceHandlers');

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

export const getInvoices: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get invoices request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const repo = new InvoiceRepository();

    const status = event.queryStringParameters?.status;
    const customerId = event.queryStringParameters?.customer_id;

    let invoices;
    if (status) {
      invoices = await repo.findByStatus(status);
    } else if (customerId) {
      invoices = await repo.findByCustomerId(customerId);
    } else {
      invoices = await repo.findAll();
    }

    logger.info('Invoices retrieved successfully', {
      requestId,
      count: invoices.length,
    });

    return gateway.createSuccessJsonResponse(invoices, origin);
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

export const getInvoiceById: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Get invoice by ID request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const invoiceId = event.pathParameters?.id;
    if (!invoiceId) {
      throw new exception.MissingParameters('id');
    }

    const repo = new InvoiceRepository();
    const invoice = await repo.findById(invoiceId);

    if (!invoice) {
      throw new exception.NotFoundError('Invoice');
    }

    logger.info('Invoice retrieved successfully', { requestId, invoiceId });

    return gateway.createSuccessJsonResponse(invoice, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Invoice not found', { requestId });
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

export const createInvoice: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Create invoice request started', { requestId });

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

    if (!requestBody.customer_id) {
      throw new exception.MissingParameters('customer_id');
    }

    if (requestBody.amount === undefined) {
      throw new exception.MissingParameters('amount');
    }

    if (!requestBody.status) {
      throw new exception.MissingParameters('status');
    }

    if (!requestBody.date) {
      throw new exception.MissingParameters('date');
    }

    const repo = new InvoiceRepository();
    const newInvoice = await repo.create({
      customer_id: requestBody.customer_id,
      amount: requestBody.amount,
      status: requestBody.status,
      date: requestBody.date,
    });

    logger.info('Invoice created successfully', { requestId, invoiceId: newInvoice.id });

    return gateway.createSuccessJsonResponse(newInvoice, origin, 201);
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

export const updateInvoice: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Update invoice request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const invoiceId = event.pathParameters?.id;
    if (!invoiceId) {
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

    const repo = new InvoiceRepository();
    const updatedInvoice = await repo.update(invoiceId, {
      customer_id: requestBody.customer_id,
      amount: requestBody.amount,
      status: requestBody.status,
      date: requestBody.date,
    });

    logger.info('Invoice updated successfully', { requestId, invoiceId });

    return gateway.createSuccessJsonResponse(updatedInvoice, origin);
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Invoice not found', { requestId });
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

export const deleteInvoice: APIGatewayProxyHandler = async function (
  event: APIGatewayProxyEvent,
  context: Context,
) {
  const requestId = context.awsRequestId;
  const origin = getOrigin(event);

  try {
    logger.info('Delete invoice request started', { requestId });

    await ensureDbInitialized();

    const username = getUsername(event);
    logger.info('User authenticated', { requestId, username });

    const invoiceId = event.pathParameters?.id;
    if (!invoiceId) {
      throw new exception.MissingParameters('id');
    }

    const repo = new InvoiceRepository();
    await repo.delete(invoiceId);

    logger.info('Invoice deleted successfully', { requestId, invoiceId });

    return gateway.createSuccessJsonResponse(
      { message: 'Invoice deleted successfully' },
      origin,
    );
  } catch (e: any) {
    if (e instanceof exception.UnauthorizedError) {
      logger.warn('Unauthorized access attempt', { requestId });
      return gateway.createErrorJsonResponse(e, 401, origin);
    }

    if (e instanceof exception.NotFoundError) {
      logger.warn('Invoice not found', { requestId });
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
