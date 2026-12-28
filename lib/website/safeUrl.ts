// Links typed by gym owners (security audit SEC-12). Only http and https addresses become an href; a bare domain such
// as "www.yourgym.com" gets https:// in front; anything with another scheme (javascript:, data:, mailto:) is dropped.
// The database refuses new values of that kind (064 gyms_url_guard); this covers rows saved before the rule.
export function httpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim();
  if (!v || /\s/.test(v)) return undefined;
  let candidate: string;
  if (/^https?:\/\//i.test(v)) candidate = v;
  else if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(v) || v.startsWith('/')) return undefined;   // some other scheme, or a path
  else candidate = `https://${v}`;
  try {
    const u = new URL(candidate);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') && !u.username && !u.password) return candidate;
  } catch { /* not a URL */ }
  return undefined;
}
