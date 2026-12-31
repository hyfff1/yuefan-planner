/**
 * 忌口汇总：把每个人填的忌口合并成一句点菜结论 + 三行明细。
 * 全部是写死的规则，不调用任何外部服务。
 */

/** 存进 dietary_json 的特殊标记：明确选过「没有忌口」，和「未填」区分开。不需要改数据库。 */
export const NO_DIETARY_TAG = '没有忌口';

export const MAX_DIETARY_TAGS = 16;

/** 界面上点一下标签后的新列表：「没有忌口」和其他标签互斥。 */
export function toggleDietaryTag(current: string[], tag: string): string[] {
  if (current.includes(tag)) return current.filter((t) => t !== tag);
  if (tag === NO_DIETARY_TAG) return [NO_DIETARY_TAG];
  return [...current.filter((t) => t !== NO_DIETARY_TAG), tag];
}

/** 存库前整理：去空、去重；如果同时有具体忌口，就去掉「没有忌口」标记。 */
export function normalizeDietaryForStorage(raw: string[]): string[] {
  const unique = Array.from(new Set(raw.map((t) => t.trim()).filter(Boolean)));
  const real = unique.filter((t) => t !== NO_DIETARY_TAG);
  if (real.length > 0) return real;
  return unique.includes(NO_DIETARY_TAG) ? [NO_DIETARY_TAG] : [];
}

/** 读库后拆开：具体忌口 + 是否填过。 */
export function splitStoredDietary(stored: string[]): { dietary: string[]; dietaryFilled: boolean } {
  const list = Array.isArray(stored) ? stored.filter((t) => typeof t === 'string' && t.trim()) : [];
  return {
    dietary: list.filter((t) => t !== NO_DIETARY_TAG),
    dietaryFilled: list.length > 0,
  };
}

export interface DietaryPerson {
  id: string;
  name: string;
  dietary: string[];
  dietaryFilled: boolean;
}

export interface MustLine {
  label: string;
  names: string[];
}

export interface AvoidLine {
  label: string;
  count: number;
  /** 合并时的补充，如「其中 1 人只忌虾蟹」 */
  note: string;
}

export interface OrderReminder {
  headline: string;
  must: MustLine[];
  avoid: AvoidLine[];
  missing: string[];
}

type ConceptGroup = 'dish' | 'side' | 'spicy' | 'light' | 'sweet' | 'drink' | 'diet';

interface Concept {
  key: string;
  /** 写进「别点……」里的叫法 */
  noun: string;
  /** 写进「尽量避开」里的叫法 */
  avoidLabel: string;
  group: ConceptGroup;
  parents: string[];
  /** 手动输入时，去掉「不吃」「过敏」等字眼后整段匹配才算 */
  pattern?: RegExp;
}

const CONCEPTS: Concept[] = [
  { key: 'seafood', noun: '海鲜', avoidLabel: '不吃海鲜', group: 'dish', parents: [], pattern: /^(所有|任何)?(海鲜|水产)(类)?(都)?$/ },
  { key: 'shrimpCrab', noun: '虾蟹', avoidLabel: '不吃虾蟹', group: 'dish', parents: ['seafood'], pattern: /^(虾蟹|甲壳)(类)?$/ },
  { key: 'shrimp', noun: '虾', avoidLabel: '不吃虾', group: 'dish', parents: ['shrimpCrab'], pattern: /^(大|小龙|龙|基围)?虾(类)?$/ },
  { key: 'crab', noun: '蟹', avoidLabel: '不吃蟹', group: 'dish', parents: ['shrimpCrab'], pattern: /^(螃|大闸)?蟹(类)?$/ },
  { key: 'shellfish', noun: '生蚝和贝类', avoidLabel: '不吃生蚝和贝类', group: 'dish', parents: ['seafood'], pattern: /^(生蚝|蚝|贝壳|贝|蛤蜊|花甲|扇贝)(类)?$/ },
  { key: 'fish', noun: '鱼', avoidLabel: '不吃鱼', group: 'dish', parents: ['seafood'], pattern: /^鱼(类|肉)?$/ },
  { key: 'raw', noun: '生食和刺身', avoidLabel: '不吃生食和刺身', group: 'dish', parents: [], pattern: /^(生食|刺身|生鱼片|生的|生冷)$/ },
  { key: 'poultry', noun: '鸡鸭鹅', avoidLabel: '不吃鸡鸭鹅', group: 'dish', parents: [], pattern: /^(禽|禽类|家禽|鸡鸭鹅)$/ },
  { key: 'chicken', noun: '鸡肉', avoidLabel: '不吃鸡肉', group: 'dish', parents: ['poultry'], pattern: /^鸡(肉)?$/ },
  { key: 'duck', noun: '鸭肉', avoidLabel: '不吃鸭肉', group: 'dish', parents: ['poultry'], pattern: /^鸭(子|肉)?$/ },
  { key: 'goose', noun: '鹅肉', avoidLabel: '不吃鹅肉', group: 'dish', parents: ['poultry'], pattern: /^鹅(肉)?$/ },
  { key: 'beef', noun: '牛肉', avoidLabel: '不吃牛肉', group: 'dish', parents: [], pattern: /^牛(肉)?$/ },
  { key: 'lamb', noun: '羊肉', avoidLabel: '不吃羊肉', group: 'dish', parents: [], pattern: /^羊(肉)?$/ },
  { key: 'pork', noun: '猪肉', avoidLabel: '不吃猪肉', group: 'dish', parents: [], pattern: /^猪(肉)?$/ },
  { key: 'offal', noun: '内脏', avoidLabel: '不吃内脏', group: 'dish', parents: [], pattern: /^(动物)?(内脏|下水)$/ },
  { key: 'gamey', noun: '蛙和兔肉', avoidLabel: '不吃蛙和兔肉', group: 'dish', parents: [], pattern: /^(蛙|牛蛙|兔|兔肉|兔子)$/ },
  { key: 'nuts', noun: '花生和坚果', avoidLabel: '不吃花生和坚果', group: 'dish', parents: [], pattern: /^(花生坚果)$/ },
  { key: 'peanut', noun: '花生', avoidLabel: '不吃花生', group: 'dish', parents: ['nuts'], pattern: /^花生$/ },
  { key: 'treenut', noun: '坚果', avoidLabel: '不吃坚果', group: 'dish', parents: ['nuts'], pattern: /^坚果(类)?$/ },
  { key: 'dairy', noun: '奶制品', avoidLabel: '不吃奶制品', group: 'dish', parents: [], pattern: /^(牛奶|奶|奶制品|乳制品|乳糖)$/ },
  { key: 'egg', noun: '鸡蛋', avoidLabel: '不吃鸡蛋', group: 'dish', parents: [], pattern: /^(鸡蛋|蛋|蛋类)$/ },
  { key: 'houttuynia', noun: '折耳根', avoidLabel: '不吃折耳根', group: 'side', parents: [], pattern: /^(折耳根|鱼腥草)$/ },
  { key: 'cilantro', noun: '香菜', avoidLabel: '不吃香菜', group: 'side', parents: [], pattern: /^(香菜|芫荽)$/ },
  { key: 'scallion', noun: '葱', avoidLabel: '不吃葱', group: 'side', parents: [], pattern: /^(葱|小葱|大葱|葱花)$/ },
  { key: 'ginger', noun: '姜', avoidLabel: '不吃姜', group: 'side', parents: [], pattern: /^(姜|生姜)$/ },
  { key: 'garlic', noun: '蒜', avoidLabel: '不吃蒜', group: 'side', parents: [], pattern: /^(蒜|大蒜|蒜头)$/ },
  { key: 'spicy', noun: '辣', avoidLabel: '不吃辣', group: 'spicy', parents: [], pattern: /^(辣|辣的|辣椒)$/ },
  { key: 'mildOnly', noun: '太辣的', avoidLabel: '最多吃微辣', group: 'spicy', parents: ['spicy'], pattern: /^(太辣|太辣的|很辣|很辣的)$/ },
  { key: 'light', noun: '重油', avoidLabel: '要清淡少油', group: 'light', parents: [], pattern: /^(太油|油腻|太油腻|太油的|油腻的)$/ },
  { key: 'sweet', noun: '太甜的', avoidLabel: '不吃太甜', group: 'sweet', parents: [], pattern: /^(太甜|太甜的|甜|甜的|甜食)$/ },
  { key: 'alcohol', noun: '酒', avoidLabel: '不喝酒', group: 'drink', parents: [], pattern: /^(酒|酒精|喝酒)$/ },
  { key: 'vegetarian', noun: '荤菜', avoidLabel: '素食', group: 'diet', parents: [] },
  { key: 'halal', noun: '非清真的菜', avoidLabel: '清真', group: 'diet', parents: [] },
];

const CONCEPT_BY_KEY = new Map(CONCEPTS.map((c) => [c.key, c]));
const CONCEPT_ORDER = new Map(CONCEPTS.map((c, i) => [c.key, i]));

/** 预设标签 → 含义。must 表示过敏、素食这类绝对不能碰的。 */
const PRESET_MEANING: Record<string, { key: string; must?: boolean }> = {
  '不吃禽类（鸡鸭鹅）': { key: 'poultry' },
  不吃牛肉: { key: 'beef' },
  不吃羊肉: { key: 'lamb' },
  不吃猪肉: { key: 'pork' },
  不吃动物内脏: { key: 'offal' },
  '不吃蛙/兔等特色肉': { key: 'gamey' },
  '不吃生蚝 / 贝壳类': { key: 'shellfish' },
  不吃虾蟹: { key: 'shrimpCrab' },
  不吃鱼类: { key: 'fish' },
  '不吃生食 / 刺身': { key: 'raw' },
  所有海鲜都不吃: { key: 'seafood' },
  完全不吃辣: { key: 'spicy' },
  微辣可接受: { key: 'mildOnly' },
  不吃香菜: { key: 'cilantro' },
  不吃葱: { key: 'scallion' },
  不吃姜: { key: 'ginger' },
  不吃蒜: { key: 'garlic' },
  不吃折耳根: { key: 'houttuynia' },
  清淡少油: { key: 'light' },
  不吃太甜: { key: 'sweet' },
  不喝酒: { key: 'alcohol' },
  '花生 / 坚果过敏': { key: 'nuts', must: true },
  '乳糖不耐 / 不吃奶制品': { key: 'dairy', must: true },
  素食: { key: 'vegetarian', must: true },
};

/** 荤菜都不吃的人，再勾「不吃牛肉」之类就不用重复列了。 */
const COVERED_BY_VEGETARIAN = new Set([
  'seafood', 'shrimpCrab', 'shrimp', 'crab', 'shellfish', 'fish', 'raw',
  'poultry', 'chicken', 'duck', 'goose', 'beef', 'lamb', 'pork', 'offal', 'gamey',
]);

const TRADITIONAL_TO_SIMPLIFIED: Record<string, string> = {
  過: '过', 蝦: '虾', 雞: '鸡', 鷄: '鸡', 鴨: '鸭', 鵝: '鹅', 魚: '鱼', 豬: '猪', 貝: '贝', 殼: '壳',
  蠔: '蚝', 蔥: '葱', 薑: '姜', 堅: '坚', 對: '对', 無: '无', 沒: '没', 嚴: '严', 麵: '面', 麥: '麦',
  鮮: '鲜', 類: '类', 麼: '么', 隨: '随', 內: '内', 臟: '脏', 醬: '酱', 鴿: '鸽', 蘋: '苹', 糧: '粮',
  異: '异', 應: '应', 導: '导', 會: '会', 點: '点', 膩: '腻', 蘿: '萝', 蔔: '卜', 龍: '龙', 飲: '饮',
  齋: '斋', 純: '纯', 淨: '净', 歡: '欢', 愛: '爱', 還: '还', 個: '个', 種: '种', 熱: '热', 涼: '凉',
  與: '与', 觸: '触', 兒: '儿', 請: '请', 別: '别', 討: '讨', 厭: '厌', 輕: '轻', 敵: '敌',
};

function simplify(text: string): string {
  return Array.from(text).map((ch) => TRADITIONAL_TO_SIMPLIFIED[ch] ?? ch).join('');
}

const NONE_PATTERN =
  /^(我)?(没有?|无|暂无|没啥|没什么|没有什么|都可以|都行|都吃|都能吃|什么都吃|不挑|不挑食|不忌口|随便|没忌口|无忌口|没有忌口|不过敏|无过敏|没过敏|没有过敏|没有不吃的)(忌口|过敏|的)?$/;

const ALLERGY_WORD = /过敏|敏感|不耐受?/;

interface Entry {
  /** 预设含义的 key，或 raw: 开头的手填内容 */
  id: string;
  must: boolean;
  noun: string;
  label: string;
  group: ConceptGroup | 'other';
}

function conceptEntry(key: string, must: boolean): Entry {
  const c = CONCEPT_BY_KEY.get(key)!;
  let label = c.avoidLabel;
  if (must) {
    if (key === 'dairy') label = '不能吃奶制品';
    else if (c.group !== 'diet') label = `${c.noun}过敏`;
  }
  return { id: key, must, noun: c.noun, label, group: c.group };
}

function splitSubjects(text: string): string[] {
  return text
    .split(/[、,，/／;；&+＋\s]+|和|跟|与|以及|还有/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function matchConcept(subject: string): string | null {
  for (const c of CONCEPTS) {
    if (c.pattern?.test(subject)) return c.key;
  }
  return null;
}

/** 整句保留，不猜。must 时放进「绝对不能碰」。 */
function rawEntry(text: string, must: boolean): Entry {
  return { id: `raw:${text}`, must, noun: text, label: text, group: 'other' };
}

const NEGATIVE_PREFIX =
  /^(?:我)?(?:都)?(?:不吃|不能吃|不可以吃|不要|不喜欢吃?|不爱吃?|不太吃|讨厌|忌|戒|别放|不放|不喝|不能喝)(.+)$/;

function parseAllergy(text: string): Entry[] {
  if (/蚕豆病/.test(text)) {
    return [{ id: 'raw:蚕豆', must: true, noun: '蚕豆', label: '蚕豆病', group: 'dish' }];
  }
  const before = text.match(
    /^(?:我)?(?:对)?(.+?)(?:会|有点|有些|轻度|轻微|严重|重度|很容易|容易)*(过敏|敏感|不耐受?)(?:很?严重|的)?$/
  );
  const after = text.match(/^过敏(?:原|源|的|物)?(?:是|有)?\s*[:：]?\s*(.+)$/);
  const plain = ALLERGY_WORD.test(text) ? '' : text;
  const word = before?.[2] ?? '过敏';
  const subjects = splitSubjects(before?.[1] ?? after?.[1] ?? plain);
  const keys = subjects.map(matchConcept);
  // 「肠胃敏感」这类认不出对象的，整句保留
  const understood =
    subjects.length > 0 && subjects.every((s, i) => keys[i] !== null || (word === '过敏' && s.length <= 8));
  if (!understood) return [rawEntry(text, true)];

  const bothNuts = keys.includes('peanut') && keys.includes('treenut');
  const entries: Entry[] = bothNuts ? [conceptEntry('nuts', true)] : [];
  subjects.forEach((s, i) => {
    const key = keys[i];
    if (bothNuts && (key === 'peanut' || key === 'treenut')) return;
    entries.push(
      key
        ? conceptEntry(key, true)
        : { id: `raw:${s}`, must: true, noun: s, label: `${s}过敏`, group: 'dish' }
    );
  });
  return entries;
}

function parseClause(text: string): Entry[] {
  if (/清真|halal/i.test(text)) return [conceptEntry('halal', true)];
  if (
    /^(我)?(是)?(纯|全|蛋奶|奶蛋)?(素食|素食者|吃素|吃斋|全素|纯素|只吃素)(的)?$/.test(text) ||
    /^(vegan|vegetarian)$/i.test(text) ||
    /^(我)?不(能)?吃(任何)?(肉|荤|荤菜|肉类)$/.test(text)
  ) {
    return [conceptEntry('vegetarian', true)];
  }
  if (ALLERGY_WORD.test(text) || /蚕豆病/.test(text)) return parseAllergy(text);
  if (/^(只能吃|可以吃|能吃|最多|只吃)?(微辣|小辣|少辣)(可以|可接受|都行|就好)?$/.test(text)) {
    return [conceptEntry('mildOnly', false)];
  }
  if (/^(我)?(完全|一点都)?(不(太)?(能|会|可以)?吃辣|怕辣|忌辣|戒辣|免辣|不要辣)(的)?$/.test(text)) {
    return [conceptEntry('spicy', false)];
  }
  if (/^(吃得|要)?清淡(一点|点|些)?$|^少油$/.test(text)) return [conceptEntry('light', false)];

  const negative = text.match(NEGATIVE_PREFIX);
  const subjects = splitSubjects(negative?.[1] ?? text);
  const keys = subjects.map(matchConcept);
  if (subjects.length > 0 && keys.every((k): k is string => k !== null)) {
    return keys.map((k) => conceptEntry(k, false));
  }
  if (negative && subjects.every((s) => s.length <= 6)) {
    return subjects.map((s, i) => {
      const key = keys[i];
      if (key) return conceptEntry(key, false);
      return { id: `raw:${s}`, must: false, noun: s, label: `不吃${s}`, group: 'dish' as const };
    });
  }
  return [rawEntry(text, false)];
}

/** 手动输入的一条忌口，尽量认出来；认不出的原样保留，绝不丢掉。 */
function parseCustomTag(raw: string): Entry[] {
  const text = simplify(raw.trim()).replace(/[。.!！~～]+$/g, '');
  if (!text || NONE_PATTERN.test(text)) return [];
  const clauses = text.split(/[，,；;。]+/).map((t) => t.trim()).filter(Boolean);
  const mentionsAllergy = ALLERGY_WORD.test(text) && !NONE_PATTERN.test(text);
  return clauses.flatMap((clause) => {
    if (NONE_PATTERN.test(clause)) return [];
    const parsed = parseClause(clause);
    // 「花生，虾过敏」「过敏：花生，虾」：旁边只写了名字的，也按过敏算
    const onlyNames = !ALLERGY_WORD.test(clause) && !NEGATIVE_PREFIX.test(clause);
    if (mentionsAllergy && onlyNames && parsed.every((e) => e.group === 'dish' || e.group === 'other')) {
      return parseAllergy(clause);
    }
    return parsed;
  });
}

function parseTag(tag: string): Entry[] {
  const preset = PRESET_MEANING[tag.trim()];
  if (preset) return [conceptEntry(preset.key, Boolean(preset.must))];
  return parseCustomTag(tag);
}

function ancestorsOf(id: string): string[] {
  const out: string[] = [];
  let frontier = CONCEPT_BY_KEY.get(id)?.parents ?? [];
  while (frontier.length > 0) {
    out.push(...frontier);
    frontier = frontier.flatMap((k) => CONCEPT_BY_KEY.get(k)?.parents ?? []);
  }
  return out;
}

/** 同一个人自己的重复项先合并：海鲜都不吃 > 不吃虾蟹；对虾过敏 > 不吃虾。 */
function dedupeForPerson(entries: Entry[]): Entry[] {
  const byId = new Map<string, Entry>();
  for (const e of entries) {
    const existing = byId.get(e.id);
    if (!existing || (e.must && !existing.must)) byId.set(e.id, e);
  }
  const isVegetarian = byId.has('vegetarian');
  return Array.from(byId.values()).filter((e) => {
    const coveredByWider = ancestorsOf(e.id).some((k) => {
      const wider = byId.get(k);
      if (!wider) return false;
      // 「对虾过敏」不能被普通的「不吃海鲜」盖掉
      return wider.must || !e.must;
    });
    if (coveredByWider) return false;
    if (isVegetarian && !e.must && COVERED_BY_VEGETARIAN.has(e.id)) return false;
    return true;
  });
}

function orderOf(id: string): number {
  return CONCEPT_ORDER.get(id) ?? CONCEPTS.length;
}

function joinNouns(nouns: string[]): string {
  const list = Array.from(new Set(nouns.filter(Boolean)));
  if (list.length <= 1) return list[0] ?? '';
  // 「花生和坚果」这种本身带「和」的，前面统一用顿号
  const flat = list.flatMap((n) => n.split('和'));
  return `${flat.slice(0, -1).join('、')}和${flat[flat.length - 1]}`;
}

const HOTPOT_PATTERN = /火锅|串串|冒菜|麻辣烫|打边炉|鸳鸯锅/;

function buildHeadline(
  people: DietaryPerson[],
  perPerson: Entry[][],
  foodTitle: string
): string {
  const filledCount = people.filter((p) => p.dietaryFilled).length;
  if (filledCount === 0) return '还没人填忌口';

  const byId = new Map<string, { entry: Entry; people: number; must: boolean }>();
  for (const entries of perPerson) {
    for (const e of entries) {
      const cur = byId.get(e.id);
      if (cur) {
        cur.people += 1;
        cur.must = cur.must || e.must;
      } else {
        byId.set(e.id, { entry: e, people: 1, must: e.must });
      }
    }
  }
  if (byId.size === 0) {
    const missing = people.length - filledCount;
    return missing > 0
      ? `填了的人都没有忌口，还差 ${missing} 人没填`
      : '大家都没有忌口，随便点';
  }

  // 被更大的范围盖住的不用再说：有「海鲜」就不提「虾蟹」，人数算在一起
  const all = Array.from(byId.values()).sort((a, b) => orderOf(a.entry.id) - orderOf(b.entry.id));
  // 不碰这样东西的人：直接填了它的，加上填了更大范围的（海鲜都不吃的人也不吃虾蟹）
  const peopleFor = (id: string) => {
    const wider = new Set([id, ...ancestorsOf(id)]);
    return perPerson.filter((entries) => entries.some((e) => wider.has(e.id))).length;
  };

  const dishes = all.filter((x) => x.entry.group === 'dish');
  const strict = dishes.filter((x) => x.must || peopleFor(x.entry.id) * 2 >= filledCount);
  const strictIds = new Set(strict.map((x) => x.entry.id));
  const strictShown = strict
    .filter((x) => !ancestorsOf(x.entry.id).some((k) => strictIds.has(k)))
    .sort((a, b) => Number(b.must) - Number(a.must));
  const soft = dishes.filter(
    (x) => !strictIds.has(x.entry.id) && !ancestorsOf(x.entry.id).some((k) => byId.has(k))
  );

  const mustClauses: string[] = [];
  const otherClauses: string[] = [];

  if (strictShown.length > 0) {
    mustClauses.push(`别点${joinNouns(strictShown.map((x) => x.entry.noun))}`);
  }
  if (byId.has('halal')) mustClauses.push('要找清真餐厅');
  if (byId.has('vegetarian')) mustClauses.push('留几道素菜');
  const unclearAllergy = all.filter((x) => x.must && x.entry.group === 'other');
  for (const x of unclearAllergy) mustClauses.push(`注意「${x.entry.label}」`);
  const allergyOutsideDishes = all.filter(
    (x) => x.must && x.entry.group !== 'dish' && x.entry.group !== 'diet' && x.entry.group !== 'other'
  );
  if (allergyOutsideDishes.length > 0) {
    mustClauses.push(`别放${joinNouns(allergyOutsideDishes.map((x) => x.entry.noun))}`);
  }

  const isHotpot = HOTPOT_PATTERN.test(foodTitle);
  if (byId.has('spicy')) {
    if (!byId.get('spicy')!.must) {
      const everyoneNoSpicy = byId.get('spicy')!.people === filledCount;
      if (everyoneNoSpicy) otherClauses.push('全部做不辣的');
      else otherClauses.push(isHotpot ? '火锅要鸳鸯锅' : '要有不辣的菜');
    }
  } else if (byId.has('mildOnly')) {
    otherClauses.push('最多点微辣');
  }

  if (soft.length > 0) {
    const nouns = soft.slice(0, 3).map((x) => x.entry.noun);
    otherClauses.push(`少点${joinNouns(nouns)}`);
  }
  const sides = all.filter((x) => x.entry.group === 'side' && !x.must);
  if (sides.length > 0) {
    otherClauses.push(`${joinNouns(sides.map((x) => x.entry.noun))}分开放`);
  }
  const unclear = all.filter((x) => !x.must && x.entry.group === 'other');
  if (unclear.length > 0) {
    otherClauses.push(`留意${unclear.slice(0, 2).map((x) => `「${x.entry.label}」`).join('')}`);
  }
  if (byId.has('light')) otherClauses.push('清淡少油');
  if (byId.has('sweet') && !byId.get('sweet')!.must) otherClauses.push('别太甜');
  if (byId.has('alcohol') && !byId.get('alcohol')!.must) otherClauses.push('备点不含酒精的饮料');

  // 过敏和素食一条不删；其他最多补到 4 小句，免得一句话太长
  const room = Math.max(1, 4 - mustClauses.length);
  return [...mustClauses, ...otherClauses.slice(0, room)].join('，');
}

export function buildOrderReminder(people: DietaryPerson[], foodTitle = ''): OrderReminder {
  const perPerson = people.map((p) => dedupeForPerson(p.dietary.flatMap(parseTag)));

  // 绝对不能碰：过敏和素食，写清楚是谁
  const mustMap = new Map<string, { entry: Entry; names: string[] }>();
  people.forEach((p, i) => {
    for (const e of perPerson[i]) {
      if (!e.must) continue;
      const cur = mustMap.get(e.id);
      if (cur) cur.names.push(p.name);
      else mustMap.set(e.id, { entry: e, names: [p.name] });
    }
  });
  const must: MustLine[] = Array.from(mustMap.values())
    .sort((a, b) => {
      const diet = Number(a.entry.group === 'diet') - Number(b.entry.group === 'diet');
      return diet || b.names.length - a.names.length || orderOf(a.entry.id) - orderOf(b.entry.id);
    })
    .map((x) => ({ label: x.entry.label, names: x.names }));

  // 尽量避开：范围小的并进范围大的，按人数从多到少
  const avoidMap = new Map<string, { entry: Entry; ids: Set<string>; partial: Map<string, Set<string>> }>();
  people.forEach((p, i) => {
    for (const e of perPerson[i]) {
      if (e.must) continue;
      const cur = avoidMap.get(e.id);
      if (cur) cur.ids.add(p.id);
      else avoidMap.set(e.id, { entry: e, ids: new Set([p.id]), partial: new Map() });
    }
  });
  for (const [id, item] of Array.from(avoidMap.entries())) {
    const widest = ancestorsOf(id).filter((k) => avoidMap.has(k)).pop();
    if (!widest) continue;
    const target = avoidMap.get(widest)!;
    target.partial.set(id, new Set(item.ids));
  }
  const avoid: AvoidLine[] = Array.from(avoidMap.entries())
    .filter(([id]) => !ancestorsOf(id).some((k) => avoidMap.has(k)))
    .map(([id, item]) => {
      const everyone = new Set(item.ids);
      const notes: string[] = [];
      for (const [childId, ids] of item.partial) {
        for (const pid of ids) everyone.add(pid);
        const child = CONCEPT_BY_KEY.get(childId)!;
        notes.push(
          childId === 'mildOnly' ? `其中 ${ids.size} 人能吃微辣` : `其中 ${ids.size} 人只忌${child.noun}`
        );
      }
      return { id, label: item.entry.label, count: everyone.size, note: notes.join('，') };
    })
    .sort((a, b) => b.count - a.count || orderOf(a.id) - orderOf(b.id))
    .map(({ label, count, note }) => ({ label, count, note }));

  return {
    headline: buildHeadline(people, perPerson, foodTitle),
    must,
    avoid,
    missing: people.filter((p) => !p.dietaryFilled).map((p) => p.name),
  };
}

export function formatMustLine(line: MustLine): string {
  return `${line.label}（${line.names.join('、')}）`;
}

export function formatAvoidLine(line: AvoidLine): string {
  return `${line.label} ${line.count} 人${line.note ? `（${line.note}）` : ''}`;
}

/** 复制到群里或发给餐厅的文字，内容和卡片一致。 */
export function buildOrderReminderText(eventTitle: string, reminder: OrderReminder): string {
  const lines = [`【点菜提醒】${eventTitle}`, reminder.headline];
  if (reminder.must.length > 0) {
    lines.push(`绝对不能碰：${reminder.must.map(formatMustLine).join('；')}`);
  }
  if (reminder.avoid.length > 0) {
    lines.push(`尽量避开：${reminder.avoid.map(formatAvoidLine).join('、')}`);
  }
  if (reminder.missing.length > 0) {
    lines.push(`还没填：${reminder.missing.join('、')}`);
  }
  return lines.join('\n');
}
