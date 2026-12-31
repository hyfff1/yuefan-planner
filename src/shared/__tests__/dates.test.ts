import { describe, expect, it } from 'vitest';
import { formatDateMonthDay, formatDateShort, formatDayMonth } from '../types.ts';
import { parseDateAndTime, parseMonthDay } from '../../client/utils/icsExport.ts';

describe('日期写法：日在前、月在后', () => {
  it('2027-01-12 显示成 12/1', () => {
    expect(formatDateShort('2027-01-12')).toBe('12/1 周二');
    expect(formatDateShort('2026-12-31')).toBe('31/12 周四');
    expect(formatDayMonth(3, 1)).toBe('3/1');
  });

  it('邀请函还是 1月12日', () => {
    expect(formatDateMonthDay('2027-01-12')).toBe('1月12日 周二');
  });
});

describe('导入日历时认日期', () => {
  const dates = ['2027-01-12', '2027-01-16'];

  it('手填 12/1 是 1 月 12 日，不是 12 月 1 日', () => {
    expect(parseMonthDay('12/1', dates)).toEqual({ month: 1, day: 12 });
    expect(parseMonthDay('12/1 周二', [])).toEqual({ month: 1, day: 12 });
    const { start, end } = parseDateAndTime({ dateLabel: '12/1 周二', timeRange: '18:00–21:00' }, dates);
    expect([start.getFullYear(), start.getMonth() + 1, start.getDate(), start.getHours()]).toEqual([
      2027, 1, 12, 18,
    ]);
    expect(end.getHours()).toBe(21);
  });

  it('1月12日 照旧', () => {
    expect(parseMonthDay('1月12日 周二', dates)).toEqual({ month: 1, day: 12 });
    expect(parseMonthDay('2027-01-12', dates)).toEqual({ month: 1, day: 12 });
  });

  it('以前按月在前手填的 1/16，只对得上 1 月 16 日，就按 1 月 16 日', () => {
    expect(parseMonthDay('1/16', dates)).toEqual({ month: 1, day: 16 });
  });

  it('跨年的候选日期，年份跟着候选走', () => {
    const { start } = parseDateAndTime(
      { dateLabel: '2/1', timeRange: '19:00–21:00' },
      ['2026-12-31', '2027-01-02']
    );
    expect([start.getFullYear(), start.getMonth() + 1, start.getDate()]).toEqual([2027, 1, 2]);
  });
});
