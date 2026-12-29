import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatDateShort,
  makeSlotKey,
  type BestTimeRange,
  type ParticipantPublic,
} from '../../shared/types.ts';
import { AppIcon } from './Icons.tsx';
import { AvatarStack } from './MorandiAvatars.tsx';

interface TimeGridProps {
  dates: string[];
  startHour: number;
  endHour: number;
  participants: ParticipantPublic[];
  me: ParticipantPublic | null;
  myAvailability: string[];
  availabilityBySlot: Record<string, string[]>;
  bestTimeRanges: BestTimeRange[];
  blindLocked: boolean;
  submittedCount: number;
  onSave: (slots: string[]) => Promise<void>;
  onRequireJoin: () => void;
  onGoToFood: () => void;
}

const HEAT_BG = [
  'rgba(29,59,52,0.04)',
  'rgba(29,59,52,0.14)',
  'rgba(29,59,52,0.28)',
  'rgba(29,59,52,0.52)',
  'rgba(29,59,52,0.78)',
  '#1D3B34',
];
const HEAT_FG = ['#96A59F', '#1D3B34', '#182420', '#FFFFFF', '#FFFFFF', '#FFFFFF'];

const MEAL_ANCHORS: Record<number, string> = {
  12: '午',
  18: '晚',
  21: '夜',
};

function getHeatStep(count: number, total: number): number {
  if (count <= 0 || total <= 0) return 0;
  if (count === total) return 5;
  const ratio = count / total;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export const TimeGrid: React.FC<TimeGridProps> = ({
  dates,
  startHour,
  endHour,
  participants,
  me,
  myAvailability,
  availabilityBySlot,
  bestTimeRanges,
  blindLocked,
  submittedCount,
  onSave,
  onRequireJoin,
  onGoToFood,
}) => {
  const [viewMode, setViewMode] = useState<'paint' | 'heat'>(() =>
    me && me.hasSubmitted && !blindLocked ? 'heat' : 'paint'
  );
  const [draftSet, setDraftSet] = useState<Set<string>>(() => new Set(myAvailability));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [savedNudge, setSavedNudge] = useState(false);
  const [touchDragMode, setTouchDragMode] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [highlightFriendId, setHighlightFriendId] = useState<string | null>(null);

  const draggingRef = useRef(false);
  const dragModeRef = useRef<'add' | 'remove'>('add');
  const lastPointerTypeRef = useRef<string>('');
  const draftRef = useRef<Set<string>>(draftSet);
  const editVersionRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    draftRef.current = draftSet;
  }, [draftSet]);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // Only sync from server props when there are NO pending local edits
  useEffect(() => {
    if (!dirtyRef.current) {
      const next = new Set(myAvailability);
      setDraftSet(next);
      draftRef.current = next;
    }
  }, [myAvailability]);

  useEffect(() => {
    if (!selectedSlot && bestTimeRanges.length > 0) {
      setSelectedSlot(makeSlotKey(bestTimeRanges[0].date, bestTimeRanges[0].startHour));
    } else if (!selectedSlot && dates.length > 0) {
      setSelectedSlot(makeSlotKey(dates[0], Math.min(Math.max(18, startHour), endHour - 1)));
    }
  }, [bestTimeRanges, dates, startHour, endHour, selectedSlot]);

  const hours = useMemo(() => {
    const arr: number[] = [];
    for (let h = startHour; h < endHour; h++) arr.push(h);
    return arr;
  }, [startHour, endHour]);

  const allSlots = useMemo(() => {
    const arr: string[] = [];
    for (const d of dates) {
      for (const h of hours) arr.push(makeSlotKey(d, h));
    }
    return arr;
  }, [dates, hours]);

  const allSelected = allSlots.length > 0 && allSlots.every((sk) => draftSet.has(sk));

  const participantsById = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants]
  );

  const persistNow = async (nextSet: Set<string>, version: number, showNudge = false): Promise<boolean> => {
    if (!me) return false;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (nextSet.size === 0) {
      setSaveError('请至少选择 1 个有空时段');
      return false;
    }
    setSaving(true);
    setSaveError('');
    try {
      await onSave(Array.from(nextSet));
      // Only clear dirty if NO newer edits occurred while request was in flight
      if (editVersionRef.current === version) {
        dirtyRef.current = false;
        setDirty(false);
        if (showNudge) setSavedNudge(true);
      } else {
        // Queue a follow-up save for the latest local edits
        const latestVer = editVersionRef.current;
        const latestSet = new Set(draftRef.current);
        if (latestSet.size > 0) {
          saveTimerRef.current = setTimeout(() => {
            void persistNow(latestSet, latestVer, showNudge);
          }, 120);
        }
      }
      return true;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存失败，请点保存重试');
      return false;
    } finally {
      if (editVersionRef.current === version) {
        setSaving(false);
      }
    }
  };

  const scheduleAutoSave = (nextSet: Set<string>) => {
    if (!me) return;
    if (nextSet.size === 0) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSaveError('请至少选择 1 个有空时段');
      return;
    }
    const version = editVersionRef.current;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void persistNow(nextSet, version, false);
    }, 450);
  };

  // Global pointerup & blur cleanly end any drag so painting NEVER gets stuck
  useEffect(() => {
    const endDrag = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      scheduleAutoSave(draftRef.current);
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('blur', endDrag);
    return () => {
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      window.removeEventListener('blur', endDrag);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  const applySlotMutation = (slotKey: string, mode: 'add' | 'remove') => {
    const cur = draftRef.current;
    const has = cur.has(slotKey);
    if ((mode === 'add' && has) || (mode === 'remove' && !has)) return;
    const next = new Set(cur);
    if (mode === 'add') next.add(slotKey);
    else next.delete(slotKey);
    editVersionRef.current++;
    draftRef.current = next;
    dirtyRef.current = true;
    setDraftSet(next);
    setDirty(true);
    setSaveError('');
  };

  // Clean unified pointer handling (NO mouse double-toggle!)
  const handleCellPointerDown = (e: React.PointerEvent, slotKey: string) => {
    lastPointerTypeRef.current = e.pointerType;
    if (!me) {
      if (e.pointerType === 'mouse') onRequireJoin();
      return;
    }

    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      e.preventDefault();
      draggingRef.current = true;
      dragModeRef.current = draftRef.current.has(slotKey) ? 'remove' : 'add';
      applySlotMutation(slotKey, dragModeRef.current);
      return;
    }

    // Touch / pen drag only when user explicitly toggled 连滑涂选
    if (touchDragMode) {
      e.preventDefault();
      draggingRef.current = true;
      dragModeRef.current = draftRef.current.has(slotKey) ? 'remove' : 'add';
      applySlotMutation(slotKey, dragModeRef.current);
    }
  };

  const handleCellPointerEnter = (e: React.PointerEvent, slotKey: string) => {
    if (!draggingRef.current || e.pointerType !== 'mouse') return;
    applySlotMutation(slotKey, dragModeRef.current);
  };

  const handleGridPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current || !touchDragMode || e.pointerType === 'mouse') return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const slotKey = el?.closest('[data-slot]')?.getAttribute('data-slot');
    if (slotKey) applySlotMutation(slotKey, dragModeRef.current);
  };

  const handleCellClick = (e: React.MouseEvent, slotKey: string) => {
    // Ignore mouse clicks (already handled instantaneously on pointerdown)
    // and ignore touch clicks while drag-painting handled pointerdown.
    // detail === 0 means keyboard Enter/Space activation.
    if (e.detail !== 0 && (lastPointerTypeRef.current === 'mouse' || touchDragMode)) {
      return;
    }
    if (!me) {
      onRequireJoin();
      return;
    }
    const mode = draftRef.current.has(slotKey) ? 'remove' : 'add';
    applySlotMutation(slotKey, mode);
    scheduleAutoSave(draftRef.current);
  };

  const handleToggleDay = (date: string) => {
    if (!me) {
      onRequireJoin();
      return;
    }
    const daySlots = hours.map((h) => makeSlotKey(date, h));
    const dayAll = daySlots.every((sk) => draftRef.current.has(sk));
    const next = new Set(draftRef.current);
    for (const sk of daySlots) {
      if (dayAll) next.delete(sk);
      else next.add(sk);
    }
    editVersionRef.current++;
    draftRef.current = next;
    dirtyRef.current = true;
    setDraftSet(next);
    setDirty(true);
    scheduleAutoSave(next);
  };

  const handleSelectAll = () => {
    if (!me) {
      onRequireJoin();
      return;
    }
    setViewMode('paint');
    const next = allSelected ? new Set<string>() : new Set(allSlots);
    editVersionRef.current++;
    const ver = editVersionRef.current;
    draftRef.current = next;
    dirtyRef.current = true;
    setDraftSet(next);
    setDirty(true);
    void persistNow(next, ver, next.size > 0);
  };

  const handleClearAll = () => {
    if (!me) {
      onRequireJoin();
      return;
    }
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const next = new Set<string>();
    editVersionRef.current++;
    draftRef.current = next;
    dirtyRef.current = true;
    setDraftSet(next);
    setDirty(true);
    setSaveError('已清空当前勾选，请至少选择 1 个有空时段后再保存');
  };

  const handleQuickDinner = () => {
    if (!me) {
      onRequireJoin();
      return;
    }
    setViewMode('paint');
    const dinnerHours = hours.filter((h) => h >= 18 && h < 21);
    const targetHours =
      dinnerHours.length > 0 ? dinnerHours : hours.slice(-Math.min(3, hours.length));
    const next = new Set(draftRef.current);
    for (const d of dates) {
      for (const h of targetHours) {
        next.add(makeSlotKey(d, h));
      }
    }
    editVersionRef.current++;
    const ver = editVersionRef.current;
    draftRef.current = next;
    dirtyRef.current = true;
    setDraftSet(next);
    setDirty(true);
    void persistNow(next, ver, true);
  };

  const selectedIds = selectedSlot ? (availabilityBySlot[selectedSlot] ?? []) : [];
  const selectedPeople = selectedIds
    .map((id) => participantsById.get(id))
    .filter((p): p is ParticipantPublic => Boolean(p));
  const [selDate, selHourStr] = (selectedSlot ?? '').split('T');

  const gridColsStyle = {
    gridTemplateColumns: `46px repeat(${dates.length}, minmax(64px, 1fr))`,
  };

  return (
    <div className="space-y-3.5">
      {/* Compact toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex p-0.5 rounded-full bg-[#E9EEE8]">
          <button
            type="button"
            onClick={() => setViewMode('heat')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer ${
              viewMode === 'heat' ? 'bg-white text-[#182420] shadow-xs' : 'text-[#5D6E68]'
            }`}
          >
            热力图
          </button>
          <button
            type="button"
            onClick={() => setViewMode('paint')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer ${
              viewMode === 'paint' ? 'bg-white text-[#182420] shadow-xs' : 'text-[#5D6E68]'
            }`}
          >
            涂我的{draftSet.size > 0 ? ` (${draftSet.size})` : ''}
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleSelectAll}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors ${
              allSelected
                ? 'bg-[#1D3B34] text-white'
                : 'bg-[#E9F0EC] text-[#1D3B34] hover:bg-[#DCE4DB]'
            }`}
          >
            <AppIcon name="check" size={12} color={allSelected ? '#FFFFFF' : '#1D3B34'} />
            <span>{allSelected ? '已全选' : '全部有空'}</span>
          </button>
          <button
            type="button"
            onClick={handleQuickDinner}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium bg-[#E9F0EC] text-[#1D3B34] hover:bg-[#DCE4DB] transition-colors cursor-pointer"
          >
            <AppIcon name="spark" active size={12} color="#1D3B34" />
            <span>晚饭</span>
          </button>
          {viewMode === 'paint' && draftSet.size > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="px-2.5 py-1.5 rounded-full text-xs font-medium bg-white border border-[#E3E8E1] text-[#5D6E68] hover:text-[#9A3412] cursor-pointer"
            >
              清空
            </button>
          )}
        </div>
      </div>

      {/* Blind notice */}
      {viewMode === 'heat' && blindLocked && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-white border border-[#E3E8E1] text-xs text-[#5D6E68]">
          <AppIcon name="blind" active size={16} color="#1D3B34" className="shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <span className="font-semibold text-[#182420]">盲投模式进行中</span>（已有{' '}
            {submittedCount} 人提交）。先切到「涂我的」保存你的时间，立即解锁大家的热力图。
          </div>
        </div>
      )}

      {/* Mobile optional drag-paint toggle in Paint mode */}
      {viewMode === 'paint' && (
        <div className="flex items-center justify-between gap-2 px-1 text-xs text-[#5D6E68]">
          <span>
            {touchDragMode ? '连滑模式已开：手指划过即可连选' : '点格子或点日期全选；电脑可直接拖涂'}
          </span>
          <button
            type="button"
            onClick={() => setTouchDragMode((v) => !v)}
            className={`sm:hidden shrink-0 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer ${
              touchDragMode
                ? 'bg-[#1D3B34] border-[#1D3B34] text-white'
                : 'bg-white border-[#E3E8E1] text-[#5D6E68]'
            }`}
          >
            {touchDragMode ? '退出连滑' : '连滑涂选'}
          </button>
        </div>
      )}

      {/* Participant highlight pills */}
      {viewMode === 'heat' && !blindLocked && participants.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {participants.map((p) => {
            const active = highlightFriendId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setHighlightFriendId(active ? null : p.id)}
                className={`shrink-0 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  active ? 'bg-[#1D3B34] text-white' : 'bg-white border border-[#E3E8E1] text-[#5D6E68]'
                }`}
              >
                {p.name}
                {me?.id === p.id ? ' (我)' : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Elevated time grid card with Fused Continuous Time Bars & EXACT 39px pitch */}
      <div
        className="surface-card p-3.5 overflow-x-auto"
        style={viewMode === 'paint' && touchDragMode ? { touchAction: 'none' } : undefined}
        onPointerMove={viewMode === 'paint' ? handleGridPointerMove : undefined}
      >
        <div className="min-w-fit">
          {/* Date header */}
          <div className="grid gap-2 mb-2.5 items-center" style={gridColsStyle}>
            <span className="sticky left-0 z-10 bg-white" />
            {dates.map((d) => {
              const dayAll =
                hours.length > 0 && hours.every((h) => draftSet.has(makeSlotKey(d, h)));
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => viewMode === 'paint' && handleToggleDay(d)}
                  title={viewMode === 'paint' ? '点击全选/清空这一天' : undefined}
                  className={`py-1 px-2 rounded-full text-center text-xs font-medium tabular-nums ${
                    viewMode === 'paint'
                      ? dayAll
                        ? 'bg-[#1D3B34] text-white cursor-pointer'
                        : 'hover:bg-[#F1F4F0] text-[#182420] cursor-pointer'
                      : 'text-[#182420]'
                  }`}
                >
                  {formatDateShort(d)}
                </button>
              );
            })}
          </div>

          {/* Fused Columns */}
          <div className="grid gap-2" style={gridColsStyle}>
            {/* Sticky Left Hour Axis with mealtime anchors */}
            <div className="sticky left-0 z-10 bg-white flex flex-col">
              {hours.map((h, idx) => {
                const meal = MEAL_ANCHORS[h];
                return (
                  <div
                    key={h}
                    className={`h-9 flex items-center justify-end gap-1 pr-2 text-xs tabular-nums ${
                      meal ? 'text-[#182420] font-semibold' : 'text-[#96A59F]'
                    }`}
                    style={{ marginTop: idx === 0 ? 0 : 3 }}
                  >
                    {meal && <span className="text-[#1D3B34]">{meal}</span>}
                    <span>{h}</span>
                  </div>
                );
              })}
            </div>

            {/* Day Columns */}
            {dates.map((d) => (
              <div key={d} className="flex flex-col">
                {hours.map((h, idx) => {
                  const sk = makeSlotKey(d, h);
                  const prevSk = idx > 0 ? makeSlotKey(d, hours[idx - 1]) : null;
                  const nextSk = idx < hours.length - 1 ? makeSlotKey(d, hours[idx + 1]) : null;

                  if (viewMode === 'paint') {
                    const mine = draftSet.has(sk);
                    const prevMine = prevSk !== null && draftSet.has(prevSk);
                    const nextMine = nextSk !== null && draftSet.has(nextSk);
                    const fuseTop = mine && prevMine;
                    const fuseBot = mine && nextMine;
                    const rTop = fuseTop ? '2px' : '10px';
                    const rBot = fuseBot ? '2px' : '10px';
                    const hPx = idx === 0 ? 36 : fuseTop ? 39 : 36;
                    const mtPx = idx === 0 ? 0 : fuseTop ? 0 : 3;

                    return (
                      <button
                        key={sk}
                        type="button"
                        data-slot={sk}
                        aria-label={`${d} ${h}:00 ${mine ? '有空' : '未选'}`}
                        onPointerDown={(e) => handleCellPointerDown(e, sk)}
                        onPointerEnter={(e) => handleCellPointerEnter(e, sk)}
                        onClick={(e) => handleCellClick(e, sk)}
                        className="w-full flex items-center justify-center text-xs tabular-nums font-medium cursor-pointer select-none"
                        style={{
                          height: `${hPx}px`,
                          marginTop: `${mtPx}px`,
                          borderRadius: `${rTop} ${rTop} ${rBot} ${rBot}`,
                          backgroundColor: mine ? '#1D3B34' : 'rgba(29,59,52,0.04)',
                          color: mine ? '#FFFFFF' : 'transparent',
                          // Instant 60fps feedback while painting (no sluggish fade lag!)
                          transition: 'none',
                        }}
                      >
                        {mine && !prevMine ? `${h}:00 起` : ''}
                      </button>
                    );
                  }

                  // Heatmap mode
                  const ids = availabilityBySlot[sk] ?? [];
                  const cnt = ids.length;
                  const prevCnt = prevSk !== null ? (availabilityBySlot[prevSk] ?? []).length : -1;
                  const nextCnt = nextSk !== null ? (availabilityBySlot[nextSk] ?? []).length : -1;
                  const fuseTop = cnt > 0 && prevCnt === cnt;
                  const fuseBot = cnt > 0 && nextCnt === cnt;
                  const rTop = fuseTop ? '2px' : '10px';
                  const rBot = fuseBot ? '2px' : '10px';
                  const step = blindLocked ? (cnt > 0 ? 4 : 0) : getHeatStep(cnt, participants.length);
                  const isSelected = selectedSlot === sk;
                  const dimmed = Boolean(
                    !blindLocked && highlightFriendId && !ids.includes(highlightFriendId)
                  );
                  const showLabel = cnt > 0 && (!fuseTop || isSelected);
                  const hPx = idx === 0 ? 36 : fuseTop ? 39 : 36;
                  const mtPx = idx === 0 ? 0 : fuseTop ? 0 : 3;

                  return (
                    <button
                      key={sk}
                      type="button"
                      onClick={() => setSelectedSlot(sk)}
                      className="time-slot-cell w-full flex items-center justify-center text-xs tabular-nums font-semibold cursor-pointer"
                      style={{
                        height: `${hPx}px`,
                        marginTop: `${mtPx}px`,
                        borderRadius: `${rTop} ${rTop} ${rBot} ${rBot}`,
                        backgroundColor: HEAT_BG[step],
                        color: HEAT_FG[step],
                        opacity: dimmed ? 0.22 : 1,
                        boxShadow: isSelected ? 'inset 0 0 0 1.5px rgba(29,59,52,0.55)' : 'none',
                      }}
                    >
                      {blindLocked
                        ? cnt > 0 && !fuseTop
                          ? '我'
                          : ''
                        : showLabel
                          ? `${cnt}/${participants.length}`
                          : ''}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Paint mode footer */}
      {viewMode === 'paint' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs px-1">
            <span className={saveError ? 'text-[#9A3412]' : 'text-[#5D6E68]'}>
              {saveError || `已选 ${draftSet.size} / ${allSlots.length} 个小时`}
            </span>
            <span className="tabular-nums text-[#5D6E68]">
              {saving ? '保存中…' : dirty ? '待保存' : '已同步'}
            </span>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              if (!me) return onRequireJoin();
              const ok = await persistNow(draftRef.current, editVersionRef.current, true);
              if (ok) setViewMode('heat');
            }}
            className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {saving ? '保存中…' : me ? '保存我的时间并看热力图' : '先填昵称开始选时间'}
          </button>
        </div>
      )}

      {/* Next-step gentle nudge after saving */}
      {savedNudge && (
        <div className="surface-card px-4 py-3 flex items-center justify-between gap-2 text-xs">
          <span className="text-[#1D3B34] font-medium">档期已记下，接下来选吃什么？</span>
          <button
            type="button"
            onClick={onGoToFood}
            className="px-3 py-1 rounded-full bg-[#1D3B34] text-white font-medium cursor-pointer shrink-0"
          >
            去投餐厅 →
          </button>
        </div>
      )}

      {/* Heatmap Detail Card + Recommended Continuous Ranges */}
      {viewMode === 'heat' && !blindLocked && (
        <div className="space-y-3">
          {selectedSlot && (
            <div className="surface-card px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="text-xs font-semibold tabular-nums text-[#182420]">
                  {formatDateShort(selDate)} · {selHourStr}:00–
                  {String(Number(selHourStr) + 1).padStart(2, '0')}:00{' '}
                  <span className="text-[#1D3B34] ml-1">
                    {selectedPeople.length}/{participants.length} 人可约
                  </span>
                </div>
                <div className="text-xs text-[#5D6E68] truncate">
                  {selectedPeople.length > 0
                    ? selectedPeople
                        .map((p) => (p.travelNote ? `${p.name}(${p.travelNote})` : p.name))
                        .join('、')
                    : '这个时间暂时没人选'}
                </div>
              </div>
              <AvatarStack names={selectedPeople.map((p) => p.name)} maxShow={4} size={24} />
            </div>
          )}

          {bestTimeRanges.length > 0 && (
            <div className="surface-card p-3.5 space-y-2">
              <div className="text-xs font-semibold text-[#5D6E68] px-1">推荐聚餐连续时段</div>
              <div className="space-y-1.5">
                {bestTimeRanges.map((r, i) => (
                  <button
                    key={`${r.date}-${r.startHour}-${i}`}
                    type="button"
                    onClick={() => setSelectedSlot(makeSlotKey(r.date, r.startHour))}
                    className="w-full px-3 py-2.5 rounded-[12px] bg-[#F1F4F0] hover:bg-[#DCE4DB] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold tabular-nums text-[#182420]">
                        {formatDateShort(r.date)} {String(r.startHour).padStart(2, '0')}:00–
                        {String(r.endHour).padStart(2, '0')}:00
                      </div>
                      <div className="text-xs text-[#5D6E68] truncate">
                        {r.participantNames.join('、')}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-semibold tabular-nums px-2.5 py-0.5 rounded-full bg-[#E9F0EC] text-[#1D3B34]">
                      {r.count}/{r.totalParticipants}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
