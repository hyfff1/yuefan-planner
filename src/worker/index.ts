import { Hono } from 'hono';
import { z } from 'zod';
import {
  FOOD_PRESETS,
  ACTIVITY_PRESETS,
  type CommentItem,
  type CurrencyCode,
  type EventRoomResponse,
  type EventStatus,
  type ExpenseItem,
  type FinalizedPlan,
  type OptionCategory,
  type ParticipantPublic,
  type VoteType,
} from '../shared/types.ts';
import { MAX_DIETARY_TAGS, normalizeDietaryForStorage, splitStoredDietary } from '../shared/dietary.ts';
import {
  generateSecretToken,
  generateShortId,
  hashPin,
  sha256Hex,
  timingSafeEqualHex,
  verifyPin,
} from './crypto.ts';
import {
  applyBlindMask,
  buildAvailabilityBySlot,
  computeBestTimeRanges,
  rankOptions,
  summarizeDietaryAndBudget,
  type RawAvailabilityRow,
  type RawOptionRow,
  type RawVoteRow,
} from './scoring.ts';

type AppEnv = {
  Bindings: Env;
};

interface EventRow {
  id: string;
  title: string;
  description: string;
  host_token_hash: string;
  host_pin_hash: string | null;
  dates_json: string;
  start_hour: number;
  end_hour: number;
  blind_mode: number;
  enable_budget: number;
  status: EventStatus;
  finalized_json: string | null;
  created_at: string;
  updated_at: string;
}

interface ParticipantRow {
  id: string;
  event_id: string;
  name: string;
  pin_hash: string | null;
  session_token_hash: string;
  dietary_json: string;
  max_budget: number | null;
  travel_note: string;
  has_submitted: number;
  created_at: string;
  updated_at: string;
}

interface CommentRow {
  id: string;
  event_id: string;
  participant_id: string;
  author_name: string;
  content: string;
  created_at: string;
}

interface ExpenseRow {
  id: string;
  event_id: string;
  title: string;
  amount_cents: number;
  currency: CurrencyCode;
  paid_by_participant_id: string;
  split_participant_ids_json: string;
  created_by_participant_id: string;
  created_at: string;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** 有没有存过时间，只看 availability 表：以前只投票没选时间的人，has_submitted 也是 1，不能算已填。 */
function toParticipantPublic(row: ParticipantRow, hasTime: boolean): ParticipantPublic {
  return {
    id: row.id,
    name: row.name,
    hasPin: Boolean(row.pin_hash),
    ...splitStoredDietary(safeJsonParse<string[]>(row.dietary_json, [])),
    maxBudget: row.max_budget,
    travelNote: row.travel_note,
    hasSubmitted: hasTime,
    createdAt: row.created_at,
  };
}

async function hasSavedTime(
  db: D1Database,
  eventId: string,
  participantId: string
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS found FROM availability WHERE event_id = ? AND participant_id = ? LIMIT 1')
    .bind(eventId, participantId)
    .first<{ found: number }>();
  return Boolean(row);
}

const NEED_TIME_ERROR = '请先选好你有空的时间，再选这个';

function isSafeHttpUrl(url: string): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function checkHostAuth(
  event: EventRow,
  hostTokenHeader: string | undefined,
  hostPinHeader: string | undefined
): Promise<boolean> {
  if (hostTokenHeader) {
    const hashed = await sha256Hex(hostTokenHeader.trim());
    if (timingSafeEqualHex(hashed, event.host_token_hash)) return true;
  }
  if (hostPinHeader && event.host_pin_hash) {
    const ok = await verifyPin(hostPinHeader.trim(), event.host_pin_hash);
    if (ok) return true;
  }
  return false;
}

async function findParticipantBySession(
  db: D1Database,
  eventId: string,
  sessionTokenHeader: string | undefined
): Promise<ParticipantRow | null> {
  if (!sessionTokenHeader) return null;
  const hashed = await sha256Hex(sessionTokenHeader.trim());
  const rows = await db
    .prepare('SELECT * FROM participants WHERE event_id = ?')
    .bind(eventId)
    .all<ParticipantRow>();
  for (const row of rows.results) {
    if (timingSafeEqualHex(hashed, row.session_token_hash)) {
      return row;
    }
  }
  return null;
}

// ---------- Validation Schemas ----------
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const pinRegex = /^[A-Za-z0-9]{4}$/;

const createEventSchema = z
  .object({
    title: z.string().trim().min(1, '请填写聚会标题').max(60, '标题最多 60 字'),
    description: z.string().trim().max(240, '说明最多 240 字').optional().default(''),
    dates: z
      .array(z.string().regex(dateRegex, '日期格式无效'))
      .min(1, '请至少选择 1 个候选日期')
      .max(14, '最多选择 14 个候选日期'),
    startHour: z.number().int().min(6).max(22),
    endHour: z.number().int().min(7).max(24),
    blindMode: z.boolean().optional().default(true),
    enableBudget: z.boolean().optional().default(false),
    hostPin: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || pinRegex.test(v), '管理口令需为 4 位数字或字母'),
    foodPresets: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
    activityPresets: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
  })
  .refine((data) => data.endHour > data.startHour, {
    message: '结束时间必须晚于开始时间',
    path: ['endHour'],
  });

const joinSchema = z.object({
  name: z.string().trim().min(1, '请输入你的昵称').max(20, '昵称最多 20 字'),
  pin: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || pinRegex.test(v), '口令需为 4 位数字或字母'),
});

const hostAuthSchema = z.object({
  pin: z.string().trim().regex(pinRegex, '请输入 4 位管理口令'),
});

// 三项各存各的：只传忌口时，不会动到预算和备注
const profileSchema = z.object({
  dietary: z
    .array(z.string().trim().min(1).max(20))
    .max(MAX_DIETARY_TAGS, `忌口最多选 ${MAX_DIETARY_TAGS} 项`)
    .optional(),
  maxBudget: z.number().int().min(0).max(10000).nullable().optional(),
  travelNote: z.string().trim().max(120, '备注最多 120 字').optional(),
});

const availabilitySchema = z.object({
  slots: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}$/)).max(400),
});

const createOptionSchema = z.object({
  category: z.enum(['food', 'activity']),
  title: z.string().trim().min(1, '请输入名称').max(60, '名称最多 60 字'),
  pricePerPerson: z.number().int().min(0).max(20000).nullable().optional(),
  linkUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default('')
    .refine((v) => isSafeHttpUrl(v), '链接需以 http:// 或 https:// 开头'),
  note: z.string().trim().max(140, '安利语最多 140 字').optional().default(''),
});

const voteSchema = z.object({
  optionId: z.string().min(1),
  voteType: z.enum(['like', 'super', 'veto']),
});

const commentSchema = z.object({
  content: z.string().trim().min(1, '请输入留言内容').max(280, '留言最多 280 字'),
});

const finalizeSchema = z.object({
  dateLabel: z.string().trim().min(1, '请填写最终日期').max(40),
  timeRange: z.string().trim().min(1, '请填写最终时间段').max(40),
  foodTitle: z.string().trim().max(60).optional().default(''),
  foodPrice: z.number().int().min(0).max(20000).nullable().optional(),
  activityTitle: z.string().trim().max(60).optional().default(''),
  location: z.string().trim().max(120).optional().default(''),
  notes: z.string().trim().max(240).optional().default(''),
});

const updateEventSchema = z.object({
  title: z.string().trim().min(1, '请填写聚会标题').max(60, '标题最多 60 字').optional(),
  description: z.string().trim().max(240, '说明最多 240 字').optional(),
  dates: z
    .array(z.string().regex(dateRegex, '日期格式无效'))
    .min(1, '请至少选择 1 个候选日期')
    .max(14, '最多选择 14 个候选日期')
    .optional(),
  startHour: z.number().int().min(6).max(22).optional(),
  endHour: z.number().int().min(7).max(24).optional(),
  blindMode: z.boolean().optional(),
  enableBudget: z.boolean().optional(),
});

const renameSchema = z.object({
  name: z.string().trim().min(1, '请输入新的昵称').max(20, '昵称最多 20 字'),
});

const createExpenseSchema = z.object({
  title: z.string().trim().min(1, '请输入项目名称').max(60, '项目名称最多 60 字'),
  amountCents: z.number().int().min(1, '金额须大于 0').max(100_000_000, '金额过大'),
  currency: z.enum(['CNY', 'HKD']).optional().default('CNY'),
  paidByParticipantId: z.string().min(1, '请选择付款人'),
  splitParticipantIds: z
    .array(z.string().min(1))
    .min(1, '请至少选择 1 位分摊成员')
    .max(100),
});

const settlementSchema = z.object({
  transferKey: z.string().min(1).max(120),
  settled: z.boolean(),
});

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  console.error(JSON.stringify({ level: 'error', path: c.req.path, message: err.message }));
  return c.json({ error: '服务器开小差了，请稍后重试' }, 500);
});

app.get('/api/health', (c) => c.json({ ok: true, service: 'suibianba' }));

// Create event
app.post('/api/events', async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = createEventSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '参数有误' }, 400);
  }

  const data = parsed.data;
  const uniqueDates = Array.from(new Set(data.dates)).sort();
  const id = generateShortId(8);
  const hostToken = generateSecretToken(24);
  const hostTokenHash = await sha256Hex(hostToken);
  const hostPinHash = data.hostPin ? await hashPin(data.hostPin) : null;
  const now = new Date().toISOString();

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO events (id, title, description, host_token_hash, host_pin_hash, dates_json, start_hour, end_hour, blind_mode, enable_budget, status, finalized_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?)`
    ).bind(
      id,
      data.title,
      data.description,
      hostTokenHash,
      hostPinHash,
      JSON.stringify(uniqueDates),
      data.startHour,
      data.endHour,
      data.blindMode ? 1 : 0,
      data.enableBudget ? 1 : 0,
      now,
      now
    ),
  ];

  const foodLookup = new Map(FOOD_PRESETS.map((p) => [p.title, p]));
  for (const title of Array.from(new Set(data.foodPresets))) {
    const preset = foodLookup.get(title);
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO options (id, event_id, category, title, price_per_person, link_url, note, created_by_participant_id, created_at)
         VALUES (?, ?, 'food', ?, ?, '', ?, NULL, ?)`
      ).bind(generateShortId(10), id, title, preset?.pricePerPerson ?? null, preset?.note ?? '', now)
    );
  }

  const activityLookup = new Map(ACTIVITY_PRESETS.map((p) => [p.title, p]));
  for (const title of Array.from(new Set(data.activityPresets))) {
    const preset = activityLookup.get(title);
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO options (id, event_id, category, title, price_per_person, link_url, note, created_by_participant_id, created_at)
         VALUES (?, ?, 'activity', ?, ?, '', ?, NULL, ?)`
      ).bind(generateShortId(10), id, title, preset?.pricePerPerson ?? null, preset?.note ?? '', now)
    );
  }

  await c.env.DB.batch(statements);
  console.log(JSON.stringify({ level: 'info', action: 'event_created', eventId: id }));
  return c.json({ id, hostToken }, 201);
});

// Get room state
app.get('/api/events/:id', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) {
    return c.json({ error: '未找到这个聚会局，请确认链接是否正确' }, 404);
  }

  const sessionToken = c.req.header('x-session-token');
  const hostToken = c.req.header('x-host-token');
  const hostPin = c.req.header('x-host-pin');

  const [
    isHost,
    participantRes,
    availabilityRes,
    optionsRes,
    votesRes,
    commentsRes,
    expensesRes,
    settlementsRes,
  ] = await Promise.all([
    checkHostAuth(event, hostToken, hostPin),
    c.env.DB.prepare('SELECT * FROM participants WHERE event_id = ? ORDER BY created_at ASC')
      .bind(eventId)
      .all<ParticipantRow>(),
    c.env.DB.prepare('SELECT participant_id, slot_key FROM availability WHERE event_id = ?')
      .bind(eventId)
      .all<RawAvailabilityRow>(),
    c.env.DB.prepare(
      `SELECT id, category, title, price_per_person, link_url, note, created_by_participant_id, created_at
       FROM options WHERE event_id = ? ORDER BY created_at ASC`
    )
      .bind(eventId)
      .all<RawOptionRow>(),
    c.env.DB.prepare(
      'SELECT option_id, participant_id, category, vote_type FROM votes WHERE event_id = ?'
    )
      .bind(eventId)
      .all<RawVoteRow>(),
    c.env.DB.prepare(
      'SELECT id, event_id, participant_id, author_name, content, created_at FROM comments WHERE event_id = ? ORDER BY created_at ASC'
    )
      .bind(eventId)
      .all<CommentRow>(),
    c.env.DB.prepare(
      `SELECT id, event_id, title, amount_cents, currency, paid_by_participant_id, split_participant_ids_json, created_by_participant_id, created_at
       FROM expenses WHERE event_id = ? ORDER BY created_at ASC`
    )
      .bind(eventId)
      .all<ExpenseRow>(),
    c.env.DB.prepare('SELECT transfer_key FROM expense_settlements WHERE event_id = ?')
      .bind(eventId)
      .all<{ transfer_key: string }>(),
  ]);

  let meRow: ParticipantRow | null = null;
  if (sessionToken) {
    const hashed = await sha256Hex(sessionToken.trim());
    for (const row of participantRes.results) {
      if (timingSafeEqualHex(hashed, row.session_token_hash)) {
        meRow = row;
        break;
      }
    }
  }

  const idsWithTime = new Set(availabilityRes.results.map((r) => r.participant_id));
  const participants = participantRes.results.map((r) =>
    toParticipantPublic(r, idsWithTime.has(r.id))
  );
  const participantsById = new Map(participants.map((p) => [p.id, p]));
  const me = meRow ? toParticipantPublic(meRow, idsWithTime.has(meRow.id)) : null;
  const submittedCount = participants.filter((p) => p.hasSubmitted).length;

  const myAvailability = me
    ? availabilityRes.results.filter((r) => r.participant_id === me.id).map((r) => r.slot_key)
    : [];

  const dates = safeJsonParse<string[]>(event.dates_json, []);
  const rawAvailBySlot = buildAvailabilityBySlot(availabilityRes.results);
  const bestTimeRanges = computeBestTimeRanges(
    dates,
    event.start_hour,
    event.end_hour,
    rawAvailBySlot,
    participantsById,
    participants.length
  );

  const foodRows = optionsRes.results.filter((o) => o.category === 'food');
  const activityRows = optionsRes.results.filter((o) => o.category === 'activity');
  const rankedFood = rankOptions(foodRows, votesRes.results, participantsById, me?.id ?? null);
  const rankedActivity = rankOptions(activityRows, votesRes.results, participantsById, me?.id ?? null);

  const masked = applyBlindMask({
    // 定局以后结果对所有人开放
    blindMode: event.blind_mode === 1 && event.status !== 'finalized',
    isHost,
    me,
    myAvailability,
    availabilityBySlot: rawAvailBySlot,
    bestTimeRanges,
    foodOptions: rankedFood,
    activityOptions: rankedActivity,
  });

  const dietarySummary = summarizeDietaryAndBudget(participants);
  const comments: CommentItem[] = commentsRes.results.map((r) => ({
    id: r.id,
    participantId: r.participant_id,
    authorName: r.author_name,
    content: r.content,
    createdAt: r.created_at,
  }));

  const expenses: ExpenseItem[] = expensesRes.results.map((r) => ({
    id: r.id,
    title: r.title,
    amountCents: r.amount_cents,
    currency: r.currency === 'HKD' ? 'HKD' : 'CNY',
    paidByParticipantId: r.paid_by_participant_id,
    paidByName: participantsById.get(r.paid_by_participant_id)?.name ?? '已移除成员',
    splitParticipantIds: safeJsonParse<string[]>(r.split_participant_ids_json, []),
    createdByParticipantId: r.created_by_participant_id,
    createdAt: r.created_at,
  }));

  const settledTransferKeys = settlementsRes.results.map((r) => r.transfer_key);

  const payload: EventRoomResponse = {
    event: {
      id: event.id,
      title: event.title,
      description: event.description,
      dates,
      startHour: event.start_hour,
      endHour: event.end_hour,
      blindMode: event.blind_mode === 1,
      enableBudget: event.enable_budget === 1,
      hasHostPin: Boolean(event.host_pin_hash),
      status: event.status,
      finalized: safeJsonParse<FinalizedPlan | null>(event.finalized_json, null),
      createdAt: event.created_at,
      updatedAt: event.updated_at,
    },
    isHost,
    me,
    blindLocked: masked.blindLocked,
    submittedCount,
    totalParticipants: participants.length,
    participants,
    myAvailability,
    availabilityBySlot: masked.availabilityBySlot,
    bestTimeRanges: masked.bestTimeRanges,
    foodOptions: masked.foodOptions,
    activityOptions: masked.activityOptions,
    dietarySummary,
    comments,
    expenses,
    settledTransferKeys,
  };

  return c.json(payload);
});

// Verify host PIN
app.post('/api/events/:id/host-auth', async (c) => {
  const eventId = c.req.param('id');
  const raw = await c.req.json().catch(() => null);
  const parsed = hostAuthSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '口令格式有误' }, 400);
  }

  const event = await c.env.DB.prepare('SELECT id, host_pin_hash FROM events WHERE id = ?')
    .bind(eventId)
    .first<Pick<EventRow, 'id' | 'host_pin_hash'>>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);
  if (!event.host_pin_hash) return c.json({ error: '该聚会局未设置 4 位管理口令' }, 400);

  const ok = await verifyPin(parsed.data.pin, event.host_pin_hash);
  if (!ok) return c.json({ error: '管理口令不正确' }, 403);
  return c.json({ ok: true });
});

// Join or reclaim identity
app.post('/api/events/:id/join', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT id FROM events WHERE id = ?')
    .bind(eventId)
    .first<{ id: string }>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const raw = await c.req.json().catch(() => null);
  const parsed = joinSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '参数有误' }, 400);
  }

  const { name, pin } = parsed.data;
  const sessionTokenHeader = c.req.header('x-session-token');
  const existing = await c.env.DB.prepare(
    'SELECT * FROM participants WHERE event_id = ? AND name = ?'
  )
    .bind(eventId, name)
    .first<ParticipantRow>();

  const now = new Date().toISOString();

  if (existing) {
    const hasSameSession = sessionTokenHeader
      ? timingSafeEqualHex(await sha256Hex(sessionTokenHeader.trim()), existing.session_token_hash)
      : false;

    if (existing.pin_hash && !hasSameSession) {
      if (!pin) {
        return c.json({ error: '该昵称已设置 4 位小口令保护，请输入口令认领', requiresPin: true }, 403);
      }
      const ok = await verifyPin(pin, existing.pin_hash);
      if (!ok) {
        return c.json({ error: '小口令不正确，请重试或换一个昵称', requiresPin: true }, 403);
      }
    }

    const newToken = hasSameSession && sessionTokenHeader ? sessionTokenHeader.trim() : generateSecretToken(24);
    const newTokenHash = await sha256Hex(newToken);
    await c.env.DB.prepare(
      'UPDATE participants SET session_token_hash = ?, updated_at = ? WHERE id = ?'
    )
      .bind(newTokenHash, now, existing.id)
      .run();

    return c.json({
      participant: toParticipantPublic(
        existing,
        await hasSavedTime(c.env.DB, eventId, existing.id)
      ),
      sessionToken: newToken,
    });
  }

  const participantId = generateShortId(10);
  const sessionToken = generateSecretToken(24);
  const sessionTokenHash = await sha256Hex(sessionToken);
  const pinHash = pin ? await hashPin(pin) : null;

  await c.env.DB.prepare(
    `INSERT INTO participants (id, event_id, name, pin_hash, session_token_hash, dietary_json, max_budget, travel_note, has_submitted, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '[]', NULL, '', 0, ?, ?)`
  )
    .bind(participantId, eventId, name, pinHash, sessionTokenHash, now, now)
    .run();

  const created: ParticipantPublic = {
    id: participantId,
    name,
    hasPin: Boolean(pinHash),
    dietary: [],
    dietaryFilled: false,
    maxBudget: null,
    travelNote: '',
    hasSubmitted: false,
    createdAt: now,
  };

  return c.json({ participant: created, sessionToken }, 201);
});

// Update profile (dietary, budget, travel note)
app.put('/api/events/:id/me/profile', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入聚会' }, 401);

  const raw = await c.req.json().catch(() => null);
  const parsed = profileSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '参数有误' }, 400);
  }

  const { dietary, maxBudget, travelNote } = parsed.data;
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    'UPDATE participants SET dietary_json = ?, max_budget = ?, travel_note = ?, updated_at = ? WHERE id = ?'
  )
    .bind(
      dietary === undefined ? me.dietary_json : JSON.stringify(normalizeDietaryForStorage(dietary)),
      maxBudget === undefined ? me.max_budget : maxBudget,
      travelNote === undefined ? me.travel_note : travelNote,
      now,
      me.id
    )
    .run();

  return c.json({ ok: true });
});

// Replace availability slots
app.put('/api/events/:id/me/availability', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT id, dates_json, start_hour, end_hour FROM events WHERE id = ?')
    .bind(eventId)
    .first<Pick<EventRow, 'id' | 'dates_json' | 'start_hour' | 'end_hour'>>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入聚会' }, 401);

  const raw = await c.req.json().catch(() => null);
  const parsed = availabilitySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: '时间格式有误' }, 400);
  }

  const allowedDates = new Set(safeJsonParse<string[]>(event.dates_json, []));
  const validSlots = Array.from(new Set(parsed.data.slots)).filter((slot) => {
    const [d, hStr] = slot.split('T');
    const h = Number(hStr);
    return allowedDates.has(d) && Number.isInteger(h) && h >= event.start_hour && h < event.end_hour;
  });

  if (validSlots.length === 0) {
    return c.json({ error: '请至少选择 1 个有空时段' }, 400);
  }

  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM availability WHERE event_id = ? AND participant_id = ?').bind(
      eventId,
      me.id
    ),
    c.env.DB.prepare('UPDATE participants SET has_submitted = 1, updated_at = ? WHERE id = ?').bind(
      now,
      me.id
    ),
  ];

  for (const slot of validSlots) {
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO availability (event_id, participant_id, slot_key) VALUES (?, ?, ?)'
      ).bind(eventId, me.id, slot)
    );
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, count: validSlots.length });
});

// Add option (food / activity)
app.post('/api/events/:id/options', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT id FROM events WHERE id = ?')
    .bind(eventId)
    .first<{ id: string }>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入后再提名' }, 401);
  if (!(await hasSavedTime(c.env.DB, eventId, me.id))) {
    return c.json({ error: NEED_TIME_ERROR }, 403);
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = createOptionSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '参数有误' }, 400);
  }

  const optId = generateShortId(10);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO options (id, event_id, category, title, price_per_person, link_url, note, created_by_participant_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      optId,
      eventId,
      parsed.data.category,
      parsed.data.title,
      parsed.data.pricePerPerson ?? null,
      parsed.data.linkUrl,
      parsed.data.note,
      me.id,
      now
    ),
    // Automatically like the option you nominate
    c.env.DB.prepare(
      `INSERT INTO votes (id, event_id, option_id, participant_id, category, vote_type, created_at)
       VALUES (?, ?, ?, ?, ?, 'like', ?)`
    ).bind(generateShortId(12), eventId, optId, me.id, parsed.data.category, now),
  ]);

  return c.json({ id: optId }, 201);
});

// Delete option (creator or host)
app.delete('/api/events/:id/options/:optionId', async (c) => {
  const eventId = c.req.param('id');
  const optionId = c.req.param('optionId');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const option = await c.env.DB.prepare(
    'SELECT id, created_by_participant_id FROM options WHERE id = ? AND event_id = ?'
  )
    .bind(optionId, eventId)
    .first<{ id: string; created_by_participant_id: string | null }>();
  if (!option) return c.json({ error: '选项不存在' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));

  if (!isHost && (!me || option.created_by_participant_id !== me.id)) {
    return c.json({ error: '只有提名者本人或发起人可删除此选项' }, 403);
  }

  await c.env.DB.prepare('DELETE FROM options WHERE id = ? AND event_id = ?')
    .bind(optionId, eventId)
    .run();
  return c.json({ ok: true });
});

// Bulk like/unlike all options in a category ("我都行 / 全选赞")
const bulkLikeSchema = z.object({
  category: z.enum(['food', 'activity']),
  enable: z.boolean(),
});

app.post('/api/events/:id/votes/bulk-like', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入后再投票' }, 401);
  if (!(await hasSavedTime(c.env.DB, eventId, me.id))) {
    return c.json({ error: NEED_TIME_ERROR }, 403);
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = bulkLikeSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: '参数有误' }, 400);
  }

  const { category, enable } = parsed.data;
  const now = new Date().toISOString();

  if (!enable) {
    await c.env.DB.prepare(
      "DELETE FROM votes WHERE event_id = ? AND participant_id = ? AND category = ? AND vote_type = 'like'"
    )
      .bind(eventId, me.id, category)
      .run();
    return c.json({ ok: true });
  }

  const [optRes, voteRes] = await Promise.all([
    c.env.DB.prepare('SELECT id FROM options WHERE event_id = ? AND category = ?')
      .bind(eventId, category)
      .all<{ id: string }>(),
    c.env.DB.prepare(
      'SELECT option_id FROM votes WHERE event_id = ? AND participant_id = ? AND category = ?'
    )
      .bind(eventId, me.id, category)
      .all<{ option_id: string }>(),
  ]);

  const existingOptionIds = new Set(voteRes.results.map((r) => r.option_id));
  const stmts: D1PreparedStatement[] = [];

  // Preserve any existing super/veto votes; insert 'like' for all unvoted options
  for (const opt of optRes.results) {
    if (!existingOptionIds.has(opt.id)) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO votes (id, event_id, option_id, participant_id, category, vote_type, created_at)
           VALUES (?, ?, ?, ?, ?, 'like', ?)`
        ).bind(generateShortId(12), eventId, opt.id, me.id, category, now)
      );
    }
  }

  if (stmts.length > 0) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// Toggle vote (like / super / veto)
app.post('/api/events/:id/votes', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入后再投票' }, 401);
  if (!(await hasSavedTime(c.env.DB, eventId, me.id))) {
    return c.json({ error: NEED_TIME_ERROR }, 403);
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = voteSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: '投票参数有误' }, 400);
  }

  const { optionId, voteType } = parsed.data;
  const option = await c.env.DB.prepare(
    'SELECT id, category FROM options WHERE id = ? AND event_id = ?'
  )
    .bind(optionId, eventId)
    .first<{ id: string; category: OptionCategory }>();
  if (!option) return c.json({ error: '选项不存在或已被删除' }, 404);

  const existing = await c.env.DB.prepare(
    'SELECT id, vote_type FROM votes WHERE event_id = ? AND option_id = ? AND participant_id = ?'
  )
    .bind(eventId, optionId, me.id)
    .first<{ id: string; vote_type: VoteType }>();

  const now = new Date().toISOString();
  const MAX_SPECIAL_VOTES = 2;
  const stmts: D1PreparedStatement[] = [];

  if (existing && existing.vote_type === voteType) {
    // Toggle off
    stmts.push(c.env.DB.prepare('DELETE FROM votes WHERE id = ?').bind(existing.id));
  } else {
    // Enforce max 2 super and max 2 veto per participant per category (oldest replaced when full)
    if (voteType === 'super' || voteType === 'veto') {
      const sameRes = await c.env.DB.prepare(
        'SELECT id, option_id FROM votes WHERE event_id = ? AND participant_id = ? AND category = ? AND vote_type = ? AND option_id != ? ORDER BY created_at ASC'
      )
        .bind(eventId, me.id, option.category, voteType, optionId)
        .all<{ id: string; option_id: string }>();

      const excess = sameRes.results.length - (MAX_SPECIAL_VOTES - 1);
      if (excess > 0) {
        for (const old of sameRes.results.slice(0, excess)) {
          stmts.push(c.env.DB.prepare('DELETE FROM votes WHERE id = ?').bind(old.id));
        }
      }
    }
    if (existing) {
      stmts.push(c.env.DB.prepare('DELETE FROM votes WHERE id = ?').bind(existing.id));
    }
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO votes (id, event_id, option_id, participant_id, category, vote_type, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(generateShortId(12), eventId, optionId, me.id, option.category, voteType, now)
    );
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// Add comment
app.post('/api/events/:id/comments', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入后再留言' }, 401);

  const raw = await c.req.json().catch(() => null);
  const parsed = commentSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '留言内容有误' }, 400);
  }

  const commentId = generateShortId(10);
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO comments (id, event_id, participant_id, author_name, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(commentId, eventId, me.id, me.name, parsed.data.content, now)
    .run();

  return c.json({ id: commentId }, 201);
});

// Delete comment
app.delete('/api/events/:id/comments/:commentId', async (c) => {
  const eventId = c.req.param('id');
  const commentId = c.req.param('commentId');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const comment = await c.env.DB.prepare(
    'SELECT id, participant_id FROM comments WHERE id = ? AND event_id = ?'
  )
    .bind(commentId, eventId)
    .first<{ id: string; participant_id: string }>();
  if (!comment) return c.json({ error: '留言不存在' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));

  if (!isHost && (!me || comment.participant_id !== me.id)) {
    return c.json({ error: '只能删除自己的留言' }, 403);
  }

  await c.env.DB.prepare('DELETE FROM comments WHERE id = ? AND event_id = ?')
    .bind(commentId, eventId)
    .run();
  return c.json({ ok: true });
});

// Finalize event (host only)
app.post('/api/events/:id/finalize', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  if (!isHost) return c.json({ error: '需要发起人权限才能定局' }, 403);

  const raw = await c.req.json().catch(() => null);
  const parsed = finalizeSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '请完善定局信息' }, 400);
  }

  const now = new Date().toISOString();
  const plan: FinalizedPlan = {
    dateLabel: parsed.data.dateLabel,
    timeRange: parsed.data.timeRange,
    foodTitle: parsed.data.foodTitle,
    foodPrice: parsed.data.foodPrice ?? null,
    activityTitle: parsed.data.activityTitle,
    location: parsed.data.location,
    notes: parsed.data.notes,
    finalizedAt: now,
  };

  await c.env.DB.prepare(
    "UPDATE events SET status = 'finalized', finalized_json = ?, updated_at = ? WHERE id = ?"
  )
    .bind(JSON.stringify(plan), now, eventId)
    .run();

  return c.json({ ok: true, finalized: plan });
});

// Reopen event (host only)
app.post('/api/events/:id/reopen', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  if (!isHost) return c.json({ error: '需要发起人权限才能重新开放' }, 403);

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "UPDATE events SET status = 'open', updated_at = ? WHERE id = ?"
  )
    .bind(now, eventId)
    .run();

  return c.json({ ok: true });
});

// Edit event settings (host only)
app.patch('/api/events/:id', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  if (!isHost) return c.json({ error: '需要发起人权限才能修改房间信息' }, 403);

  const raw = await c.req.json().catch(() => null);
  const parsed = updateEventSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '参数有误' }, 400);
  }

  const nextTitle = parsed.data.title ?? event.title;
  const nextDescription = parsed.data.description ?? event.description;
  const existingDates = safeJsonParse<string[]>(event.dates_json, []);
  const nextDates = parsed.data.dates
    ? Array.from(new Set(parsed.data.dates)).sort()
    : existingDates;
  const nextStartHour = parsed.data.startHour ?? event.start_hour;
  const nextEndHour = parsed.data.endHour ?? event.end_hour;
  const nextBlindMode =
    parsed.data.blindMode !== undefined ? (parsed.data.blindMode ? 1 : 0) : event.blind_mode;
  const nextEnableBudget =
    parsed.data.enableBudget !== undefined
      ? parsed.data.enableBudget
        ? 1
        : 0
      : event.enable_budget;

  if (nextDates.length === 0) {
    return c.json({ error: '请至少保留 1 个候选日期' }, 400);
  }
  if (nextEndHour <= nextStartHour) {
    return c.json({ error: '结束时间必须晚于开始时间' }, 400);
  }

  const allowedDates = new Set(nextDates);
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE events
       SET title = ?, description = ?, dates_json = ?, start_hour = ?, end_hour = ?, blind_mode = ?, enable_budget = ?, updated_at = ?
       WHERE id = ?`
    ).bind(
      nextTitle,
      nextDescription,
      JSON.stringify(nextDates),
      nextStartHour,
      nextEndHour,
      nextBlindMode,
      nextEnableBudget,
      now,
      eventId
    ),
  ];

  // Clean up any availability slots that fall outside the updated dates/hours
  const availRes = await c.env.DB.prepare(
    'SELECT DISTINCT slot_key FROM availability WHERE event_id = ?'
  )
    .bind(eventId)
    .all<{ slot_key: string }>();

  for (const row of availRes.results) {
    const [d, hStr] = row.slot_key.split('T');
    const h = Number(hStr);
    if (!allowedDates.has(d) || !Number.isInteger(h) || h < nextStartHour || h >= nextEndHour) {
      stmts.push(
        c.env.DB.prepare('DELETE FROM availability WHERE event_id = ? AND slot_key = ?').bind(
          eventId,
          row.slot_key
        )
      );
    }
  }

  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// Remove participant (host only, safe with expenses)
app.delete('/api/events/:id/participants/:participantId', async (c) => {
  const eventId = c.req.param('id');
  const participantId = c.req.param('participantId');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  if (!isHost) return c.json({ error: '需要发起人权限才能移除成员' }, 403);

  const target = await c.env.DB.prepare(
    'SELECT id FROM participants WHERE id = ? AND event_id = ?'
  )
    .bind(participantId, eventId)
    .first<{ id: string }>();
  if (!target) return c.json({ error: '成员不存在' }, 404);

  const expenseRes = await c.env.DB.prepare(
    'SELECT id, paid_by_participant_id, split_participant_ids_json FROM expenses WHERE event_id = ?'
  )
    .bind(eventId)
    .all<Pick<ExpenseRow, 'id' | 'paid_by_participant_id' | 'split_participant_ids_json'>>();

  const stmts: D1PreparedStatement[] = [];
  for (const exp of expenseRes.results) {
    if (exp.paid_by_participant_id === participantId) {
      return c.json({ error: '该成员名下有垫付账单，请先删除对应账单后再移除' }, 400);
    }
    const splitIds = safeJsonParse<string[]>(exp.split_participant_ids_json, []);
    if (splitIds.includes(participantId)) {
      const nextSplit = splitIds.filter((id) => id !== participantId);
      if (nextSplit.length === 0) {
        return c.json({ error: '该成员是某笔账单的唯一分摊人，请先删除对应账单后再移除' }, 400);
      }
      stmts.push(
        c.env.DB.prepare('UPDATE expenses SET split_participant_ids_json = ? WHERE id = ?').bind(
          JSON.stringify(nextSplit),
          exp.id
        )
      );
    }
  }

  stmts.push(
    c.env.DB.prepare('DELETE FROM participants WHERE id = ? AND event_id = ?').bind(
      participantId,
      eventId
    )
  );
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// Rename current participant in-place
app.patch('/api/events/:id/me/name', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入聚会' }, 401);

  const raw = await c.req.json().catch(() => null);
  const parsed = renameSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '昵称格式有误' }, 400);
  }

  const newName = parsed.data.name;
  if (newName === me.name) {
    return c.json({ ok: true, name: newName });
  }

  const conflict = await c.env.DB.prepare(
    'SELECT id FROM participants WHERE event_id = ? AND name = ? AND id != ?'
  )
    .bind(eventId, newName, me.id)
    .first<{ id: string }>();
  if (conflict) {
    return c.json({ error: '这个昵称已被别人使用了，换一个吧' }, 409);
  }

  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE participants SET name = ?, updated_at = ? WHERE id = ?').bind(
      newName,
      now,
      me.id
    ),
    c.env.DB.prepare(
      'UPDATE comments SET author_name = ? WHERE event_id = ? AND participant_id = ?'
    ).bind(newName, eventId, me.id),
  ]);

  return c.json({ ok: true, name: newName });
});

// Add AA expense (any joined participant)
app.post('/api/events/:id/expenses', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入后再记账' }, 401);

  const raw = await c.req.json().catch(() => null);
  const parsed = createExpenseSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '账单信息有误' }, 400);
  }

  const uniqueSplits = Array.from(new Set(parsed.data.splitParticipantIds));
  const participantRes = await c.env.DB.prepare(
    'SELECT id FROM participants WHERE event_id = ?'
  )
    .bind(eventId)
    .all<{ id: string }>();
  const validIds = new Set(participantRes.results.map((r) => r.id));

  if (!validIds.has(parsed.data.paidByParticipantId)) {
    return c.json({ error: '付款人不存在' }, 400);
  }
  const filteredSplits = uniqueSplits.filter((id) => validIds.has(id));
  if (filteredSplits.length === 0) {
    return c.json({ error: '请至少选择 1 位分摊成员' }, 400);
  }

  const expenseId = generateShortId(10);
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO expenses (id, event_id, title, amount_cents, currency, paid_by_participant_id, split_participant_ids_json, created_by_participant_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      expenseId,
      eventId,
      parsed.data.title,
      parsed.data.amountCents,
      parsed.data.currency,
      parsed.data.paidByParticipantId,
      JSON.stringify(filteredSplits),
      me.id,
      now
    )
    .run();

  return c.json({ id: expenseId }, 201);
});

// Delete AA expense (creator or host)
app.delete('/api/events/:id/expenses/:expenseId', async (c) => {
  const eventId = c.req.param('id');
  const expenseId = c.req.param('expenseId');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const expense = await c.env.DB.prepare(
    'SELECT id, created_by_participant_id FROM expenses WHERE id = ? AND event_id = ?'
  )
    .bind(expenseId, eventId)
    .first<{ id: string; created_by_participant_id: string }>();
  if (!expense) return c.json({ error: '账单记录不存在' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));

  if (!isHost && (!me || expense.created_by_participant_id !== me.id)) {
    return c.json({ error: '只有记账人本人或发起人可删除' }, 403);
  }

  await c.env.DB.prepare('DELETE FROM expenses WHERE id = ? AND event_id = ?')
    .bind(expenseId, eventId)
    .run();
  return c.json({ ok: true });
});

// Toggle transfer settled status
app.post('/api/events/:id/expenses/settlement', async (c) => {
  const eventId = c.req.param('id');
  const event = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?')
    .bind(eventId)
    .first<EventRow>();
  if (!event) return c.json({ error: '未找到该聚会局' }, 404);

  const isHost = await checkHostAuth(event, c.req.header('x-host-token'), c.req.header('x-host-pin'));
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!isHost && !me) {
    return c.json({ error: '请先输入昵称加入后再标记结清' }, 401);
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = settlementSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: '参数有误' }, 400);
  }

  if (parsed.data.settled) {
    await c.env.DB.prepare(
      'INSERT OR REPLACE INTO expense_settlements (event_id, transfer_key, settled_at) VALUES (?, ?, ?)'
    )
      .bind(eventId, parsed.data.transferKey, new Date().toISOString())
      .run();
  } else {
    await c.env.DB.prepare(
      'DELETE FROM expense_settlements WHERE event_id = ? AND transfer_key = ?'
    )
      .bind(eventId, parsed.data.transferKey)
      .run();
  }

  return c.json({ ok: true });
});

// Dynamic OpenGraph injection for WeChat link previews on /e/:id
app.get('/e/:id', async (c) => {
  const eventId = c.req.param('id');
  const url = new URL(c.req.url);
  const assetReq = new Request(new URL('/index.html', url.origin).toString(), {
    method: 'GET',
    headers: c.req.raw.headers,
  });

  let assetRes = await c.env.ASSETS.fetch(assetReq);
  if (assetRes.status === 404) {
    assetRes = await c.env.ASSETS.fetch(new Request(new URL('/', url.origin).toString()));
  }

  try {
    const event = await c.env.DB.prepare('SELECT id, title, description, status FROM events WHERE id = ?')
      .bind(eventId)
      .first<Pick<EventRow, 'id' | 'title' | 'description' | 'status'>>();

    if (!event) return assetRes;

    const countRow = await c.env.DB.prepare(
      'SELECT COUNT(*) as cnt FROM participants WHERE event_id = ?'
    )
      .bind(eventId)
      .first<{ cnt: number }>();

    const count = countRow?.cnt ?? 0;
    const statusText = event.status === 'finalized' ? '已定局' : `已有 ${count} 人参与`;
    const ogTitle = `${event.title} · ${statusText} | 随便吧`;
    const ogDesc = event.description || '选有空时间，投吃什么和玩什么。';

    return new HTMLRewriter()
      .on('title', {
        element(el) {
          el.setInnerContent(ogTitle);
        },
      })
      .on('meta[property="og:title"]', {
        element(el) {
          el.setAttribute('content', ogTitle);
        },
      })
      .on('meta[property="og:description"]', {
        element(el) {
          el.setAttribute('content', ogDesc);
        },
      })
      .on('meta[name="description"]', {
        element(el) {
          el.setAttribute('content', ogDesc);
        },
      })
      .transform(assetRes);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', action: 'og_rewrite_failed', message: String(err) }));
    return assetRes;
  }
});

// Static assets / SPA fallback
app.all('*', async (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
