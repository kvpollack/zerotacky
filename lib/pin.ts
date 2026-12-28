// Admin PINs (064, security audit SEC-01). Every meet used to start on the same PIN, 1050, which is printed in this
// public repo; the server now refuses it. New meets draw a random 6-digit PIN here, and the Setup field shows it.

export const RETIRED_DEFAULT_PIN = '1050';

export const RETIRED_PIN_NOTE =
  'PIN 1050 was the starting PIN for every meet and is no longer accepted. Enter a different PIN before publishing.';

/** A uniformly random 6-digit PIN from the platform's cryptographic source. Never the retired default (it has 4 digits). */
export function randomPin(): string {
  const buf = new Uint32Array(1);
  const limit = 4_294_000_000;   // largest multiple of 1,000,000 below 2^32: values at or above it are redrawn, so no digit is favoured
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1_000_000).padStart(6, '0');
  }
}

/** What the server accepts: 4 to 6 digits and not the retired default. */
export function isAcceptablePin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^[0-9]{4,6}$/.test(pin) && pin !== RETIRED_DEFAULT_PIN;
}
