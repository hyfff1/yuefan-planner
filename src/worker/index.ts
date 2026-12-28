import { Hono } from 'hono';
import { z } from 'zod';
import {
  FOOD_PRESETS,
  ACTIVITY_PRESETS,
  type CommentItem,
  type EventRoomResponse,
  type EventStatus,
  type FinalizedPlan,
  type OptionCategory,
  type ParticipantPublic,
  type VoteType,
} from '../shared/types.ts';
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

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toParticipantPublic(row: ParticipantRow): ParticipantPublic {
  return {
    id: row.id,
    name: row.name,
    hasPin: Boolean(row.pin_hash),
    dietary: safeJsonParse<string[]>(row.dietary_json, []),
    maxBudget: row.max_budget,
    travelNote: row.travel_note,
    hasSubmitted: row.has_submitted === 1,
    createdAt: row.created_at,
  };
}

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

const profileSchema = z.object({
  dietary: z.array(z.string().trim().min(1).max(20)).max(16),
  maxBudget: z.number().int().min(0).max(10000).nullable(),
  travelNote: z.string().trim().max(120, '备注最多 120 字'),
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

  const [isHost, participantRes, availabilityRes, optionsRes, votesRes, commentsRes] =
    await Promise.all([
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

  const participants = participantRes.results.map(toParticipantPublic);
  const participantsById = new Map(participants.map((p) => [p.id, p]));
  const me = meRow ? toParticipantPublic(meRow) : null;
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
    blindMode: event.blind_mode === 1,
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
      participant: toParticipantPublic(existing),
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

  const uniqueDietary = Array.from(new Set(parsed.data.dietary));
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    'UPDATE participants SET dietary_json = ?, max_budget = ?, travel_note = ?, updated_at = ? WHERE id = ?'
  )
    .bind(JSON.stringify(uniqueDietary), parsed.data.maxBudget, parsed.data.travelNote, now, me.id)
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
    c.env.DB.prepare('UPDATE participants SET has_submitted = 1, updated_at = ? WHERE id = ?').bind(
      now,
      me.id
    ),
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
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('UPDATE participants SET has_submitted = 1, updated_at = ? WHERE id = ?').bind(
      now,
      me.id
    ),
  ];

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

  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

// Toggle vote (like / super / veto)
app.post('/api/events/:id/votes', async (c) => {
  const eventId = c.req.param('id');
  const me = await findParticipantBySession(c.env.DB, eventId, c.req.header('x-session-token'));
  if (!me) return c.json({ error: '请先输入昵称加入后再投票' }, 401);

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

  stmts.push(
    c.env.DB.prepare('UPDATE participants SET has_submitted = 1, updated_at = ? WHERE id = ?').bind(
      now,
      me.id
    )
  );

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
  if (!isHost) return c.json({ error: '需要发起人权限才能拍板定局' }, 403);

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
    const ogDesc = event.description
      ? `${event.description}（点开免注册填写有空时间与想吃的餐厅）`
      : '点开免注册选有空时间、投票餐厅与活动，悄悄避雷不伤和气。';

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
