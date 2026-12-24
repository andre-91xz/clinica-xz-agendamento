import type { z } from 'zod';
import { PayloadTooLargeError, ValidationError } from '@/domain/auth/errors';

export const MAX_JSON_BODY_BYTES = 16 * 1024;

export async function assertBodySizeWithinLimit(
  request: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<string> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  const rawText = await request.text();
  if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
    throw new PayloadTooLargeError();
  }

  return rawText;
}

export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<T> {
  const rawText = await assertBodySizeWithinLimit(request, maxBytes);
  if (!rawText.trim()) {
    throw new ValidationError('Corpo JSON obrigatório.');
  }

  let jsonValue: unknown;
  try {
    jsonValue = JSON.parse(rawText);
  } catch {
    throw new ValidationError('Formato JSON inválido.');
  }

  const parsed = schema.safeParse(jsonValue);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const message = firstIssue?.message
      ? `Dados inválidos: ${firstIssue.message}`
      : 'Dados inválidos.';
    throw new ValidationError(message);
  }

  return parsed.data;
}
