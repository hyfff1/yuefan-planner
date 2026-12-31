import { describe, expect, it } from 'vitest';
import {
  generateShortId,
  hashPin,
  sha256Hex,
  timingSafeEqualHex,
  verifyPin,
} from '../crypto.ts';
import {
  applyBlindMask,
  buildAvailabilityBySlot,
  computeBestTimeRanges,
  rankOptions,
  summarizeDietaryAndBudget,
} from '../scoring.ts';
import type { ExpenseItem, ParticipantPublic } from '../../shared/types.ts';
import {
  computeBillSplit,
  computeMultiCurrencyBillSplit,
  formatCents,
  parseYuanToCents,
} from '../../shared/billSplit.ts';

const alice: ParticipantPublic = {
  id: 'p_alice',
  name: 'Alice',
  hasPin: true,
  dietary: ['不吃辣', '不吃香菜'],
  dietaryFilled: true,
  maxBudget: 150,
  travelNote: '南山出发',
  hasSubmitted: true,
  createdAt: '2026-12-28T10:00:00Z',
};

const bob: ParticipantPublic = {
  id: 'p_bob',
  name: 'Bob',
  hasPin: false,
  dietary: ['不吃辣'],
  dietaryFilled: true,
  maxBudget: 120,
  travelNote: '晚到15分钟',
  hasSubmitted: true,
  createdAt: '2026-12-28T10:01:00Z',
};

const charlieUnSubmitted: ParticipantPublic = {
  id: 'p_charlie',
  name: 'Charlie',
  hasPin: false,
  dietary: [],
  dietaryFilled: false,
  maxBudget: null,
  travelNote: '',
  hasSubmitted: false,
  createdAt: '2026-12-28T10:02:00Z',
};

describe('crypto utilities', () => {
  it('generates URL-safe short IDs of requested length', () => {
    const a = generateShortId(8);
    const b = generateShortId(8);
    expect(a).toHaveLength(8);
    expect(b).toHaveLength(8);
    expect(a).not.toBe(b);
    expect(/^[a-z0-9]+$/.test(a)).toBe(true);
  });

  it('hashes and verifies 4-digit PINs using PBKDF2', async () => {
    const hashed = await hashPin('8888');
    expect(hashed.startsWith('pbkdf2$')).toBe(true);
    expect(await verifyPin('8888', hashed)).toBe(true);
    expect(await verifyPin('1234', hashed)).toBe(false);
    expect(await verifyPin('8888', 'invalid-hash')).toBe(false);
  });

  it('compares SHA-256 hex digests in constant time', async () => {
    const h1 = await sha256Hex('secret-token');
    const h2 = await sha256Hex('secret-token');
    const h3 = await sha256Hex('other-token');
    expect(timingSafeEqualHex(h1, h2)).toBe(true);
    expect(timingSafeEqualHex(h1, h3)).toBe(false);
  });
});

describe('scoring and privacy invariants', () => {
  const participantsById = new Map([
    [alice.id, alice],
    [bob.id, bob],
    [charlieUnSubmitted.id, charlieUnSubmitted],
  ]);

  const sampleOptions = [
    {
      id: 'opt_sichuan',
      category: 'food' as const,
      title: '川味老火锅',
      price_per_person: 110,
      link_url: '',
      note: '',
      created_by_participant_id: alice.id,
      created_at: '2026-12-28T10:00:00Z',
    },
    {
      id: 'opt_beef',
      category: 'food' as const,
      title: '潮汕牛肉火锅',
      price_per_person: 130,
      link_url: '',
      note: '',
      created_by_participant_id: bob.id,
      created_at: '2026-12-28T10:01:00Z',
    },
    {
      id: 'opt_bistro',
      category: 'food' as const,
      title: 'Bistro',
      price_per_person: 190,
      link_url: '',
      note: '',
      created_by_participant_id: alice.id,
      created_at: '2026-12-28T10:02:00Z',
    },
  ];

  const sampleVotes = [
    { option_id: 'opt_sichuan', participant_id: alice.id, category: 'food' as const, vote_type: 'super' as const },
    { option_id: 'opt_sichuan', participant_id: bob.id, category: 'food' as const, vote_type: 'veto' as const },
    { option_id: 'opt_beef', participant_id: alice.id, category: 'food' as const, vote_type: 'like' as const },
    { option_id: 'opt_beef', participant_id: bob.id, category: 'food' as const, vote_type: 'super' as const },
    { option_id: 'opt_bistro', participant_id: alice.id, category: 'food' as const, vote_type: 'like' as const },
  ];

  it('ranks clean options above vetoed ones and calculates super*2 + like', () => {
    const ranked = rankOptions(sampleOptions, sampleVotes, participantsById, alice.id);
    expect(ranked.map((r) => r.id)).toEqual(['opt_beef', 'opt_bistro', 'opt_sichuan']);
    expect(ranked[0].score).toBe(3); // 1 like + 1 super
    expect(ranked[1].score).toBe(1);
    expect(ranked[2].vetoCount).toBe(1);
    expect(ranked[2].myVote).toBe('super');
  });

  it('NEVER leaks veto voter identity in ranked output', () => {
    const ranked = rankOptions(sampleOptions, sampleVotes, participantsById, alice.id);
    const sichuan = ranked.find((r) => r.id === 'opt_sichuan')!;
    expect(sichuan.vetoCount).toBe(1);
    expect(sichuan.likers).not.toContain('Bob');
    expect(sichuan.superLikers).not.toContain('Bob');
    const serialized = JSON.stringify(sichuan);
    expect(serialized).not.toContain('Bob');
    expect(serialized).not.toContain('p_bob');
  });

  it('merges consecutive available hours into continuous ranges', () => {
    const map = buildAvailabilityBySlot([
      { participant_id: alice.id, slot_key: '2027-01-03T18' },
      { participant_id: alice.id, slot_key: '2027-01-03T19' },
      { participant_id: alice.id, slot_key: '2027-01-03T20' },
      { participant_id: bob.id, slot_key: '2027-01-03T18' },
      { participant_id: bob.id, slot_key: '2027-01-03T19' },
    ]);
    const ranges = computeBestTimeRanges(['2027-01-03'], 17, 22, map, participantsById, 2);
    expect(ranges[0]).toMatchObject({
      date: '2027-01-03',
      startHour: 18,
      endHour: 20,
      count: 2,
      totalParticipants: 2,
    });
    expect(ranges[1]).toMatchObject({
      date: '2027-01-03',
      startHour: 20,
      endHour: 21,
      count: 1,
    });
  });

  it('summarizes dietary tag frequencies and minimum budget line', () => {
    const summary = summarizeDietaryAndBudget([alice, bob, charlieUnSubmitted]);
    expect(summary.minBudget).toBe(120);
    expect(summary.budgetCount).toBe(2);
    expect(summary.tags[0]).toEqual({ tag: '不吃辣', count: 2 });
    expect(summary.tags[1]).toEqual({ tag: '不吃香菜', count: 1 });
  });

  it('enforces blind mode isolation for unsubmitted guests while keeping host view open', () => {
    const ranked = rankOptions(sampleOptions, sampleVotes, participantsById, charlieUnSubmitted.id);
    const map = buildAvailabilityBySlot([{ participant_id: alice.id, slot_key: '2027-01-03T19' }]);
    const ranges = computeBestTimeRanges(['2027-01-03'], 17, 22, map, participantsById, 3);

    const maskedGuest = applyBlindMask({
      blindMode: true,
      isHost: false,
      me: charlieUnSubmitted,
      myAvailability: [],
      availabilityBySlot: map,
      bestTimeRanges: ranges,
      foodOptions: ranked,
      activityOptions: [],
    });
    expect(maskedGuest.blindLocked).toBe(true);
    expect(Object.keys(maskedGuest.availabilityBySlot)).toHaveLength(0);
    expect(maskedGuest.bestTimeRanges).toHaveLength(0);
    expect(maskedGuest.foodOptions.every((o) => o.score === 0 && o.vetoCount === 0)).toBe(true);
    // Must restore creation order so vetoed option (opt_sichuan, created first) doesn't sink to last
    expect(maskedGuest.foodOptions.map((o) => o.id)).toEqual([
      'opt_sichuan',
      'opt_beef',
      'opt_bistro',
    ]);

    const hostView = applyBlindMask({
      blindMode: true,
      isHost: true,
      me: charlieUnSubmitted,
      myAvailability: [],
      availabilityBySlot: map,
      bestTimeRanges: ranges,
      foodOptions: ranked,
      activityOptions: [],
    });
    expect(hostView.blindLocked).toBe(false);
    expect(hostView.bestTimeRanges).toHaveLength(1);
    expect(hostView.foodOptions[0].score).toBe(3);
  });

  it('prefers practical 2+ hour continuous dinner windows over isolated 1-hour spikes', () => {
    const p3: ParticipantPublic = { ...alice, id: 'p_3', name: 'C' };
    const p4: ParticipantPublic = { ...alice, id: 'p_4', name: 'D' };
    const p5: ParticipantPublic = { ...alice, id: 'p_5', name: 'E' };
    const pMap = new Map([
      [alice.id, alice],
      [bob.id, bob],
      [p3.id, p3],
      [p4.id, p4],
      [p5.id, p5],
    ]);
    const rows = [
      // 4 people free 18:00-22:00 (4h solid dinner)
      ...[18, 19, 20, 21].flatMap((h) => [
        { participant_id: alice.id, slot_key: `2027-01-03T${h}` },
        { participant_id: bob.id, slot_key: `2027-01-03T${h}` },
        { participant_id: p3.id, slot_key: `2027-01-03T${h}` },
        { participant_id: p4.id, slot_key: `2027-01-03T${h}` },
      ]),
      // 5th person only free 19:00-20:00 (1h spike)
      { participant_id: p5.id, slot_key: '2027-01-03T19' },
    ];
    const ranges = computeBestTimeRanges(
      ['2027-01-03'],
      17,
      23,
      buildAvailabilityBySlot(rows),
      pMap,
      5
    );
    expect(ranges[0].startHour).toBe(18);
    expect(ranges[0].endHour).toBe(22);
    expect(ranges[0].count).toBe(4);
  });
});

describe('billSplit calculator', () => {
  it('parses yuan strings safely into integer cents and formats cleanly', () => {
    expect(parseYuanToCents('128')).toBe(12800);
    expect(parseYuanToCents('128.5')).toBe(12850);
    expect(parseYuanToCents('¥99.99')).toBe(9999);
    expect(parseYuanToCents('0')).toBeNull();
    expect(parseYuanToCents('-10')).toBeNull();
    expect(parseYuanToCents('12.345')).toBeNull();
    expect(formatCents(12800)).toBe('¥128');
    expect(formatCents(12850)).toBe('¥128.50');
  });

  it('conserves exact integer cents when splitting odd amounts (100 / 3)', () => {
    const expenses: ExpenseItem[] = [
      {
        id: 'e1',
        title: '火锅',
        amountCents: 10000,
        currency: 'CNY',
        paidByParticipantId: alice.id,
        paidByName: alice.name,
        splitParticipantIds: [alice.id, bob.id, charlieUnSubmitted.id],
        createdByParticipantId: alice.id,
        createdAt: '2026-12-29T10:00:00Z',
      },
    ];
    const res = computeBillSplit(expenses, [alice, bob, charlieUnSubmitted]);
    expect(res.totalCents).toBe(10000);
    const sumOwed = res.balances.reduce((acc, b) => acc + b.owedCents, 0);
    const sumNet = res.balances.reduce((acc, b) => acc + b.netCents, 0);
    expect(sumOwed).toBe(10000);
    expect(sumNet).toBe(0);
    expect(res.transfers).toHaveLength(2);
    const sumTransfers = res.transfers.reduce((acc, t) => acc + t.amountCents, 0);
    expect(sumTransfers).toBe(
      res.balances.find((b) => b.participantId === alice.id)!.netCents
    );
  });

  it('handles multi-payer expenses with partial-group exclusion and minimal transfers', () => {
    const expenses: ExpenseItem[] = [
      {
        id: 'e1',
        title: '晚餐',
        amountCents: 30000,
        currency: 'CNY',
        paidByParticipantId: alice.id,
        paidByName: alice.name,
        splitParticipantIds: [alice.id, bob.id, charlieUnSubmitted.id], // 100 each
        createdByParticipantId: alice.id,
        createdAt: '2026-12-29T10:00:00Z',
      },
      {
        id: 'e2',
        title: '清吧酒水',
        amountCents: 20000,
        currency: 'CNY',
        paidByParticipantId: bob.id,
        paidByName: bob.name,
        splitParticipantIds: [alice.id, bob.id], // Charlie didn't drink -> 100 each
        createdByParticipantId: bob.id,
        createdAt: '2026-12-29T11:00:00Z',
      },
    ];
    const res = computeBillSplit(expenses, [alice, bob, charlieUnSubmitted]);
    expect(res.totalCents).toBe(50000);
    // Alice: paid 300, owed 200 -> net +100
    // Bob: paid 200, owed 200 -> net 0
    // Charlie: paid 0, owed 100 -> net -100
    expect(res.transfers).toEqual([
      {
        key: 'CNY:p_charlie->p_alice:10000',
        currency: 'CNY',
        fromId: 'p_charlie',
        fromName: 'Charlie',
        toId: 'p_alice',
        toName: 'Alice',
        amountCents: 10000,
      },
    ]);
  });

  it('supports HKD formatting, parsing, and separate CNY/HKD settlements', () => {
    expect(formatCents(12850, 'HKD')).toBe('HK$128.50');
    expect(formatCents(20000, 'HKD')).toBe('HK$200');
    expect(parseYuanToCents('HK$88.5')).toBe(8850);

    const expenses: ExpenseItem[] = [
      {
        id: 'e1',
        title: '深圳火锅',
        amountCents: 20000,
        currency: 'CNY',
        paidByParticipantId: alice.id,
        paidByName: alice.name,
        splitParticipantIds: [alice.id, bob.id],
        createdByParticipantId: alice.id,
        createdAt: '2026-12-29T10:00:00Z',
      },
      {
        id: 'e2',
        title: '香港茶餐厅',
        amountCents: 30000,
        currency: 'HKD',
        paidByParticipantId: bob.id,
        paidByName: bob.name,
        splitParticipantIds: [alice.id, bob.id],
        createdByParticipantId: bob.id,
        createdAt: '2026-12-29T11:00:00Z',
      },
    ];
    const multi = computeMultiCurrencyBillSplit(expenses, [alice, bob]);
    expect(multi.totalsByCurrency).toEqual([
      { currency: 'CNY', totalCents: 20000 },
      { currency: 'HKD', totalCents: 30000 },
    ]);
    expect(multi.transfers).toEqual([
      {
        key: 'CNY:p_bob->p_alice:10000',
        currency: 'CNY',
        fromId: 'p_bob',
        fromName: 'Bob',
        toId: 'p_alice',
        toName: 'Alice',
        amountCents: 10000,
      },
      {
        key: 'HKD:p_alice->p_bob:15000',
        currency: 'HKD',
        fromId: 'p_alice',
        fromName: 'Alice',
        toId: 'p_bob',
        toName: 'Bob',
        amountCents: 15000,
      },
    ]);
  });
});
