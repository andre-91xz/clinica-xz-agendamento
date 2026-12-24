export class DomainError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends DomainError {
  constructor(message = 'Dados inválidos.') {
    super(message, 'VALIDATION_ERROR', 400);
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = 'Sessão inválida ou expirada.') {
    super(message, 'UNAUTHORIZED', 401);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = 'Requisição bloqueada por proteção de origem ou CSRF.') {
    super(message, 'FORBIDDEN', 403);
  }
}

export class PermissionDeniedError extends DomainError {
  constructor(message = 'Recurso não encontrado.') {
    super(message, 'NOT_FOUND', 404);
  }
}

export class ResourceNotFoundError extends DomainError {
  constructor(message = 'Recurso não encontrado.') {
    super(message, 'NOT_FOUND', 404);
  }
}

export class ConflictError extends DomainError {
  constructor(message = 'Conflito ao processar operação.') {
    super(message, 'CONFLICT', 409);
  }
}

export class PayloadTooLargeError extends DomainError {
  constructor(message = 'O corpo da requisição excede o limite de 16 KB.') {
    super(message, 'PAYLOAD_TOO_LARGE', 413);
  }
}

export class RateLimitExceededError extends DomainError {
  constructor(
    public readonly retryAfterSeconds: number,
    message = 'Muitas requisições em sequência. Aguarde alguns instantes e tente novamente.'
  ) {
    super(message, 'RATE_LIMIT_EXCEEDED', 429);
  }
}

export class ServiceUnavailableError extends DomainError {
  constructor(message = 'Serviço temporariamente indisponível. Tente novamente em instantes.') {
    super(message, 'SERVICE_UNAVAILABLE', 503);
  }
}
