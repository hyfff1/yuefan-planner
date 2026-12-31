import { describe, expect, it } from 'vitest';
import app from '../index.ts';
import { sha256Hex } from '../crypto.ts';
import type { EventRoomResponse } from '../../shared/types.ts';

const TOKEN = 'guest-session-token';

/** 只够这几条接口用的假数据库：一个房间、一个以前投过票但没选时间的人 */
async function makeRoom(opts: { hasTime: boolean; status?: 'open' | 'finalized' }) {
  const event = {
    id: 'room1', title: '周六局', description: '', host_token_hash: 'x', host_pin_hash: null,
    dates_json: '["2027-01-16"]', start_hour: 18, end_hour: 22, blind_mode: 1, enable_budget: 0,
    status: opts.status ?? 'open', finalized_json: null, created_at: '', updated_at: '',
  };
  const guest = {
    id: 'p1', event_id: 'room1', name: '小林', pin_hash: null,
    session_token_hash: await sha256Hex(TOKEN), dietary_json: '["没有忌口"]', max_budget: null,
    travel_note: '', has_submitted: 1, created_at: '', updated_at: '',
  };
  const slots = opts.hasTime ? [{ participant_id: 'p1', slot_key: '2027-01-16T19' }] : [];
  const writes: string[] = [];

  const prepare = (sql: string) => {
    const statement = {
      sql,
      bind: () => statement,
      first: async () => {
        if (/FROM events/.test(sql)) return event;
        if (/FROM availability/.test(sql)) return slots.length > 0 ? { found: 1 } : null;
        if (/FROM options/.test(sql)) return { id: 'opt1', category: 'food' };
        return null;
      },
      all: async () => {
        if (/FROM participants/.test(sql)) return { results: [guest] };
        if (/FROM availability/.test(sql)) return { results: slots };
        return { results: [] };
      },
      run: async () => {
        writes.push(sql);
      },
    };
    return statement;
  };
  const DB = {
    prepare,
    batch: async (list: { sql: string }[]) => {
      writes.push(...list.map((s) => s.sql));
    },
  };
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      `/api/events/room1${path}`,
      {
        method,
        headers: { 'Content-Type': 'application/json', 'x-session-token': TOKEN },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { DB } as never
    );
  return { call, writes };
}

const STEPS_THAT_NEED_TIME: [string, unknown][] = [
  ['/votes', { optionId: 'opt1', voteType: 'like' }],
  ['/votes/bulk-like', { category: 'food', enable: true }],
  ['/options', { category: 'food', title: '新餐厅' }],
];

describe('没选时间不能往下走', () => {
  it('没存时间：投票、都可以、提名都不收，也不写库', async () => {
    for (const [path, body] of STEPS_THAT_NEED_TIME) {
      const { call, writes } = await makeRoom({ hasTime: false });
      const res = await call('POST', path, body);
      expect([path, res.status]).toEqual([path, 403]);
      expect(((await res.json()) as { error: string }).error).toContain('先选好你有空的时间');
      expect(writes).toEqual([]);
    }
  });

  it('存过时间就照常', async () => {
    for (const [path, body] of STEPS_THAT_NEED_TIME) {
      const { call } = await makeRoom({ hasTime: true });
      expect([path, (await call('POST', path, body)).ok]).toEqual([path, true]);
    }
  });

  it('投票不会再把人标成已填', async () => {
    const { call, writes } = await makeRoom({ hasTime: true });
    await call('POST', '/votes', { optionId: 'opt1', voteType: 'like' });
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.join('\n')).not.toContain('has_submitted');
  });

  it('以前只投票没选时间的人：算未填，盲投继续挡着', async () => {
    const { call } = await makeRoom({ hasTime: false });
    const room = (await (await call('GET', '')).json()) as EventRoomResponse;
    expect(room.me?.hasSubmitted).toBe(false);
    expect(room.submittedCount).toBe(0);
    expect(room.blindLocked).toBe(true);
    expect([room.me?.dietary, room.me?.dietaryFilled]).toEqual([[], true]);
  });

  it('已定局的房间对所有人开放', async () => {
    const { call } = await makeRoom({ hasTime: false, status: 'finalized' });
    const room = (await (await call('GET', '')).json()) as EventRoomResponse;
    expect(room.blindLocked).toBe(false);
  });
});
