/**
 * The safety net for logs and traces (docs/PRIVACY.md): replaces what looks like an email address or a
 * bearer token before a line is written. Code shouldn't log personal data in the first place (AGENTS.md);
 * this catches the slip, such as an error message that quotes a user's email.
 */
// The local part takes every character an email address allows (RFC 5322 atext and dots), at most 64
// of them, as an address may have: unbounded, a long run of those characters with no "@" made every
// line take time quadratic in its length (CodeQL js/polynomial-redos; 40,000 of them took 0.75 s).
const EMAIL = /[\w.!#$%&'*+/=?^`{|}~-]{1,64}@[\w-]+(?:\.[\w-]+)+/g;
const BEARER = /\b(Bearer\s+)[\w.~+/-]+=*/gi;

export function redactPersonalData(text: string): string {
  return text.replace(EMAIL, "[email]").replace(BEARER, "$1[token]");
}
