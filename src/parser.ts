export interface ParsedCardInput {
  front: string;
  back: string;
  tags: string[];
  draft: boolean;
  sourceLine: number;
}

export interface ParseIssue {
  line: number;
  text: string;
  reason: string;
}

export interface BulkParseResult {
  cards: ParsedCardInput[];
  issues: ParseIssue[];
}

export function parseTags(value: string): string[] {
  const tags = new Set<string>();
  for (const part of value.split(/[\s,]+/)) {
    const cleaned = part.replace(/^#/, '').trim().toLowerCase();
    if (cleaned) tags.add(cleaned);
  }
  return [...tags];
}

export function extractInlineTags(value: string): { text: string; tags: string[] } {
  const tags: string[] = [];
  const text = value.replace(/#([\p{L}\p{N}_-]+)/gu, (_match, tag: string) => {
    tags.push(tag.toLowerCase());
    return '';
  });
  return { text: text.replace(/\s+/g, ' ').trim(), tags: [...new Set(tags)] };
}

export function parseBulkCards(text: string, defaultTags: string[] = []): BulkParseResult {
  const cards: ParsedCardInput[] = [];
  const issues: ParseIssue[] = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;
    const separator = line.indexOf('|');
    if (separator === -1) {
      issues.push({
        line: index + 1,
        text: line,
        reason: 'Thiếu dấu | để tách Mặt trước và Mặt sau.'
      });
      return;
    }

    const front = line.slice(0, separator).trim();
    const backRaw = line.slice(separator + 1).trim();
    const extracted = extractInlineTags(backRaw);
    const back = extracted.text;
    const tags = [...new Set([...defaultTags, ...extracted.tags])];

    if (!front) {
      issues.push({ line: index + 1, text: line, reason: 'Thiếu Mặt trước.' });
      return;
    }

    cards.push({
      front,
      back,
      tags,
      draft: back.length === 0,
      sourceLine: index + 1
    });
  });

  return { cards, issues };
}
