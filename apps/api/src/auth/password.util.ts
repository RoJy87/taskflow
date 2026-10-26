import * as bcrypt from 'bcryptjs';

const ROUNDS = 12;

// Небольшой список самых частых паролей: политика «минимум 10 символов» сама
// по себе пропускает "password123", а такие аккаунты ломают brute-force'ом.
const COMMON_PASSWORDS = new Set([
  'password123',
  'password1234',
  'qwerty12345',
  '1234567890',
  '12345678910',
  'letmein1234',
  'welcome1234',
  'admin12345',
  'iloveyou123',
  'taskflow123',
]);

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function passwordProblem(plain: string): string | null {
  if (plain.length < 10) return 'Password must be at least 10 characters long';
  if (plain.length > 200) return 'Password must be at most 200 characters long';
  if (!/[a-zA-Z]/.test(plain)) return 'Password must contain at least one letter';
  if (!/[0-9]/.test(plain)) return 'Password must contain at least one digit';
  if (COMMON_PASSWORDS.has(plain.toLowerCase())) return 'This password is too common';
  return null;
}
