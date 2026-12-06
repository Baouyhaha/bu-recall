export function uid(prefix = 'id'): string {
  const random = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function startOfLocalDay(input: Date): Date {
  const d = new Date(input);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function addCalendarDays(input: Date, days: number): Date {
  const d = startOfLocalDay(input);
  d.setDate(d.getDate() + days);
  return d;
}

export function addMinutes(input: Date, minutes: number): Date {
  return new Date(input.getTime() + minutes * 60_000);
}

export function localDateKey(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDue(iso: string): string {
  const due = new Date(iso);
  const now = new Date();
  const diffMs = due.getTime() - now.getTime();
  const absMin = Math.round(Math.abs(diffMs) / 60000);
  if (absMin < 1) return diffMs <= 0 ? 'Đến hạn' : 'Sắp đến hạn';
  if (absMin < 60) return diffMs <= 0 ? `Quá hạn ${absMin} phút` : `${absMin} phút nữa`;
  const absHour = Math.round(absMin / 60);
  if (absHour < 24) return diffMs <= 0 ? `Quá hạn ${absHour} giờ` : `${absHour} giờ nữa`;
  const absDay = Math.round(absHour / 24);
  return diffMs <= 0 ? `Quá hạn ${absDay} ngày` : `${absDay} ngày nữa`;
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(iso));
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function clampText(value: string, max = 140): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
