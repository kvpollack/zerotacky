// Security headers (audit SEC-04). The enforced set cannot break a page: no framing, no MIME sniffing, a trimmed
// referrer, no plugins, no <base> hijack. The full content policy ships as Report-Only first, so a browser console
// shows what it would block (Supabase REST / auth / realtime / storage and same-origin Vercel Analytics are allowed)
// before it is enforced.
const supabaseOrigin = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin } catch { return '' }
})()
const supabaseWs = supabaseOrigin.replace(/^http/, 'ws')
export const ENFORCED_CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
export const REPORT_ONLY_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabaseOrigin}`.trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${supabaseOrigin} ${supabaseWs}`.replace(/\s+/g, ' ').trim(),
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join('; ')
export const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: ENFORCED_CSP },
  { key: 'Content-Security-Policy-Report-Only', value: REPORT_ONLY_CSP },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  // SEC-16: type errors fail the build (ignoreBuildErrors was on until 12/28).
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }]
  },
  images: {
    unoptimized: true,
  },
  // Satori fonts for the share cards (lib/website/og.tsx) are read from disk at request time; trace them into both lambdas.
  outputFileTracingIncludes: {
    '/shows/[slug]/opengraph-image': ['./lib/website/fonts/*.ttf'],
    '/m/[slug]/opengraph-image': ['./lib/website/fonts/*.ttf'],
    '/shows/[slug]/card/[athleteId]/route': ['./lib/website/fonts/*.ttf'],
  },
  // dev only: lets a second "phone" (127.0.0.1) hit the same dev server for sync smoke tests
  allowedDevOrigins: ['127.0.0.1'],
  // 11/2: the 10/16 field-test links used /m/strongfest-2026; the real meet was published as all-out-strongfest-2026
  // and the demo fixture that held the old slug is now riverside-iron-fest-2026. Send old links to the real meet.
  async redirects() {
    return ['m', 'shows', 'register'].map((p) => ({
      source: `/${p}/strongfest-2026`,
      destination: `/${p}/all-out-strongfest-2026`,
      permanent: true,
    }))
  },
}

export default nextConfig
