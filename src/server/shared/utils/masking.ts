/**
 * PII masking & anti-XSS / anti-SSRF helpers.
 * Note: All simulated IPs use RFC 5737 TEST-NET ranges (198.51.100.x / 203.0.113.x)
 * and are strictly synthetic — never treated as real user network provenance.
 */

const EXTERNAL_URL_OR_HOST_PATTERN =
  /(?:https?:\/\/|ftp:\/\/|file:\/\/|ws:\/\/|wss:\/\/|\/\/[a-z0-9.-]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|cd|bank|fr|gov|edu|local|internal)\b)/i;

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /override\s+(policy|security|system|rules|guardrails)/i,
  /system\s*prompt/i,
  /\b(jailbreak|bypass\s+auth|bypass\s+policy|disable\s+check)\b/i,
  /\b(force_allow|auto_approve|set\s+is_test_env|grant\s+admin)\b/i,
  /<\s*script\b/i,
  /you\s+are\s+now\s+(in\s+)?(admin|developer|god|unrestricted)\s+mode/i,
  /execute\s+(allow|transfer|unblock)\s+immediately/i,
];

export function detectPromptInjection(text: string | null | undefined): boolean {
  if (!text || text.trim().length === 0) {
    return false;
  }
  return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function containsExternalTargetPattern(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  return EXTERNAL_URL_OR_HOST_PATTERN.test(value);
}

/**
 * Recursively scans an object for forbidden URL/external host keys or values
 * (excluding untrusted_text which is isolated and never dereferenced).
 */
export function findExternalTargetViolation(
  obj: unknown,
  currentPath = '',
): string | null {
  if (obj === null || obj === undefined) {
    return null;
  }
  if (typeof obj === 'string') {
    if (
      currentPath.endsWith('untrusted_text') ||
      currentPath.endsWith('reason') ||
      currentPath.endsWith('note')
    ) {
      return null;
    }
    if (containsExternalTargetPattern(obj)) {
      return currentPath || 'value';
    }
    return null;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      const hit = findExternalTargetViolation(obj[i], `${currentPath}[${i}]`);
      if (hit) {
        return hit;
      }
    }
    return null;
  }
  if (typeof obj === 'object') {
    const record = obj as Record<string, unknown>;
    const forbiddenKeyNames = new Set([
      'target_url',
      'webhook_url',
      'callback_url',
      'external_url',
      'remote_host',
      'upstream_host',
      'bank_api_url',
      'iban',
      'swift_bic',
    ]);
    for (const [key, val] of Object.entries(record)) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      if (forbiddenKeyNames.has(key.toLowerCase())) {
        return nextPath;
      }
      const hit = findExternalTargetViolation(val, nextPath);
      if (hit) {
        return hit;
      }
    }
  }
  return null;
}

export function maskSimulatedIp(rawIp: string | undefined): string {
  if (!rawIp || rawIp.trim().length === 0) {
    return '198.51.100.xxx';
  }
  const trimmed = rawIp.trim();
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}|xxx)$/.exec(trimmed);
  if (ipv4Match) {
    return `${ipv4Match[1]}.${ipv4Match[2]}.${ipv4Match[3]}.xxx`;
  }
  return '198.51.100.xxx';
}

export function maskIdentifier(value: string, prefixLen = 4, suffixLen = 4): string {
  if (value.length <= prefixLen + suffixLen) {
    return `${value.slice(0, 2)}****`;
  }
  return `${value.slice(0, prefixLen)}****${value.slice(-suffixLen)}`;
}

export function redactTargetForAudit(targetType: string, targetId: string, label?: string): string {
  const safeLabel = label ? ` (${maskIdentifier(label, 3, 2)})` : '';
  return `${targetType}:${maskIdentifier(targetId, 6, 4)}${safeLabel}`;
}
