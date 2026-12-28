import type { FinalizedPlan } from '../../shared/types.ts';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function escapeIcs(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsLocal(d: Date): string {
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `T${pad(d.getHours())}${pad(d.getMinutes())}00`
  );
}

function parseDateAndTime(
  plan: FinalizedPlan,
  fallbackDates: string[]
): { start: Date; end: Date } {
  // Try YYYY-MM-DD from fallbackDates matching month/day in dateLabel
  const mdMatch = plan.dateLabel.match(/(\d{1,2})\s*[月/.-]\s*(\d{1,2})/);
  const baseYear = fallbackDates[0]
    ? Number(fallbackDates[0].slice(0, 4))
    : new Date().getFullYear();

  let year = baseYear;
  let month = new Date().getMonth() + 1;
  let day = new Date().getDate();

  if (mdMatch) {
    month = Number(mdMatch[1]);
    day = Number(mdMatch[2]);
    const matchedIso = fallbackDates.find((iso) => {
      const parts = iso.split('-').map(Number);
      return parts[1] === month && parts[2] === day;
    });
    if (matchedIso) {
      year = Number(matchedIso.slice(0, 4));
    }
  } else if (fallbackDates[0]) {
    const parts = fallbackDates[0].split('-').map(Number);
    year = parts[0];
    month = parts[1];
    day = parts[2];
  }

  const timeMatch = plan.timeRange.match(/(\d{1,2}):(\d{2})\s*[–—\-~至]\s*(\d{1,2}):(\d{2})/);
  const sH = timeMatch ? Number(timeMatch[1]) : 19;
  const sM = timeMatch ? Number(timeMatch[2]) : 0;
  const eH = timeMatch ? Number(timeMatch[3]) : Math.min(23, sH + 2);
  const eM = timeMatch ? Number(timeMatch[4]) : sM;

  const start = new Date(year, month - 1, day, sH, sM);
  const end = new Date(year, month - 1, day, eH, eM);
  if (end <= start) end.setHours(start.getHours() + 2);
  return { start, end };
}

export function downloadEventIcs(input: {
  eventId: string;
  eventTitle: string;
  plan: FinalizedPlan;
  fallbackDates: string[];
  shareUrl: string;
}): void {
  const { start, end } = parseDateAndTime(input.plan, input.fallbackDates);
  const descParts: string[] = [];
  if (input.plan.foodTitle) {
    descParts.push(
      `吃什么：${input.plan.foodTitle}${input.plan.foodPrice ? `（人均约 ¥${input.plan.foodPrice}）` : ''}`
    );
  }
  if (input.plan.activityTitle) descParts.push(`玩什么：${input.plan.activityTitle}`);
  if (input.plan.notes) descParts.push(`提醒：${input.plan.notes}`);
  descParts.push(`聚会房间：${input.shareUrl}`);

  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SuiBianBa//Hangout Planner//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.eventId}@suibianba`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${formatIcsLocal(start)}`,
    `DTEND:${formatIcsLocal(end)}`,
    `SUMMARY:${escapeIcs(input.eventTitle)}`,
    `LOCATION:${escapeIcs(input.plan.location || input.plan.foodTitle || '')}`,
    `DESCRIPTION:${escapeIcs(descParts.join('\n'))}`,
    `URL:${input.shareUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${input.eventTitle.replace(/[\\/:*?"<>|]/g, '_')}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
