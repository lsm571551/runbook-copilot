/**
 * Result helpers shared by the Forge function handlers and the panel resolver.
 * Kept free of Forge imports so they can be unit tested outside the platform.
 */

import { AppError } from './service.js';

/** Forge passes inputs as `event.payload`; local tests call handlers directly. */
export function inputOf(event) {
  if (event && typeof event === 'object' && event.payload && typeof event.payload === 'object') return event.payload;
  return event ?? {};
}

export function failure(error) {
  if (error instanceof AppError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        status: error.status,
        details: error.details ?? null,
      },
    };
  }
  return {
    ok: false,
    error: {
      code: 'unexpected_error',
      message: error?.message ?? 'Unexpected error.',
    },
  };
}
