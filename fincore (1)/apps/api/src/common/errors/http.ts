import type { Response } from "express";
import type { ZodError } from "zod";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = "HttpError";
  }
}

export function validationError(error: ZodError): HttpError {
  return new HttpError(400, "VALIDATION_FAILED", "Validation failed", error.flatten());
}

export function sendError(response: Response, error: unknown, requestId: string): void {
  const normalized = error instanceof HttpError ? error : new HttpError(500, "INTERNAL_ERROR", "An unexpected error occurred");
  response.status(normalized.status).json({ success: false, error: { code: normalized.code, message: normalized.message, requestId, ...(normalized.details ? { details: normalized.details } : {}) } });
}
