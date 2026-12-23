export class AppError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.details = details;
  }
}

export function notFound(what: string): never {
  throw new AppError(`${what} not found`, 404);
}

export function badRequest(message: string, details?: unknown): never {
  throw new AppError(message, 400, details);
}
