/**
 * Парсер @упоминаний. Поддерживает @localpart и @email.
 * Возвращает токены без символа @; разрешение в userId — в сервисе,
 * потому что список участников зависит от организации.
 */
export function createMentionResolver(body: string): () => string[] {
  return () => {
    const matches = body.match(/@([a-zA-Z0-9._%+-]+(?:@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})?)/g) ?? [];
    const tokens = matches.map((match) => match.slice(1));
    return [...new Set(tokens)];
  };
}
