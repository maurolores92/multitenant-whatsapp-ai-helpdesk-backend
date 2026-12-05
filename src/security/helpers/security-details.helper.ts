const SENSITIVE_PATTERNS: RegExp[] = [
  /((?:password|passwd|pwd|token|secret|authorization|api[_-]?key)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi,
  /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
];

/** Oculta credenciales/tokens en textos que se guardan en la telemetría. */
export function maskSensitiveText(
  input?: string | null,
  maxLen = 2000,
): string | undefined {
  if (!input) return undefined;
  let text = String(input).trim();
  if (!text) return undefined;
  for (const pattern of SENSITIVE_PATTERNS) {
    text = text.replace(pattern, '$1[OCULTO]');
  }
  return text.slice(0, maxLen);
}

/**
 * Serializa `details` como JSON `{ message, role? }`, el formato que leen
 * los detectores de HelpCopies Monitor.
 */
export function buildSecurityDetails(
  message?: string | null,
  extra?: { role?: string | null },
): string | null {
  const safeMessage = maskSensitiveText(message);
  const safeRole = maskSensitiveText(extra?.role, 50);
  if (!safeMessage && !safeRole) return null;
  return JSON.stringify({
    message: safeMessage || '',
    ...(safeRole ? { role: safeRole } : {}),
  });
}
