import type { APIGatewayProxyResult } from 'aws-lambda';

const getCorsHeaders = (origin?: string): Record<string, string> => {
  const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',') || [];
  
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  };

  if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'GET,POST,PUT,DELETE,OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token';
  }

  return headers;
};

export const createSuccessJsonResponse = (
  data: any,
  origin?: string,
  statusCode: number = 200,
): APIGatewayProxyResult => {
  return {
    statusCode,
    headers: getCorsHeaders(origin),
    body: JSON.stringify(data),
  };
};

export const createErrorJsonResponse = (
  error: Error,
  statusCode: number = 500,
  origin?: string,
): APIGatewayProxyResult => {
  return {
    statusCode,
    headers: getCorsHeaders(origin),
    body: JSON.stringify({
      error: error.message || 'Internal server error',
      statusCode,
    }),
  };
};
