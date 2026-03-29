export class AppException extends Error {
  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class MissingEnvironmentVariable extends AppException {
  constructor(variableName: string) {
    super(`Missing environment variable: ${variableName}`);
  }
}

export class MissingBodyData extends AppException {
  constructor() {
    super('Request body is missing');
  }
}

export class MissingParameters extends AppException {
  constructor(paramName: string) {
    super(`Missing required parameter: ${paramName}`);
  }
}

export class InvalidParameters extends AppException {
  constructor(message: string) {
    super(`Invalid parameter: ${message}`);
  }
}

export class InvalidJsonError extends AppException {
  constructor(message: string) {
    super(message);
  }
}

export class UnauthorizedError extends AppException {
  constructor(message: string) {
    super(message);
  }
}

export class DatabaseError extends AppException {
  constructor(message: string) {
    super(`Database error: ${message}`);
  }
}

export class NotFoundError extends AppException {
  constructor(resource: string) {
    super(`Resource not found: ${resource}`);
  }
}
