const SENSITIVE_KEY_PATTERN =
  /authorization|cookie|jwt|token|refresh|password|secret|phone|name|email|csrf|set-cookie/i;

const REDACTED = '[REDACTED]';

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return REDACTED;
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ') || value.split('.').length === 3 && value.length > 40) {
      return REDACTED;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value instanceof Error) {
    return {
      errorType: value.name,
      message: value.message,
    };
  }
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = REDACTED;
      } else {
        output[key] = redactValue(entry, depth + 1);
      }
    }
    return output;
  }
  return value;
}

export type LogLevel = 'info' | 'warn' | 'error';

export function formatLogEntry(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>
): string {
  const safeMeta = meta ? (redactValue(meta) as Record<string, unknown>) : undefined;
  return JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(safeMeta ?? {}),
  });
}

export const logger = {
  info(event: string, meta?: Record<string, unknown>) {
    console.info(formatLogEntry('info', event, meta));
  },
  warn(event: string, meta?: Record<string, unknown>) {
    console.warn(formatLogEntry('warn', event, meta));
  },
  error(event: string, meta?: Record<string, unknown>) {
    console.error(formatLogEntry('error', event, meta));
  },
};
