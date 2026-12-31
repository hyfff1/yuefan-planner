import { describe, expect, it } from 'vitest';
import { DIETARY_PRESETS } from '../types.ts';
import {
  buildOrderReminder,
  buildOrderReminderText,
  formatAvoidLine,
  NO_DIETARY_TAG,
  normalizeDietaryForStorage,
  splitStoredDietary,
  toggleDietaryTag,
  type DietaryPerson,
} from '../dietary.ts';

function person(name: string, stored: string[]): DietaryPerson {
  return { id: `p_${name}`, name, ...splitStoredDietary(stored) };
}

describe('没有忌口 和 未填 要分得开', () => {
  it('没填是未填，选了「没有忌口」是填过', () => {
    expect(splitStoredDietary([])).toEqual({ dietary: [], dietaryFilled: false });
    expect(splitStoredDietary([NO_DIETARY_TAG])).toEqual({ dietary: [], dietaryFilled: true });
    expect(splitStoredDietary(['不吃香菜'])).toEqual({ dietary: ['不吃香菜'], dietaryFilled: true });
  });

  it('「没有忌口」和具体忌口互斥', () => {
    expect(toggleDietaryTag(['不吃葱'], NO_DIETARY_TAG)).toEqual([NO_DIETARY_TAG]);
    expect(toggleDietaryTag([NO_DIETARY_TAG], '不吃葱')).toEqual(['不吃葱']);
    expect(toggleDietaryTag(['不吃葱'], '不吃葱')).toEqual([]);
    expect(normalizeDietaryForStorage([NO_DIETARY_TAG, ' 不吃葱 ', '不吃葱'])).toEqual(['不吃葱']);
    expect(normalizeDietaryForStorage([NO_DIETARY_TAG])).toEqual([NO_DIETARY_TAG]);
  });
});

describe('点菜提醒', () => {
  it('一句话结论：过敏和多数人不吃的别点，火锅提醒鸳鸯锅', () => {
    const r = buildOrderReminder(
      [
        person('小美', ['花生 / 坚果过敏']),
        person('阿杰', ['不吃虾蟹', '完全不吃辣']),
        person('Leo', ['不吃虾蟹']),
        person('小林', [NO_DIETARY_TAG]),
      ],
      '川味老火锅'
    );
    expect(r.headline).toBe('别点花生、坚果和虾蟹，火锅要鸳鸯锅');
    expect(r.must).toEqual([{ label: '花生和坚果过敏', names: ['小美'] }]);
    expect(r.avoid.map(formatAvoidLine)).toEqual(['不吃虾蟹 2 人', '不吃辣 1 人']);
    expect(r.missing).toEqual([]);
  });

  it('不是火锅就不提鸳鸯锅', () => {
    const people = [person('A', ['完全不吃辣']), person('B', [NO_DIETARY_TAG])];
    expect(buildOrderReminder(people, '日料居酒屋').headline).toBe('要有不辣的菜');
    expect(buildOrderReminder(people).headline).toBe('要有不辣的菜');
  });

  it('按人数从多到少排', () => {
    const r = buildOrderReminder([
      person('A', ['不吃葱', '不吃香菜']),
      person('B', ['不吃香菜']),
      person('C', ['不吃香菜', '不吃牛肉', '不吃葱']),
      person('D', [NO_DIETARY_TAG]),
    ]);
    expect(r.avoid.map(formatAvoidLine)).toEqual(['不吃香菜 3 人', '不吃葱 2 人', '不吃牛肉 1 人']);
    // 4 个人里只有 1 个不吃牛肉：少点，不是别点
    expect(r.headline).toBe('少点牛肉，香菜和葱分开放');
  });

  it('不吃虾蟹 并进 海鲜都不吃，同一个人不重复数', () => {
    const r = buildOrderReminder([
      person('A', ['所有海鲜都不吃', '不吃虾蟹']),
      person('B', ['不吃虾蟹']),
      person('C', ['微辣可接受']),
      person('D', ['完全不吃辣']),
    ]);
    expect(r.avoid.map(formatAvoidLine)).toEqual([
      '不吃海鲜 2 人（其中 1 人只忌虾蟹）',
      '不吃辣 2 人（其中 1 人能吃微辣）',
    ]);
    // 一半的人不碰虾蟹，但只有 1 个人完全不吃海鲜
    expect(r.headline).toBe('别点虾蟹，要有不辣的菜，少点海鲜');
  });

  it('素食放进绝对不能碰，他勾的「不吃牛肉」不再重复列', () => {
    const r = buildOrderReminder([
      person('阿May', ['素食', '不吃牛肉', '不吃香菜']),
      person('B', [NO_DIETARY_TAG]),
      person('C', [NO_DIETARY_TAG]),
    ]);
    expect(r.must).toEqual([{ label: '素食', names: ['阿May'] }]);
    expect(r.avoid.map(formatAvoidLine)).toEqual(['不吃香菜 1 人']);
    expect(r.headline).toBe('留几道素菜，香菜分开放');
  });

  it('手填的过敏认得出来，繁体也行', () => {
    const cases: [string, string][] = [
      ['芒果过敏', '芒果过敏'],
      ['对芒果过敏', '芒果过敏'],
      ['芒果過敏', '芒果过敏'],
      ['我對蝦過敏', '虾过敏'],
      ['过敏：芒果', '芒果过敏'],
      ['芒果严重过敏', '芒果过敏'],
      ['芒果过敏很严重', '芒果过敏'],
      ['乳糖不耐受', '不能吃奶制品'],
      ['花生和坚果过敏', '花生和坚果过敏'],
      ['酒精过敏', '酒过敏'],
    ];
    for (const [input, label] of cases) {
      const r = buildOrderReminder([person('A', [input])]);
      expect([input, r.must.map((m) => m.label)]).toEqual([input, [label]]);
      expect(r.avoid).toEqual([]);
    }
    expect(buildOrderReminder([person('A', ['芒果过敏'])]).headline).toBe('别点芒果');
  });

  it('一句话里写了几样，过敏的不会漏成「尽量避开」', () => {
    const labels = (text: string) =>
      buildOrderReminder([person('A', [text])]).must.map((m) => m.label);
    expect(labels('花生，虾过敏')).toEqual(['虾过敏', '花生过敏']);
    expect(labels('过敏：花生、芒果')).toEqual(['花生过敏', '芒果过敏']);
    const mixed = buildOrderReminder([person('A', ['花生过敏，不吃辣'])]);
    expect(mixed.must.map((m) => m.label)).toEqual(['花生过敏']);
    expect(mixed.avoid.map((a) => a.label)).toEqual(['不吃辣']);
  });

  it('「不过敏」「无」不能当成过敏', () => {
    for (const text of ['不过敏', '没有过敏', '无', '都可以', '沒有']) {
      const r = buildOrderReminder([person('A', [text])]);
      expect([text, r.must, r.avoid, r.headline]).toEqual([
        text, [], [], '大家都没有忌口，随便点',
      ]);
    }
  });

  it('认不出的原样保留，不会丢', () => {
    const r = buildOrderReminder([person('A', ['最近胃不舒服']), person('B', ['肠胃敏感'])]);
    expect(r.avoid.map(formatAvoidLine)).toEqual(['最近胃不舒服 1 人']);
    expect(r.must).toEqual([{ label: '肠胃敏感', names: ['B'] }]);
    expect(r.headline).toBe('注意「肠胃敏感」，留意「最近胃不舒服」');
  });

  it('自己对虾过敏，又勾了海鲜都不吃：过敏不能被盖掉', () => {
    const r = buildOrderReminder([person('A', ['虾过敏', '所有海鲜都不吃', '不吃虾蟹'])]);
    expect(r.must).toEqual([{ label: '虾过敏', names: ['A'] }]);
    expect(r.avoid.map((a) => a.label)).toEqual(['不吃海鲜']);
  });

  it('过敏再多也不会在结论里省掉', () => {
    const r = buildOrderReminder([
      person('A', ['花生 / 坚果过敏', '芒果过敏', '鸡蛋过敏', '虾过敏', '草莓过敏', '不吃葱', '不吃姜']),
      person('B', ['素食', '不喝酒', '清淡少油', '不吃太甜']),
    ]);
    for (const word of ['花生', '坚果', '芒果', '鸡蛋', '虾', '草莓', '素菜']) {
      expect(r.headline).toContain(word);
    }
  });

  it('没人填、有人没填、都没忌口，三种说法不一样', () => {
    expect(buildOrderReminder([person('A', []), person('B', [])]).headline).toBe('还没人填忌口');
    const some = buildOrderReminder([person('A', [NO_DIETARY_TAG]), person('B', [])]);
    expect(some.headline).toBe('填了的人都没有忌口，还差 1 人没填');
    expect(some.missing).toEqual(['B']);
    expect(buildOrderReminder([person('A', [NO_DIETARY_TAG])]).headline).toBe(
      '大家都没有忌口，随便点'
    );
    expect(buildOrderReminder([]).headline).toBe('还没人填忌口');
  });

  it('每个预设标签都有对应的说法，没有一个被当成「认不出」', () => {
    for (const tag of DIETARY_PRESETS) {
      const r = buildOrderReminder([person('A', [tag])]);
      expect([tag, r.must.length + r.avoid.length]).toEqual([tag, 1]);
      expect(r.headline).not.toContain('留意');
      expect(r.headline).not.toContain('注意');
    }
  });

  it('复制出去的文字和卡片一致', () => {
    const r = buildOrderReminder(
      [
        person('小美', ['花生 / 坚果过敏']),
        person('阿May', ['素食']),
        person('阿杰', ['不吃香菜', '完全不吃辣']),
        person('Leo', []),
      ],
      '潮汕牛肉火锅'
    );
    expect(buildOrderReminderText('周六火锅局', r)).toBe(
      [
        '【点菜提醒】周六火锅局',
        '别点花生和坚果，留几道素菜，火锅要鸳鸯锅，香菜分开放',
        '绝对不能碰：花生和坚果过敏（小美）；素食（阿May）',
        '尽量避开：不吃香菜 1 人、不吃辣 1 人',
        '还没填：Leo',
      ].join('\n')
    );
  });
});
