export type OptionCategory = 'food' | 'activity';
export type VoteType = 'like' | 'super' | 'veto';
export type EventStatus = 'open' | 'finalized';

export interface FinalizedPlan {
  dateLabel: string;
  timeRange: string;
  foodTitle: string;
  foodPrice?: number | null;
  activityTitle: string;
  location: string;
  notes: string;
  finalizedAt: string;
}

export interface EventSummary {
  id: string;
  title: string;
  description: string;
  dates: string[];
  startHour: number;
  endHour: number;
  blindMode: boolean;
  enableBudget: boolean;
  hasHostPin: boolean;
  status: EventStatus;
  finalized: FinalizedPlan | null;
  createdAt: string;
  updatedAt: string;
}

export interface ParticipantPublic {
  id: string;
  name: string;
  hasPin: boolean;
  /** 具体忌口，不含「没有忌口」标记 */
  dietary: string[];
  /** 填过忌口这一步（选了「没有忌口」也算） */
  dietaryFilled: boolean;
  maxBudget: number | null;
  travelNote: string;
  /** 至少存了 1 个有空时间才算已填 */
  hasSubmitted: boolean;
  createdAt: string;
}

export interface RankedOption {
  id: string;
  category: OptionCategory;
  title: string;
  pricePerPerson: number | null;
  linkUrl: string;
  note: string;
  createdByParticipantId: string | null;
  createdByName: string | null;
  createdAt: string;
  likeCount: number;
  superCount: number;
  vetoCount: number;
  score: number;
  likers: string[];
  superLikers: string[];
  myVote: VoteType | null;
}

export interface BestTimeRange {
  date: string;
  startHour: number;
  endHour: number; // exclusive
  count: number;
  totalParticipants: number;
  participantIds: string[];
  participantNames: string[];
}

export interface DietaryTagCount {
  tag: string;
  count: number;
}

export interface DietaryBudgetSummary {
  tags: DietaryTagCount[];
  minBudget: number | null;
  budgetCount: number;
}

export interface CommentItem {
  id: string;
  participantId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export type CurrencyCode = 'CNY' | 'HKD';

export interface ExpenseItem {
  id: string;
  title: string;
  amountCents: number;
  currency: CurrencyCode;
  paidByParticipantId: string;
  paidByName: string;
  splitParticipantIds: string[];
  createdByParticipantId: string;
  createdAt: string;
}

export interface UpdateEventPayload {
  title?: string;
  description?: string;
  dates?: string[];
  startHour?: number;
  endHour?: number;
  blindMode?: boolean;
  enableBudget?: boolean;
}

export interface EventRoomResponse {
  event: EventSummary;
  isHost: boolean;
  me: ParticipantPublic | null;
  blindLocked: boolean;
  submittedCount: number;
  totalParticipants: number;
  participants: ParticipantPublic[];
  myAvailability: string[];
  /** slotKey -> participantIds[] (masked to empty or own slots when blindLocked) */
  availabilityBySlot: Record<string, string[]>;
  bestTimeRanges: BestTimeRange[];
  foodOptions: RankedOption[];
  activityOptions: RankedOption[];
  dietarySummary: DietaryBudgetSummary;
  comments: CommentItem[];
  expenses: ExpenseItem[];
  settledTransferKeys: string[];
}

export interface CreateEventPayload {
  title: string;
  description?: string;
  dates: string[];
  startHour: number;
  endHour: number;
  blindMode?: boolean;
  enableBudget?: boolean;
  hostPin?: string;
  foodPresets?: string[];
  activityPresets?: string[];
}

export interface CreateEventResponse {
  id: string;
  hostToken: string;
}

export interface JoinEventResponse {
  participant: ParticipantPublic;
  sessionToken: string;
}

export interface PresetOption {
  title: string;
  pricePerPerson?: number;
  note?: string;
}

export const FOOD_PRESETS: PresetOption[] = [
  { title: '潮汕牛肉火锅', note: '不辣友好，汤底清甜' },
  { title: '川味老火锅', note: '可点鸳鸯锅' },
  { title: '日料居酒屋', note: '烧鸟、刺身、微醺聊天' },
  { title: '炭火烤肉', note: '聚会氛围足' },
  { title: '粤式茶楼 / 顺德菜', note: '长辈好友都合适' },
  { title: 'Bistro 意面小酒馆', note: '轻松约聊' },
  { title: '东南亚泰餐', note: '冬阴功配咖喱虾' },
  { title: '大排档 / 烧烤', note: '夜宵局绝配' },
];

export const ACTIVITY_PRESETS: PresetOption[] = [
  { title: '桌游' },
  { title: '麻将 / 棋牌' },
  { title: '台球' },
  { title: 'KTV 唱歌' },
  { title: '看电影' },
  { title: '密室逃脱' },
  { title: '剧本杀' },
  { title: '微醺清吧' },
  { title: '咖啡馆聊天' },
  { title: '保龄球 / 飞镖' },
  { title: '电玩城 / 抓娃娃' },
  { title: '网吧 / 电竞开黑' },
  { title: 'Switch / 家里聚会' },
  { title: 'Citywalk / 散步' },
  { title: '逛夜市 / 逛街' },
  { title: '看展 / 打卡拍照' },
  { title: '羽毛球 / 运动' },
  { title: '按摩 / 足疗放松' },
];

export interface DietaryGroup {
  label: string;
  tags: string[];
}

export const DIETARY_GROUPS: DietaryGroup[] = [
  {
    label: '肉禽类',
    tags: [
      '不吃禽类（鸡鸭鹅）',
      '不吃牛肉',
      '不吃羊肉',
      '不吃猪肉',
      '不吃动物内脏',
      '不吃蛙/兔等特色肉',
    ],
  },
  {
    label: '海鲜水产',
    tags: [
      '不吃生蚝 / 贝壳类',
      '不吃虾蟹',
      '不吃鱼类',
      '不吃生食 / 刺身',
      '所有海鲜都不吃',
    ],
  },
  {
    label: '口味与配料',
    tags: [
      '完全不吃辣',
      '微辣可接受',
      '不吃香菜',
      '不吃葱',
      '不吃姜',
      '不吃蒜',
      '不吃折耳根',
      '清淡少油',
      '不吃太甜',
    ],
  },
  {
    label: '饮品与特殊',
    tags: [
      '不喝酒',
      '花生 / 坚果过敏',
      '乳糖不耐 / 不吃奶制品',
      '素食',
    ],
  },
];

export const DIETARY_PRESETS: string[] = DIETARY_GROUPS.flatMap((g) => g.tags);

export const BUDGET_PRESETS: { label: string; value: number | null }[] = [
  { label: '不限', value: null },
  { label: '≤ ¥200', value: 200 },
  { label: '≤ ¥400', value: 400 },
  { label: '≤ ¥600', value: 600 },
  { label: '≤ ¥800', value: 800 },
];

/** 日在前、月在后：12/1 是 1 月 12 日 */
export function formatDayMonth(day: number, month: number): string {
  return `${day}/${month}`;
}

export function formatDateShort(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${formatDayMonth(parts[2], parts[1])} ${weekdays[d.getDay()]}`;
}

export function formatDateMonthDay(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${parts[1]}月${parts[2]}日 ${weekdays[d.getDay()]}`;
}

export function makeSlotKey(date: string, hour: number): string {
  return `${date}T${String(hour).padStart(2, '0')}`;
}
