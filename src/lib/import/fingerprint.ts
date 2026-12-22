import { createHash } from 'node:crypto';
import { BUSINESS_TZ } from '../format';

/** Must equal public._so_fingerprint (a parity test compares them): md5(phone digits | lower(name) | Cairo day | lower(description)). */
export function fingerprint(name: string, phone: string, receivedIso: string, description: string): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(receivedIso));
  const n = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return createHash('md5').update(`${phone.replace(/\D/g, '')}|${n(name)}|${day}|${n(description)}`).digest('hex');
}
