const SECRET_RULES: Array<[RegExp, string]> = [
  // PEM Private Keys
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED_PRIVATE_KEY]",
  ],
  // JSON Web Tokens (JWT)
  [
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    "[REDACTED_JWT]",
  ],
  // Google Gemini / AI Studio API Keys
  [/\bAIzaSy[A-Za-z0-9_-]{33}\b/g, "[REDACTED_GOOGLE_API_KEY]"],
  // Anthropic API Keys
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_ANTHROPIC_API_KEY]"],
  // OpenAI API Keys
  [/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_OPENAI_API_KEY]"],
  // GitHub Tokens (classic & fine-grained)
  [
    /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    "[REDACTED_GITHUB_TOKEN]",
  ],
  // Slack Tokens
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]"],
  // AWS Access Key IDs
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_ACCESS_KEY]"],
  // Generic Bearer Tokens
  [/Bearer\s+[A-Za-z0-9_\-\.]{20,}/gi, "Bearer [REDACTED_TOKEN]"],
  // Email addresses (strict TLD class without literal pipe)
  [
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g,
    "[REDACTED_EMAIL]",
  ],
];

/**
 * Masks common secrets, tokens, private keys, JWTs, and emails.
 */
export function redactSecrets(text: string): string {
  if (!text) return "";
  let result = text;
  for (const [pattern, replacement] of SECRET_RULES) {
    result = result.replace(pattern, replacement);
  }
  return result;
}