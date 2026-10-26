import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { AppException } from '../common/errors/app-exception';

/**
 * SSRF-защита: webhook не должен уметь ходить во внутреннюю сеть
 * (метаданные облака 169.254.169.254, localhost-сервисы, RFC1918).
 * Проверяем и литеральные IP, и результат DNS-резолва (простая защита от
 * DNS-rebinding: соединение идёт по тому же hostname, повторная проверка — при доставке).
 */
export async function assertDeliverableUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw AppException.badRequest('Webhook URL is not a valid URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw AppException.badRequest('Webhook URL must use http or https');
  }
  if (url.username || url.password) {
    throw AppException.badRequest('Webhook URL must not contain credentials');
  }

  const allowPrivate = process.env.ALLOW_PRIVATE_WEBHOOKS === 'true';
  if (allowPrivate) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isPrivateIp(host)) throw AppException.badRequest('Webhook URL must not point to a private address');
    return url;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw AppException.badRequest('Webhook URL must not point to a private address');
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw AppException.badRequest('Webhook host could not be resolved');
  }
  if (!addresses.length) throw AppException.badRequest('Webhook host could not be resolved');
  for (const { address } of addresses) {
    if (isPrivateIp(address)) {
      throw AppException.badRequest('Webhook URL must not resolve to a private address');
    }
  }
  return url;
}

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('::ffff:')) return isPrivateIp(normalized.slice(7));
  return false;
}
