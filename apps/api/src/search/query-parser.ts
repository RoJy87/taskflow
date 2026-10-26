export interface QueryFilter {
  field: string;
  value: string;
  negated: boolean;
  raw: string;
}

export interface ParsedQuery {
  text: string;
  terms: string[];
  filters: QueryFilter[];
}

export const SUPPORTED_FIELDS = [
  'status',
  'assignee',
  'author',
  'priority',
  'label',
  'sprint',
  'project',
  'due',
  'created',
  'updated',
  'parent',
] as const;

/**
 * Разбор языка запросов: `status:open assignee:me priority:high label:"bug fix" login`.
 * Поддерживает кавычки, отрицание (`-status:done`) и свободный текст.
 * Неизвестное поле не ошибка — трактуется как свободный текст (прощаем опечатки).
 */
export function parseQuery(input: string): ParsedQuery {
  const filters: QueryFilter[] = [];
  const freeText: string[] = [];

  const tokens = tokenize(input);
  for (const token of tokens) {
    let negated = false;
    let body = token;
    if (body.startsWith('-') && body.length > 1) {
      negated = true;
      body = body.slice(1);
    }

    const separator = body.indexOf(':');
    if (separator > 0) {
      const field = body.slice(0, separator).toLowerCase();
      let value = body.slice(separator + 1);
      if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
        value = value.slice(1, -1);
      }
      if ((SUPPORTED_FIELDS as readonly string[]).includes(field) && value.length > 0) {
        filters.push({ field, value, negated, raw: token });
        continue;
      }
    }
    freeText.push(body);
  }

  return {
    text: freeText.join(' ').trim(),
    terms: freeText,
    filters,
  };
}

function tokenize(input: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (const char of input.trim()) {
    if (char === '"') {
      inQuotes = !inQuotes;
      current += char;
      continue;
    }
    if (/\s/.test(char) && !inQuotes) {
      if (current) result.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current) result.push(current);
  return result;
}
