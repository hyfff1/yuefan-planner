import React, { useMemo, useState } from 'react';
import { ACTIVITY_PRESETS, FOOD_PRESETS, formatDateShort, makeSlotKey } from '../../shared/types.ts';
import { createEvent, joinEvent, saveAvailability } from '../api.ts';
import { AppIcon } from '../components/Icons.tsx';
import {
  getLastNickname,
  getRecentRooms,
  removeRecentRoom,
  saveLastNickname,
  saveRecentRoom,
  type RecentRoom,
} from '../utils/recentRooms.ts';

interface CreateEventPageProps {
  onCreated: (eventId: string, justCreated?: boolean) => void;
}

interface CalDay {
  iso: string;
  dayNum: number;
  month: number;
  weekday: number; // 0=Sun..6=Sat
  isWeekend: boolean;
  isMonthStart: boolean;
  isToday: boolean;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildAlignedCalendar(weeks = 3): { leadingBlanks: number; days: CalDay[] } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // Mon=0 ... Sun=6
  const monIndex = (today.getDay() + 6) % 7;
  const totalDays = weeks * 7;
  const days: CalDay[] = [];
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const wd = d.getDay();
    days.push({
      iso: toIsoDate(d),
      dayNum: d.getDate(),
      month: d.getMonth() + 1,
      weekday: wd,
      isWeekend: wd === 0 || wd === 6,
      isMonthStart: i === 0 || d.getDate() === 1,
      isToday: i === 0,
    });
  }
  return { leadingBlanks: monIndex, days };
}

/** Sunday-safe weekend helper */
function getWeekendDates(offsetWeeks: 0 | 1): string[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dow = today.getDay(); // 0=Sun..6=Sat
  const results: string[] = [];

  if (offsetWeeks === 0) {
    if (dow === 0) {
      // Today is Sunday: only today belongs to "this weekend"
      results.push(toIsoDate(today));
    } else if (dow === 6) {
      const sun = new Date(today);
      sun.setDate(today.getDate() + 1);
      results.push(toIsoDate(today), toIsoDate(sun));
    } else {
      const sat = new Date(today);
      sat.setDate(today.getDate() + (6 - dow));
      const sun = new Date(sat);
      sun.setDate(sat.getDate() + 1);
      results.push(toIsoDate(sat), toIsoDate(sun));
    }
  } else {
    // Next week's Sat + Sun
    const daysToNextSat = dow === 0 ? 6 : 6 - dow + 7;
    const sat = new Date(today);
    sat.setDate(today.getDate() + daysToNextSat);
    const sun = new Date(sat);
    sun.setDate(sat.getDate() + 1);
    results.push(toIsoDate(sat), toIsoDate(sun));
  }
  return results;
}

export const CreateEventPage: React.FC<CreateEventPageProps> = ({ onCreated }) => {
  const calendar = useMemo(() => buildAlignedCalendar(3), []);
  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>(() => getRecentRooms());
  const [dateHint, setDateHint] = useState('');

  const [title, setTitle] = useState('');
  const [hostName, setHostName] = useState(() => getLastNickname());
  const [description, setDescription] = useState('');
  const [selectedDates, setSelectedDates] = useState<string[]>(() => getWeekendDates(0));
  const [startHour, setStartHour] = useState(11);
  const [endHour, setEndHour] = useState(23);

  const [selectedFoods, setSelectedFoods] = useState<string[]>([
    '潮汕牛肉火锅',
    '炭火烤肉',
    '日料居酒屋',
  ]);
  const [customFood, setCustomFood] = useState('');

  const [selectedActivities, setSelectedActivities] = useState<string[]>(['桌游', '咖啡馆聊天']);
  const [customActivity, setCustomActivity] = useState('');
  const [showAllActivities, setShowAllActivities] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [blindMode, setBlindMode] = useState(true);
  const [enableBudget, setEnableBudget] = useState(false);
  const [hostAllAvailable, setHostAllAvailable] = useState(true);
  const [hostPin, setHostPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const toggleDate = (iso: string) => {
    setSelectedDates((prev) => {
      if (prev.includes(iso)) {
        if (prev.length <= 1) {
          setDateHint('至少保留 1 个候选日期');
          setTimeout(() => setDateHint(''), 2000);
          return prev;
        }
        return prev.filter((x) => x !== iso);
      }
      setDateHint('');
      return [...prev, iso].sort();
    });
  };

  const toggleItem = (setList: React.Dispatch<React.SetStateAction<string[]>>, val: string) => {
    setList((prev) => (prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]));
  };

  const addCustom = (
    val: string,
    clear: () => void,
    list: string[],
    setList: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    const clean = val.trim();
    if (!clean) return;
    if (!list.includes(clean)) setList((prev) => [...prev, clean]);
    clear();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('给这次聚会起个标题吧，比如「周末老友聚餐局」');
      return;
    }
    if (selectedDates.length === 0) {
      setError('请至少选择 1 个候选日期');
      return;
    }
    if (endHour <= startHour) {
      setError('结束时间需要晚于开始时间');
      return;
    }
    if (hostPin.trim() && !/^[A-Za-z0-9]{4}$/.test(hostPin.trim())) {
      setError('换设备管理密码需为 4 位数字或字母');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await createEvent({
        title: title.trim(),
        description: description.trim(),
        dates: selectedDates,
        startHour,
        endHour,
        blindMode,
        enableBudget,
        hostPin: hostPin.trim() || undefined,
        foodPresets: selectedFoods,
        activityPresets: selectedActivities,
      });

      const allSlots: string[] = [];
      for (const d of selectedDates) {
        for (let h = startHour; h < endHour; h++) {
          allSlots.push(makeSlotKey(d, h));
        }
      }

      const cleanHost = hostName.trim();
      if (cleanHost) {
        saveLastNickname(cleanHost);
        try {
          await joinEvent(res.id, cleanHost);
          if (hostAllAvailable && allSlots.length > 0) {
            await saveAvailability(res.id, allSlots);
          }
        } catch {
          if (hostAllAvailable) {
            try { localStorage.setItem(`yueyiju:autoAllAvail:${res.id}`, '1'); } catch { /* ignore */ }
          }
        }
      } else if (hostAllAvailable) {
        try { localStorage.setItem(`yueyiju:autoAllAvail:${res.id}`, '1'); } catch { /* ignore */ }
      }
      saveRecentRoom({ id: res.id, title: title.trim(), role: 'host' });
      onCreated(res.id, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const visibleActivities = showAllActivities
    ? ACTIVITY_PRESETS
    : ACTIVITY_PRESETS.slice(0, 8);
  const hiddenActivityCount = Math.max(0, ACTIVITY_PRESETS.length - 8);

  return (
    <div className="min-h-screen bg-[#F4F6F3] text-[#182420]">
      <div className="max-w-[480px] mx-auto px-4 py-7 sm:py-11 space-y-5">
        <header className="px-1 flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[#1D3B34]" />
          <h1 className="text-[22px] font-bold tracking-tight text-[#182420]">随便吧</h1>
        </header>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Basic info */}
          <section className="surface-card p-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-[#5D6E68] mb-1.5">
                聚会标题 <span className="text-[#9A3412]">*</span>
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={60}
                placeholder="例如：周末老友聚餐局"
                className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] border border-transparent text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none focus:bg-white focus:border-black/15 transition-colors"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1.5">
                  你的昵称（可选，建好自动入局）
                </label>
                <input
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  maxLength={20}
                  placeholder="比如：小林"
                  className="w-full h-10 px-3.5 rounded-[12px] bg-[#F1F4F0] border border-transparent text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none focus:bg-white focus:border-black/15 transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1.5">
                  一句话补充（可选）
                </label>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={240}
                  placeholder="好久没聚，顺便聊聊近况"
                  className="w-full h-10 px-3.5 rounded-[12px] bg-[#F1F4F0] border border-transparent text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none focus:bg-white focus:border-black/15 transition-colors"
                />
              </div>
            </div>
          </section>

          {/* Aligned Mon–Sun Calendar & Hours */}
          <section className="surface-card p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <AppIcon name="calendar" size={16} color="#1D3B34" />
                <h2 className="text-sm font-semibold text-[#182420]">候选日期</h2>
              </div>
              <span className="text-xs text-[#5D6E68] tabular-nums">
                已选 {selectedDates.length} 天
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedDates(getWeekendDates(0))}
                className="px-3 py-1 rounded-full text-xs font-medium bg-[#E9EEE8] text-[#182420] hover:bg-[#DCE4DB] transition-colors cursor-pointer"
              >
                本周末
              </button>
              <button
                type="button"
                onClick={() => setSelectedDates(getWeekendDates(1))}
                className="px-3 py-1 rounded-full text-xs font-medium bg-[#E9EEE8] text-[#182420] hover:bg-[#DCE4DB] transition-colors cursor-pointer"
              >
                下周末
              </button>
              <button
                type="button"
                onClick={() => setSelectedDates(calendar.days.slice(0, 5).map((d) => d.iso))}
                className="px-3 py-1 rounded-full text-xs font-medium bg-[#E9EEE8] text-[#182420] hover:bg-[#DCE4DB] transition-colors cursor-pointer"
              >
                未来 5 天
              </button>
              {dateHint && (
                <span className="text-xs text-[#9A3412] self-center ml-1">{dateHint}</span>
              )}
            </div>

            {/* True Mon–Sun aligned grid */}
            <div className="space-y-1">
              <div className="grid grid-cols-7 gap-1 text-center text-xs text-[#96A59F] pb-1">
                {['一', '二', '三', '四', '五', '六', '日'].map((wd) => (
                  <span key={wd}>{wd}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: calendar.leadingBlanks }).map((_, i) => (
                  <span key={`blank-${i}`} />
                ))}
                {calendar.days.map((d) => {
                  const active = selectedDates.includes(d.iso);
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      onClick={() => toggleDate(d.iso)}
                      className={`h-11 rounded-[12px] flex flex-col items-center justify-center transition-all cursor-pointer relative ${
                        active
                          ? 'bg-[#1D3B34] text-white font-semibold'
                          : d.isWeekend
                            ? 'bg-[#F1F4F0] text-[#182420] hover:bg-[#DCE4DB]'
                            : 'bg-transparent text-[#5D6E68] hover:bg-[#F1F4F0]'
                      }`}
                    >
                      {d.isMonthStart && !active && (
                        <span className="text-[10px] leading-none text-[#1D3B34] font-medium mb-0.5">
                          {d.month}月
                        </span>
                      )}
                      {d.isMonthStart && active && (
                        <span className="text-[10px] leading-none opacity-75 mb-0.5">
                          {d.month}月
                        </span>
                      )}
                      <span className="text-xs tabular-nums">{d.dayNum}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedDates.length > 0 && (
              <div className="text-xs text-[#5D6E68] truncate tabular-nums">
                {selectedDates.map(formatDateShort).join(' · ')}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E3E8E1]">
              <div>
                <label className="block text-xs text-[#5D6E68] mb-1">开始时间</label>
                <select
                  value={startHour}
                  onChange={(e) => setStartHour(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-[10px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                >
                  {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#5D6E68] mb-1">结束时间</label>
                <select
                  value={endHour}
                  onChange={(e) => setEndHour(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-[10px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                >
                  {Array.from({ length: 17 }, (_, i) => i + 8).map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Host default all-available toggle (ON by default) */}
            <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-[#E3E8E1]">
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-semibold text-[#182420]">
                  我本人默认以上时间全都有空
                </div>
                <p className="text-xs text-[#5D6E68]">
                  建好自动选满以上时间段，不用再手涂。
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={hostAllAvailable}
                onClick={() => setHostAllAvailable((v) => !v)}
                className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                  hostAllAvailable ? 'bg-[#1D3B34]' : 'bg-[#D4D4D8]'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    hostAllAvailable ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Food Presets */}
          <section className="surface-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <AppIcon name="food" size={16} color="#1D3B34" />
                <h2 className="text-sm font-semibold text-[#182420]">吃什么预设</h2>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#96A59F] tabular-nums">{selectedFoods.length} 项</span>
                <button
                  type="button"
                  onClick={() => {
                    const allTitles = FOOD_PRESETS.map((p) => p.title);
                    const hasAll = allTitles.every((t) => selectedFoods.includes(t));
                    setSelectedFoods((prev) =>
                      hasAll
                        ? prev.filter((t) => !allTitles.includes(t))
                        : Array.from(new Set([...prev, ...allTitles]))
                    );
                  }}
                  className="font-medium text-[#1D3B34] hover:underline cursor-pointer"
                >
                  {FOOD_PRESETS.every((p) => selectedFoods.includes(p.title)) ? '取消全选' : '全选'}
                </button>
                {selectedFoods.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedFoods([])}
                    className="text-[#5D6E68] hover:text-[#9A3412] cursor-pointer"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FOOD_PRESETS.map((p) => {
                const active = selectedFoods.includes(p.title);
                return (
                  <button
                    key={p.title}
                    type="button"
                    onClick={() => toggleItem(setSelectedFoods, p.title)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1D3B34] text-white'
                        : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                    }`}
                  >
                    {p.title}
                  </button>
                );
              })}
              {selectedFoods
                .filter((t) => !FOOD_PRESETS.some((p) => p.title === t))
                .map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleItem(setSelectedFoods, t)}
                    className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#1D3B34] text-white cursor-pointer"
                  >
                    {t} ×
                  </button>
                ))}
            </div>
            <div className="flex gap-2">
              <input
                value={customFood}
                onChange={(e) => setCustomFood(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustom(customFood, () => setCustomFood(''), selectedFoods, setSelectedFoods);
                  }
                }}
                placeholder="补充想吃的店或菜系"
                className="flex-1 h-10 px-3.5 rounded-full bg-[#F1F4F0] text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addCustom(customFood, () => setCustomFood(''), selectedFoods, setSelectedFoods)}
                className="px-4 h-10 rounded-full bg-[#E9EEE8] text-xs font-medium text-[#182420] cursor-pointer shrink-0"
              >
                添加
              </button>
            </div>
          </section>

          {/* Activity Presets (Cleanly collapsed to 8 + toggle + Select All) */}
          <section className="surface-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <AppIcon name="activity" size={16} color="#1D3B34" />
                <h2 className="text-sm font-semibold text-[#182420]">玩什么预设</h2>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#96A59F] tabular-nums">{selectedActivities.length} 项</span>
                <button
                  type="button"
                  onClick={() => {
                    const allTitles = ACTIVITY_PRESETS.map((p) => p.title);
                    const hasAll = allTitles.every((t) => selectedActivities.includes(t));
                    setSelectedActivities((prev) =>
                      hasAll
                        ? prev.filter((t) => !allTitles.includes(t))
                        : Array.from(new Set([...prev, ...allTitles]))
                    );
                  }}
                  className="font-medium text-[#1D3B34] hover:underline cursor-pointer"
                >
                  {ACTIVITY_PRESETS.every((p) => selectedActivities.includes(p.title))
                    ? '取消全选'
                    : '全选'}
                </button>
                {selectedActivities.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedActivities([])}
                    className="text-[#5D6E68] hover:text-[#9A3412] cursor-pointer"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {visibleActivities.map((p) => {
                const active = selectedActivities.includes(p.title);
                return (
                  <button
                    key={p.title}
                    type="button"
                    onClick={() => toggleItem(setSelectedActivities, p.title)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1D3B34] text-white'
                        : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                    }`}
                  >
                    {p.title}
                  </button>
                );
              })}
              {/* Always show selected items beyond the first 8 */}
              {!showAllActivities &&
                selectedActivities
                  .filter(
                    (t) =>
                      !visibleActivities.some((v) => v.title === t) &&
                      ACTIVITY_PRESETS.some((p) => p.title === t)
                  )
                  .map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleItem(setSelectedActivities, t)}
                      className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#1D3B34] text-white cursor-pointer"
                    >
                      {t} ×
                    </button>
                  ))}
              {selectedActivities
                .filter((t) => !ACTIVITY_PRESETS.some((p) => p.title === t))
                .map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleItem(setSelectedActivities, t)}
                    className="px-3 py-1.5 rounded-full text-xs font-medium bg-[#1D3B34] text-white cursor-pointer"
                  >
                    {t} ×
                  </button>
                ))}
              {hiddenActivityCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllActivities((v) => !v)}
                  className="px-3 py-1.5 rounded-full text-xs font-medium bg-transparent border border-black/10 text-[#5D6E68] hover:text-[#182420] cursor-pointer"
                >
                  {showAllActivities ? '收起' : `更多玩法 +${hiddenActivityCount}`}
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                value={customActivity}
                onChange={(e) => setCustomActivity(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustom(
                      customActivity,
                      () => setCustomActivity(''),
                      selectedActivities,
                      setSelectedActivities
                    );
                  }
                }}
                placeholder="补充想玩的活动"
                className="flex-1 h-10 px-3.5 rounded-full bg-[#F1F4F0] text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  addCustom(
                    customActivity,
                    () => setCustomActivity(''),
                    selectedActivities,
                    setSelectedActivities
                  )
                }
                className="px-4 h-10 rounded-full bg-[#E9EEE8] text-xs font-medium text-[#182420] cursor-pointer shrink-0"
              >
                添加
              </button>
            </div>
          </section>

          {/* Advanced settings */}
          <section className="surface-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full px-4 py-3.5 flex items-center justify-between text-xs font-medium text-[#182420] cursor-pointer"
            >
              <span>
                高级设置（{blindMode ? '盲投默认已开' : '盲投已关'} / 换设备管理密码）
              </span>
              <AppIcon
                name="chevronDown"
                size={15}
                color="#5D6E68"
                className={`transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
              />
            </button>
            {showAdvanced && (
              <div className="px-4 pb-4 pt-3 border-t border-[#E3E8E1] space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[#182420] flex items-center gap-1.5">
                      <AppIcon name="blind" active={blindMode} size={15} color="#1D3B34" />
                      盲投模式
                    </div>
                    <p className="text-xs text-[#5D6E68] leading-relaxed">
                      提交自己的选择前，不显示他人的选择与票数。
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={blindMode}
                    onClick={() => setBlindMode((v) => !v)}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                      blindMode ? 'bg-[#1D3B34]' : 'bg-[#D4D4D8]'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        blindMode ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[#182420] flex items-center gap-1.5">
                      <AppIcon name="diet" active={enableBudget} size={15} color="#1D3B34" />
                      收集人均预算
                    </div>
                    <p className="text-xs text-[#5D6E68] leading-relaxed">
                      开启后可选择预算上限（≤200 / 400 / 600 / 800）。
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enableBudget}
                    onClick={() => setEnableBudget((v) => !v)}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                      enableBudget ? 'bg-[#1D3B34]' : 'bg-[#D4D4D8]'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        enableBudget ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#182420] mb-1">
                    换设备管理密码（可选，4 位）
                  </label>
                  <p className="text-xs text-[#5D6E68] mb-2 leading-relaxed">
                    本机默认记住发起人身份，可留空；换设备定局时使用。
                  </p>
                  <input
                    value={hostPin}
                    onChange={(e) => setHostPin(e.target.value)}
                    maxLength={4}
                    placeholder="留空即可，或设 4 位如 2026"
                    className="w-full h-10 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
                  />
                </div>
              </div>
            )}
          </section>

          {error && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-[#9A3412]/8 text-[#9A3412] text-xs font-medium">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 rounded-full bg-[#1D3B34] text-white text-sm font-semibold hover:bg-[#162E28] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {submitting ? '正在创建…' : '创建并生成邀请卡'}
          </button>
        </form>

        {/* P1 Upgrade: Recent rooms shortcut */}
        {recentRooms.length > 0 && (
          <section className="surface-card p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#5D6E68]">我最近的局</div>
            <div className="divide-y divide-[#E3E8E1]">
              {recentRooms.map((r) => (
                <div
                  key={r.id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => onCreated(r.id, false)}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left hover:opacity-75 transition-opacity cursor-pointer"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-sm font-medium text-[#182420] truncate">{r.title}</span>
                      {r.role === 'host' && (
                        <span className="px-2 py-0.5 rounded-full bg-[#E9EEE8] text-[11px] text-[#5D6E68] shrink-0">
                          发起
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-[#96A59F] shrink-0">进入 →</span>
                  </button>
                  <button
                    type="button"
                    aria-label="移除记录"
                    title="移除记录"
                    onClick={() => {
                      removeRecentRoom(r.id);
                      setRecentRooms((prev) => prev.filter((item) => item.id !== r.id));
                    }}
                    className="w-6 h-6 rounded-full text-[#96A59F] hover:text-[#9A3412] hover:bg-[#9A3412]/8 inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <AppIcon name="close" size={12} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
