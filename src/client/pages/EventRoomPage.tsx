import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatDateShort,
  makeSlotKey,
  type EventRoomResponse,
  type OptionCategory,
  type RankedOption,
  type VoteType,
} from '../../shared/types.ts';
import { splitStoredDietary } from '../../shared/dietary.ts';
import {
  addComment,
  addExpense,
  addOption,
  ApiError,
  bulkLikeCategory,
  castVote,
  clearStoredSessionToken,
  copyToClipboard,
  deleteComment,
  deleteExpense,
  deleteOption,
  deleteParticipant,
  fetchEventRoom,
  finalizeEvent,
  joinEvent,
  renameMe,
  reopenEvent,
  saveAvailability,
  toggleExpenseSettlement,
  updateEvent,
  updateProfile,
  verifyHostPin,
} from '../api.ts';
import { downloadEventIcs } from '../utils/icsExport.ts';
import {
  buildWeChatAnnouncementText,
  buildWeChatInviteText,
  generateInvitationPoster,
  generateShareInviteCard,
} from '../utils/posterCanvas.ts';
import { removeRecentRoom, saveLastNickname, saveRecentRoom } from '../utils/recentRooms.ts';
import { AppIcon } from '../components/Icons.tsx';
import { AvatarStack } from '../components/MorandiAvatars.tsx';
import { TimeGrid } from '../components/TimeGrid.tsx';
import { OptionVotingPanel } from '../components/OptionVotingPanel.tsx';
import { DecisionWheelModal } from '../components/DecisionWheelModal.tsx';
import { DietaryStepPanel } from '../components/DietaryStepPanel.tsx';
import { ProfileCommentsPanel } from '../components/ProfileCommentsPanel.tsx';
import { FinalizeAndPosterModal } from '../components/FinalizeAndPosterModal.tsx';
import { ResultsPanel } from '../components/ResultsPanel.tsx';
import { BillSplitPanel } from '../components/BillSplitPanel.tsx';

interface EventRoomPageProps {
  eventId: string;
  onNavigateHome: () => void;
}

type RoomTab = 'time' | 'food' | 'activity' | 'dietary' | 'results' | 'profile' | 'bill';

/** 没选时间就不能去的几步；备注和账单一直开着 */
const STEPS_AFTER_TIME: RoomTab[] = ['food', 'activity', 'dietary', 'results'];

function toIsoDateLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function buildEditDateChoices(existingDates: string[]): string[] {
  const set = new Set<string>(existingDates);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 21; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    set.add(toIsoDateLocal(d));
  }
  return Array.from(set).sort();
}

/** 至少存了 1 个有空时间，才能往下走。发起人和已定局的房间不拦。 */
function needsTimeFirst(room: EventRoomResponse): boolean {
  return !room.me?.hasSubmitted && !room.isHost && room.event.status !== 'finalized';
}

/** 还没存完的忌口盖在服务器数据上，免得定时刷新把刚点的闪没 */
function withDietaryDraft(room: EventRoomResponse, draft: string[] | null): EventRoomResponse {
  if (!draft || !room.me) return room;
  const patch = splitStoredDietary(draft);
  const meId = room.me.id;
  return {
    ...room,
    me: { ...room.me, ...patch },
    participants: room.participants.map((p) => (p.id === meId ? { ...p, ...patch } : p)),
  };
}

export const EventRoomPage: React.FC<EventRoomPageProps> = ({ eventId, onNavigateHome }) => {
  const [room, setRoom] = useState<EventRoomResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<RoomTab>('time');
  const [consensusOpen, setConsensusOpen] = useState(false);
  const [toast, setToast] = useState('');

  // Modals
  const [showJoin, setShowJoin] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [shareCardUrl, setShareCardUrl] = useState('');
  const [shareCardGenerating, setShareCardGenerating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedRawUrl, setCopiedRawUrl] = useState(false);
  const [wheelCategory, setWheelCategory] = useState<OptionCategory | null>(null);
  const [finalizeModalMode, setFinalizeModalMode] = useState<'finalize' | 'poster' | null>(null);
  const [wheelPickedOverride, setWheelPickedOverride] = useState<{
    category: OptionCategory;
    option: RankedOption;
  } | null>(null);

  // Join form & inline rename
  const [joinName, setJoinName] = useState('');
  const [joinPin, setJoinPin] = useState('');
  const [joinNeedsPin, setJoinNeedsPin] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renaming, setRenaming] = useState(false);

  // Host Edit Event Modal
  const [showEditEvent, setShowEditEvent] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editDates, setEditDates] = useState<string[]>([]);
  const [editStartHour, setEditStartHour] = useState(11);
  const [editEndHour, setEditEndHour] = useState(23);
  const [editBlindMode, setEditBlindMode] = useState(true);
  const [editEnableBudget, setEditEnableBudget] = useState(false);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // 刚点的忌口先显示出来，再排队存到服务器
  const dietaryDraftRef = useRef<string[] | null>(null);
  const dietarySavingRef = useRef(false);
  const [dietarySaving, setDietarySaving] = useState(false);

  const shareUrl = `${window.location.origin}/e/${eventId}`;

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2000);
  };

  const loadRoom = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      try {
        const data = await fetchEventRoom(eventId);
        setRoom(withDietaryDraft(data, dietaryDraftRef.current));
        setError('');
        saveRecentRoom({
          id: data.event.id,
          title: data.event.title,
          role: data.isHost ? 'host' : 'guest',
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          removeRecentRoom(eventId);
        }
        setError(err instanceof Error ? err.message : '加载失败');
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [eventId]
  );

  useEffect(() => {
    void loadRoom(true);
  }, [loadRoom]);

  // 走到一半时间没了（比如发起人改了日期）：退回选时间，重新保存后再往下走
  const sentBackToTime = room !== null && needsTimeFirst(room) && STEPS_AFTER_TIME.includes(tab);
  useEffect(() => {
    if (!sentBackToTime) return;
    setTab('time');
    flashToast('先选好有空的时间，再往下走');
  }, [sentBackToTime]);

  // Auto-open Share Invitation Card right after event creation (?share=1), then clean URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('share') === '1') {
      setShowShare(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [eventId]);

  // Poll every 15s AND refresh immediately when user switches back from WeChat
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRoom(false);
      }
    }, 15000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void loadRoom(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [loadRoom]);

  const shareCardSignature = useMemo(() => {
    if (!room) return '';
    return JSON.stringify({
      status: room.event.status,
      title: room.event.title,
      description: room.event.description,
      dates: room.event.dates,
      startHour: room.event.startHour,
      endHour: room.event.endHour,
      blindMode: room.event.blindMode,
      enableBudget: room.event.enableBudget,
      finalized: room.event.finalized,
      foods: room.foodOptions.map((o) => o.title),
      activities: room.activityOptions.map((o) => o.title),
      participants: room.participants.map((p) => ({ name: p.name, travelNote: p.travelNote })),
      dietary: room.dietarySummary,
      shareUrl,
    });
  }, [room, shareUrl]);

  useEffect(() => {
    if (!showShare || !room) return;
    let cancelled = false;
    setShareCardGenerating(true);
    const task =
      room.event.status === 'finalized' && room.event.finalized
        ? generateInvitationPoster({
            eventTitle: room.event.title,
            plan: room.event.finalized,
            participants: room.participants,
            dietarySummary: room.dietarySummary,
            shareUrl,
            isFinalized: true,
            enableBudget: room.event.enableBudget,
          })
        : generateShareInviteCard({
            eventTitle: room.event.title,
            description: room.event.description,
            dates: room.event.dates,
            startHour: room.event.startHour,
            endHour: room.event.endHour,
            foodTitles: room.foodOptions.map((o) => o.title),
            activityTitles: room.activityOptions.map((o) => o.title),
            participants: room.participants,
            blindMode: room.event.blindMode,
            shareUrl,
          });
    task
      .then((url) => {
        if (!cancelled) setShareCardUrl(url);
      })
      .finally(() => {
        if (!cancelled) setShareCardGenerating(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showShare, shareCardSignature]);

  useEffect(() => {
    if (!showJoin && !showShare) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowJoin(false);
        setShowShare(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showJoin, showShare]);

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = joinName.trim();
    if (!clean) {
      setJoinError('请输入你的昵称');
      return;
    }
    if (joinPin.trim() && !/^[A-Za-z0-9]{4}$/.test(joinPin.trim())) {
      setJoinError('口令需为 4 位数字或字母');
      return;
    }
    setJoining(true);
    setJoinError('');
    try {
      await joinEvent(eventId, clean, joinPin.trim() || undefined);
      saveLastNickname(clean);
      try {
        const autoKey = `yueyiju:autoAllAvail:${eventId}`;
        if (localStorage.getItem(autoKey) === '1' && room) {
          const allSlots: string[] = [];
          for (const d of room.event.dates) {
            for (let h = room.event.startHour; h < room.event.endHour; h++) {
              allSlots.push(makeSlotKey(d, h));
            }
          }
          if (allSlots.length > 0) {
            await saveAvailability(eventId, allSlots);
          }
          localStorage.removeItem(autoKey);
        }
      } catch {
        /* non-fatal */
      }
      await loadRoom(false);
      setShowJoin(false);
      setJoinPin('');
      setJoinNeedsPin(false);
      flashToast(`欢迎加入，${clean}`);
    } catch (err) {
      if (err instanceof ApiError && err.requiresPin) {
        setJoinNeedsPin(true);
      }
      setJoinError(err instanceof Error ? err.message : '加入失败');
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4F6F3] flex items-center justify-center p-6">
        <span className="text-sm text-[#5D6E68]">正在打开聚会房间…</span>
      </div>
    );
  }

  if (error || !room) {
    return (
      <div className="min-h-screen bg-[#F4F6F3] flex flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-lg font-bold text-[#182420]">打不开这个聚会局</h1>
        <p className="text-sm text-[#5D6E68]">{error || '链接可能无效或已过期'}</p>
        <button
          type="button"
          onClick={onNavigateHome}
          className="px-5 h-10 rounded-full bg-[#1D3B34] text-white text-sm font-medium cursor-pointer"
        >
          返回新建一局
        </button>
      </div>
    );
  }

  const bestRange = room.bestTimeRanges[0];
  const topFood = room.foodOptions[0];
  const topActivity = room.activityOptions[0];
  const isFinalized = room.event.status === 'finalized';

  const hasTime = Boolean(room.me?.hasSubmitted);
  const stepsLocked = needsTimeFirst(room);
  const activeTab: RoomTab = stepsLocked && STEPS_AFTER_TIME.includes(tab) ? 'time' : tab;

  const goTo = (next: RoomTab) => {
    setTab(next);
    window.scrollTo({ top: 0 });
  };
  const askForTime = () => {
    goTo('time');
    flashToast(room.me ? '先选好有空的时间，再往下走' : '先填昵称、选好时间，再往下走');
  };
  const openTab = (next: RoomTab) => {
    if (stepsLocked && STEPS_AFTER_TIME.includes(next)) askForTime();
    else setTab(next);
  };

  const tabs: { id: RoomTab; label: string }[] = [
    { id: 'time', label: '选时间' },
    { id: 'food', label: `吃什么${room.foodOptions.length > 0 ? ` ${room.foodOptions.length}` : ''}` },
    {
      id: 'activity',
      label: `玩什么${room.activityOptions.length > 0 ? ` ${room.activityOptions.length}` : ''}`,
    },
    { id: 'dietary', label: '忌口' },
    { id: 'results', label: '结果' },
    { id: 'profile', label: `备注${room.comments.length > 0 ? ` ${room.comments.length}` : ''}` },
    { id: 'bill', label: `账单${room.expenses.length > 0 ? ` ${room.expenses.length}` : ''}` },
  ];

  const openEditEventModal = () => {
    setEditTitle(room.event.title);
    setEditDescription(room.event.description);
    setEditDates([...room.event.dates]);
    setEditStartHour(room.event.startHour);
    setEditEndHour(room.event.endHour);
    setEditBlindMode(room.event.blindMode);
    setEditEnableBudget(room.event.enableBudget);
    setEditError('');
    setShowEditEvent(true);
  };

  // Optimistic voting supporting 2 super + 2 veto per category
  const handleVote = async (optionId: string, voteType: VoteType) => {
    const allOpts = [...room.foodOptions, ...room.activityOptions];
    const target = allOpts.find((o) => o.id === optionId);
    if (!target) return;
    if (!hasTime) return askForTime();

    const MAX_SPECIAL = 2;
    const categoryList = target.category === 'food' ? room.foodOptions : room.activityOptions;
    const otherSameSpecial =
      (voteType === 'super' || voteType === 'veto') && target.myVote !== voteType
        ? categoryList.filter((o) => o.myVote === voteType && o.id !== optionId)
        : [];
    const willReplace = otherSameSpecial.length >= MAX_SPECIAL ? otherSameSpecial[0] : undefined;

    // Optimistically update myVote immediately
    setRoom((prev) => {
      if (!prev) return prev;
      const key = target.category === 'food' ? 'foodOptions' : 'activityOptions';
      const nextList = prev[key].map((opt) => {
        if (opt.id === optionId) {
          const toggledOff = opt.myVote === voteType;
          return { ...opt, myVote: toggledOff ? null : voteType };
        }
        if (willReplace && opt.id === willReplace.id) {
          return { ...opt, myVote: null };
        }
        return opt;
      });
      return { ...prev, [key]: nextList };
    });

    try {
      await castVote(eventId, optionId, voteType);
      if (willReplace) {
        flashToast(
          voteType === 'super'
            ? `超爱已满 2 个，已将最早的移至「${target.title}」`
            : `排雷已满 2 个，已将最早的移至「${target.title}」`
        );
      }
      await loadRoom(false);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : '投票失败');
      await loadRoom(false);
    }
  };

  const handleBulkLike = async (
    category: OptionCategory,
    enable: boolean,
    doneMsg = enable ? '已全选点赞' : '已取消全部点赞'
  ) => {
    if (!hasTime) return askForTime();
    setRoom((prev) => {
      if (!prev) return prev;
      const key = category === 'food' ? 'foodOptions' : 'activityOptions';
      const nextList = prev[key].map((opt) => {
        if (enable) {
          return opt.myVote === null ? { ...opt, myVote: 'like' as const } : opt;
        }
        return opt.myVote === 'like' ? { ...opt, myVote: null } : opt;
      });
      return { ...prev, [key]: nextList };
    });
    try {
      await bulkLikeCategory(eventId, category, enable);
      flashToast(doneMsg);
      await loadRoom(false);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : '操作失败');
      await loadRoom(false);
    }
  };

  // 「都可以」：全部点赞，马上去下一步；已经选过的就直接走
  const handleVoteStepDone = (
    category: OptionCategory,
    choice: 'anyOk' | 'picked',
    next: RoomTab
  ) => {
    if (!hasTime) return askForTime();
    goTo(next);
    const hasOptions =
      (category === 'food' ? room.foodOptions : room.activityOptions).length > 0;
    if (choice === 'anyOk' && hasOptions) void handleBulkLike(category, true, '记下了：都可以');
  };

  // 点一下忌口就存；连着点时只管存最后的样子
  const handleDietaryChange = async (next: string[]) => {
    dietaryDraftRef.current = next;
    setRoom((prev) => (prev ? withDietaryDraft(prev, next) : prev));
    if (dietarySavingRef.current) return;
    dietarySavingRef.current = true;
    setDietarySaving(true);
    try {
      let sent: string[] | null = null;
      while (dietaryDraftRef.current !== null && dietaryDraftRef.current !== sent) {
        sent = dietaryDraftRef.current;
        await updateProfile(eventId, { dietary: sent });
      }
    } catch (err) {
      flashToast(err instanceof Error ? `忌口没存上：${err.message}` : '忌口没存上，请再点一次');
    } finally {
      dietaryDraftRef.current = null;
      dietarySavingRef.current = false;
      setDietarySaving(false);
    }
    await loadRoom(false);
  };

  const handlePickWheelAsFinal = (opt: RankedOption) => {
    if (wheelCategory) {
      setWheelPickedOverride({ category: wheelCategory, option: opt });
    }
    setWheelCategory(null);
    setFinalizeModalMode('finalize');
    flashToast(`已将「${opt.title}」填入定局表单`);
  };

  const dotTotal = Math.min(5, Math.max(room.totalParticipants, 1));
  const dotFilled = Math.min(dotTotal, room.submittedCount);

  return (
    <div className="min-h-screen bg-[#F4F6F3] text-[#182420] pb-12">
      <div className="max-w-[480px] mx-auto">
        {/* Layer 1: Ultra-clean single-row header */}
        <header className="sticky top-0 z-30 bg-[#F4F6F3]/90 backdrop-blur-md px-4 pt-3.5 pb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onNavigateHome}
              title="返回首页"
              aria-label="返回首页"
              className="w-8 h-8 rounded-full bg-white border border-[#E3E8E1] shadow-2xs inline-flex items-center justify-center shrink-0 cursor-pointer hover:bg-[#F8FAF7]"
            >
              <AppIcon name="back" size={15} color="#1D3B34" />
            </button>
            <h1 className="text-[15px] font-bold text-[#182420] truncate">{room.event.title}</h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setJoinName(room.me?.name ?? '');
                setJoinPin('');
                setJoinNeedsPin(false);
                setJoinError('');
                setShowJoin(true);
              }}
              title={room.me ? `当前身份：${room.me.name}` : '填写昵称加入'}
              className="cursor-pointer inline-flex items-center"
            >
              {room.participants.length > 0 ? (
                <AvatarStack
                  names={room.participants.map((p) => p.name)}
                  maxShow={3}
                  size={24}
                  ringColor="#F4F6F3"
                />
              ) : (
                <span className="h-8 px-2.5 rounded-full bg-white border border-[#E3E8E1] text-xs font-medium text-[#182420] inline-flex items-center">
                  入局
                </span>
              )}
            </button>

            <button
              type="button"
              aria-label={isFinalized ? '分享邀请卡' : '打开邀请卡'}
              onClick={() => setShowShare(true)}
              className="h-8 px-2.5 rounded-full bg-white border border-[#E3E8E1] shadow-2xs text-xs font-medium text-[#182420] inline-flex items-center gap-1 cursor-pointer hover:bg-[#F8FAF7]"
            >
              <AppIcon name="share" size={13} color="#1D3B34" />
              <span>{isFinalized ? '分享' : '邀请卡'}</span>
            </button>

            <button
              type="button"
              onClick={() => setFinalizeModalMode(isFinalized ? 'poster' : 'finalize')}
              className="h-8 px-3 rounded-full bg-[#1D3B34] text-white text-xs font-medium inline-flex items-center gap-1 hover:bg-[#162E28] cursor-pointer"
            >
              <AppIcon name={isFinalized ? 'poster' : 'crown'} active size={13} color="#FFFFFF" />
              <span>{isFinalized ? '邀请函' : '定局'}</span>
            </button>
          </div>
        </header>

        {/* Layer 2: Finalized Summary Card OR Dynamic Consensus Pill */}
        <div className="px-4 pt-1">
          {isFinalized && room.event.finalized ? (
            <div className="surface-card p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D3B34]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1D3B34]" />
                    已定局
                  </div>
                  <div className="text-sm font-bold text-[#182420] tabular-nums">
                    {room.event.finalized.dateLabel} {room.event.finalized.timeRange}
                  </div>
                  <div className="text-xs text-[#5D6E68] truncate">
                    {[
                      room.event.finalized.foodTitle,
                      room.event.finalized.activityTitle,
                      room.event.finalized.location,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '点击右侧查看完整邀请卡'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setFinalizeModalMode('poster')}
                  className="flex-1 h-9 rounded-full bg-[#1D3B34] text-white text-xs font-medium cursor-pointer"
                >
                  查看邀请函长图
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadEventIcs({
                      eventId: room.event.id,
                      eventTitle: room.event.title,
                      plan: room.event.finalized!,
                      fallbackDates: room.event.dates,
                      shareUrl,
                    })
                  }
                  className="h-9 px-3.5 rounded-full bg-[#E9EEE8] text-[#182420] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <AppIcon name="calendar" size={13} color="#1D3B34" />
                  日历
                </button>
              </div>
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={() => setConsensusOpen((v) => !v)}
                className="surface-card w-full px-3.5 py-2.5 rounded-full! flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-[#F8FAF7] transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {Array.from({ length: dotTotal }).map((_, i) => (
                      <span
                        key={i}
                        className="w-1.5 h-1.5 rounded-full"
                        style={{
                          backgroundColor: i < dotFilled ? '#1D3B34' : 'rgba(29,59,52,0.16)',
                        }}
                      />
                    ))}
                  </span>
                  <span className="text-xs font-medium text-[#182420] truncate tabular-nums">
                    {room.blindLocked
                      ? `盲投中 · 已有 ${room.submittedCount}/${room.totalParticipants} 人提交`
                      : bestRange
                        ? `${formatDateShort(bestRange.date)} ${String(bestRange.startHour).padStart(
                            2,
                            '0'
                          )}–${String(bestRange.endHour).padStart(2, '0')}点 (${bestRange.count}/${
                            bestRange.totalParticipants
                          })${topFood && topFood.score > 0 ? ` · ${topFood.title}` : ''}`
                        : `已加入 ${room.totalParticipants} 人 · 等你来定时间`}
                  </span>
                </div>
                <AppIcon
                  name="chevronDown"
                  size={14}
                  color="#5D6E68"
                  className={`shrink-0 transition-transform ${consensusOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {consensusOpen && (
                <div className="surface-card mt-2 p-4 space-y-2.5 text-xs text-[#182420]">
                  {room.event.description && (
                    <p className="text-[#5D6E68] leading-relaxed">{room.event.description}</p>
                  )}

                  {!room.blindLocked ? (
                    <div className="space-y-1">
                      <div>
                        <span className="text-[#5D6E68]">最佳饭点：</span>
                        <span className="font-medium tabular-nums">
                          {bestRange
                            ? `${formatDateShort(bestRange.date)} ${String(
                                bestRange.startHour
                              ).padStart(2, '0')}:00–${String(bestRange.endHour).padStart(
                                2,
                                '0'
                              )}:00（${bestRange.count}/${bestRange.totalParticipants}人）`
                            : '暂未选出'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#5D6E68]">领跑餐厅：</span>
                        <span className="font-medium">
                          {topFood && topFood.score > 0 ? `${topFood.title}（${topFood.score}分）` : '暂无'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#5D6E68]">领跑玩法：</span>
                        <span className="font-medium">
                          {topActivity && topActivity.score > 0
                            ? `${topActivity.title}（${topActivity.score}分）`
                            : '暂无'}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[#5D6E68]">
                      选好你有空的时间后，就能看目前最多人选的方案和海报预览。
                    </p>
                  )}

                  <div className="pt-2 border-t border-[#E3E8E1] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setJoinName(room.me?.name ?? '');
                        setJoinPin('');
                        setJoinNeedsPin(false);
                        setJoinError('');
                        setShowJoin(true);
                      }}
                      className="text-[#5D6E68] hover:text-[#182420] cursor-pointer"
                    >
                      {room.me ? `我是：${room.me.name}（切换）` : '填写昵称加入'}
                    </button>
                    {!room.blindLocked && (
                      <button
                        type="button"
                        onClick={() => {
                          setConsensusOpen(false);
                          setFinalizeModalMode('poster');
                        }}
                        className="font-semibold text-[#1D3B34] cursor-pointer"
                      >
                        预览热门海报 →
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Minimal Underline Navigation (no heavy nested boxes!) */}
        <nav className="px-4 pt-3.5 flex items-center gap-4 border-b border-[#E3E8E1] overflow-x-auto no-scrollbar">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            const locked = stepsLocked && STEPS_AFTER_TIME.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                aria-disabled={locked}
                onClick={() => openTab(t.id)}
                className={`pb-2.5 text-[13px] whitespace-nowrap tabular-nums relative transition-colors cursor-pointer ${
                  active
                    ? 'text-[#182420] font-semibold'
                    : locked
                      ? 'text-[#96A59F] font-medium'
                      : 'text-[#5D6E68] font-medium'
                }`}
              >
                {t.label}
                {active && (
                  <span className="absolute left-0 right-0 bottom-[-1px] h-[2px] rounded-full bg-[#1D3B34]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Active Panel */}
        <main className="px-4 pt-4">
          {activeTab === 'time' && (
            <TimeGrid
              dates={room.event.dates}
              startHour={room.event.startHour}
              endHour={room.event.endHour}
              participants={room.participants}
              me={room.me}
              myAvailability={room.myAvailability}
              availabilityBySlot={room.availabilityBySlot}
              bestTimeRanges={room.bestTimeRanges}
              blindLocked={room.blindLocked}
              submittedCount={room.submittedCount}
              onSave={async (slots) => {
                await saveAvailability(eventId, slots);
                await loadRoom(false);
              }}
              onRequireJoin={() => setShowJoin(true)}
              onNext={isFinalized ? undefined : () => goTo('food')}
            />
          )}

          {activeTab === 'food' && (
            <OptionVotingPanel
              category="food"
              options={room.foodOptions}
              dietarySummary={room.dietarySummary}
              enableBudget={room.event.enableBudget}
              blindLocked={room.blindLocked}
              submittedCount={room.submittedCount}
              meId={room.me?.id ?? null}
              isHost={room.isHost}
              onVote={handleVote}
              onBulkLike={(enable) => handleBulkLike('food', enable)}
              onAdd={async (payload) => {
                await addOption(eventId, payload);
                await loadRoom(false);
                flashToast('提名成功并已为你点赞');
              }}
              onDelete={async (optId) => {
                await deleteOption(eventId, optId);
                await loadRoom(false);
                flashToast('已删除选项');
              }}
              onOpenWheel={() => setWheelCategory('food')}
              onOpenDietary={() => openTab('dietary')}
              onRequireJoin={() => setShowJoin(true)}
              onNext={
                isFinalized ? undefined : (choice) => handleVoteStepDone('food', choice, 'activity')
              }
            />
          )}

          {activeTab === 'activity' && (
            <OptionVotingPanel
              category="activity"
              options={room.activityOptions}
              dietarySummary={room.dietarySummary}
              enableBudget={room.event.enableBudget}
              blindLocked={room.blindLocked}
              submittedCount={room.submittedCount}
              meId={room.me?.id ?? null}
              isHost={room.isHost}
              onVote={handleVote}
              onBulkLike={(enable) => handleBulkLike('activity', enable)}
              onAdd={async (payload) => {
                await addOption(eventId, payload);
                await loadRoom(false);
                flashToast('提名成功并已为你点赞');
              }}
              onDelete={async (optId) => {
                await deleteOption(eventId, optId);
                await loadRoom(false);
                flashToast('已删除选项');
              }}
              onOpenWheel={() => setWheelCategory('activity')}
              onOpenDietary={() => openTab('dietary')}
              onRequireJoin={() => setShowJoin(true)}
              onNext={
                isFinalized
                  ? undefined
                  : (choice) => handleVoteStepDone('activity', choice, 'dietary')
              }
            />
          )}

          {activeTab === 'dietary' && (
            <DietaryStepPanel
              key={room.me?.id ?? 'guest'}
              me={room.me}
              enableBudget={room.event.enableBudget}
              saving={dietarySaving}
              onChange={(next) => void handleDietaryChange(next)}
              onNext={isFinalized ? undefined : () => goTo('results')}
              onOpenProfile={() => setTab('profile')}
              onRequireJoin={() => setShowJoin(true)}
            />
          )}

          {activeTab === 'results' && (
            <ResultsPanel
              room={room}
              shareUrl={shareUrl}
              onOpenFinalize={() => setFinalizeModalMode('finalize')}
              onOpenEditEvent={openEditEventModal}
              onDeleteParticipant={async (pid) => {
                await deleteParticipant(eventId, pid);
                await loadRoom(false);
                flashToast('已移除成员');
              }}
              onUnlockHostWithPin={async (pin) => {
                await verifyHostPin(eventId, pin);
                await loadRoom(false);
                flashToast('已解锁发起人完整视图');
              }}
              onFlashToast={flashToast}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileCommentsPanel
              me={room.me}
              participants={room.participants}
              comments={room.comments}
              isHost={room.isHost}
              enableBudget={room.event.enableBudget}
              onSaveProfile={async (payload) => {
                await updateProfile(eventId, payload);
                await loadRoom(false);
              }}
              onAddComment={async (content) => {
                await addComment(eventId, content);
                await loadRoom(false);
              }}
              onDeleteComment={async (commentId) => {
                await deleteComment(eventId, commentId);
                await loadRoom(false);
              }}
              onRequireJoin={() => setShowJoin(true)}
            />
          )}

          {activeTab === 'bill' && (
            <BillSplitPanel
              room={room}
              onAddExpense={async (payload) => {
                await addExpense(eventId, payload);
                await loadRoom(false);
              }}
              onDeleteExpense={async (expId) => {
                await deleteExpense(eventId, expId);
                await loadRoom(false);
              }}
              onToggleSettlement={async (transferKey, settled) => {
                await toggleExpenseSettlement(eventId, transferKey, settled);
                await loadRoom(false);
              }}
              onRequireJoin={() => setShowJoin(true)}
              onFlashToast={flashToast}
            />
          )}
        </main>
      </div>

      {/* Join / Reclaim Identity Modal */}
      {showJoin && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowJoin(false)}
        >
          <form
            onSubmit={handleJoinSubmit}
            onClick={(e) => e.stopPropagation()}
            className="modal-panel w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#182420]">输入昵称加入</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setShowJoin(false)}
                className="w-8 h-8 rounded-full bg-[#F1F4F0] flex items-center justify-center text-[#5D6E68] cursor-pointer"
              >
                <AppIcon name="close" size={16} />
              </button>
            </div>

            {room.participants.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs text-[#5D6E68]">或认领已有昵称：</div>
                <div className="flex flex-wrap gap-1.5">
                  {room.participants.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setJoinName(p.name);
                        setJoinNeedsPin(p.hasPin);
                        setJoinError('');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#E9EEE8] text-xs font-medium text-[#182420] cursor-pointer"
                    >
                      {p.name}
                      {p.hasPin && <AppIcon name="lock" size={11} color="#5D6E68" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">
                  你的昵称 <span className="text-[#9A3412]">*</span>
                </label>
                <input
                  value={joinName}
                  onChange={(e) => {
                    setJoinName(e.target.value);
                    setJoinError('');
                  }}
                  maxLength={20}
                  placeholder="比如：小林 / 阿杰"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">
                  4 位防误改小口令{joinNeedsPin ? '（此昵称已设口令，必填）' : '（可选）'}
                </label>
                <input
                  value={joinPin}
                  onChange={(e) => setJoinPin(e.target.value)}
                  maxLength={4}
                  placeholder="可留空，或设 4 位防止误改"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                />
              </div>

              {joinError && <p className="text-xs text-[#9A3412]">{joinError}</p>}
            </div>

            {room.me && (
              <div className="p-3 rounded-[14px] bg-[#F4F6F3] space-y-2">
                <div className="text-xs font-medium text-[#182420]">
                  当前身份：{room.me.name}（原地改名不丢记录）
                </div>
                <div className="flex gap-2">
                  <input
                    value={renameInput}
                    onChange={(e) => {
                      setRenameInput(e.target.value);
                      setRenameError('');
                    }}
                    maxLength={20}
                    placeholder="输入新昵称"
                    className="flex-1 h-9 px-3 rounded-[10px] bg-white border border-[#E3E8E1] text-sm text-[#182420] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={renaming || !renameInput.trim()}
                    onClick={async () => {
                      setRenaming(true);
                      setRenameError('');
                      try {
                        const res = await renameMe(eventId, renameInput.trim());
                        saveLastNickname(res.name);
                        setRenameInput('');
                        await loadRoom(false);
                        flashToast(`已改名为「${res.name}」`);
                      } catch (err) {
                        setRenameError(err instanceof Error ? err.message : '改名失败');
                      } finally {
                        setRenaming(false);
                      }
                    }}
                    className="px-3.5 h-9 rounded-full bg-[#1D3B34] text-white text-xs font-medium disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {renaming ? '修改中…' : '改名'}
                  </button>
                </div>
                {renameError && <p className="text-xs text-[#9A3412]">{renameError}</p>}
              </div>
            )}

            <div className="flex gap-2">
              {room.me && (
                <button
                  type="button"
                  onClick={() => {
                    clearStoredSessionToken(eventId);
                    setShowJoin(false);
                    void loadRoom(false);
                  }}
                  className="px-4 h-11 rounded-full bg-[#E9EEE8] text-xs font-medium text-[#5D6E68] cursor-pointer"
                >
                  退出当前
                </button>
              )}
              <button
                type="submit"
                disabled={joining}
                className="flex-1 h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 cursor-pointer"
              >
                {joining ? '进入中…' : '确认进入'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Host Edit Event Modal */}
      {showEditEvent && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowEditEvent(false)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editTitle.trim()) {
                setEditError('请填写聚会标题');
                return;
              }
              if (editDates.length === 0) {
                setEditError('请至少保留 1 个候选日期');
                return;
              }
              if (editEndHour <= editStartHour) {
                setEditError('结束时间需要晚于开始时间');
                return;
              }
              setSavingEdit(true);
              setEditError('');
              try {
                await updateEvent(eventId, {
                  title: editTitle.trim(),
                  description: editDescription.trim(),
                  dates: editDates,
                  startHour: editStartHour,
                  endHour: editEndHour,
                  blindMode: editBlindMode,
                  enableBudget: editEnableBudget,
                });
                await loadRoom(false);
                setShowEditEvent(false);
                flashToast('已保存房间修改');
              } catch (err) {
                setEditError(err instanceof Error ? err.message : '保存失败');
              } finally {
                setSavingEdit(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="modal-panel w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#182420]">编辑房间</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setShowEditEvent(false)}
                className="w-8 h-8 rounded-full bg-[#F1F4F0] flex items-center justify-center text-[#5D6E68] cursor-pointer"
              >
                <AppIcon name="close" size={16} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">聚会标题</label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  maxLength={60}
                  className="w-full h-10 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">补充说明</label>
                <input
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  maxLength={240}
                  className="w-full h-10 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#5D6E68]">候选日期（至少 1 天）</span>
                  <span className="text-[#96A59F] tabular-nums">已选 {editDates.length} 天</span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-1">
                  {buildEditDateChoices(room.event.dates).map((iso) => {
                    const active = editDates.includes(iso);
                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => {
                          setEditDates((prev) => {
                            if (prev.includes(iso)) {
                              if (prev.length <= 1) {
                                setEditError('至少保留 1 个候选日期');
                                return prev;
                              }
                              setEditError('');
                              return prev.filter((d) => d !== iso);
                            }
                            setEditError('');
                            return [...prev, iso].sort();
                          });
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs tabular-nums cursor-pointer ${
                          active
                            ? 'bg-[#1D3B34] text-white font-medium'
                            : 'bg-[#E9EEE8] text-[#5D6E68]'
                        }`}
                      >
                        {formatDateShort(iso)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#5D6E68] mb-1">开始时间</label>
                  <select
                    value={editStartHour}
                    onChange={(e) => setEditStartHour(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-[10px] bg-[#F1F4F0] text-sm tabular-nums text-[#182420] focus:outline-none"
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
                    value={editEndHour}
                    onChange={(e) => setEditEndHour(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-[10px] bg-[#F1F4F0] text-sm tabular-nums text-[#182420] focus:outline-none"
                  >
                    {Array.from({ length: 17 }, (_, i) => i + 8).map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-[#182420]">盲投模式</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={editBlindMode}
                  onClick={() => setEditBlindMode((v) => !v)}
                  className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                    editBlindMode ? 'bg-[#1D3B34]' : 'bg-[#D4D4D8]'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      editBlindMode ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-[#182420]">收集人均预算</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={editEnableBudget}
                  onClick={() => setEditEnableBudget((v) => !v)}
                  className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                    editEnableBudget ? 'bg-[#1D3B34]' : 'bg-[#D4D4D8]'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      editEnableBudget ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {editError && <p className="text-xs text-[#9A3412]">{editError}</p>}
            </div>

            <button
              type="submit"
              disabled={savingEdit}
              className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 cursor-pointer"
            >
              {savingEdit ? '保存中…' : '保存修改'}
            </button>
          </form>
        </div>
      )}

      {/* Share Modal */}
      {showShare && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowShare(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel w-full sm:max-w-md max-h-[92vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AppIcon name="poster" active size={17} color="#1D3B34" />
                <h3 className="text-base font-bold text-[#182420]">
                  邀请卡
                </h3>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setShowShare(false)}
                className="w-8 h-8 rounded-full bg-[#F1F4F0] flex items-center justify-center text-[#5D6E68] cursor-pointer"
              >
                <AppIcon name="close" size={16} />
              </button>
            </div>

            <div className="rounded-2xl overflow-hidden bg-[#F1F4F0] min-h-[260px] flex items-center justify-center relative">
              {shareCardUrl ? (
                <img
                  src={shareCardUrl}
                  alt="聚会邀请卡"
                  className={`w-full h-auto block transition-opacity ${
                    shareCardGenerating ? 'opacity-75' : 'opacity-100'
                  }`}
                />
              ) : (
                <span className="text-xs text-[#5D6E68]">正在生成高清邀请卡…</span>
              )}
            </div>

            <p className="text-xs text-center text-[#5D6E68] leading-relaxed">
              长按图片可保存或转发到微信群，或直接复制下方链接
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  const text =
                    isFinalized && room.event.finalized
                      ? buildWeChatAnnouncementText({
                          eventTitle: room.event.title,
                          plan: room.event.finalized,
                          participants: room.participants,
                          dietarySummary: room.dietarySummary,
                          shareUrl,
                        })
                      : buildWeChatInviteText({
                          eventTitle: room.event.title,
                          totalParticipants: room.totalParticipants,
                          blindMode: room.event.blindMode,
                          shareUrl,
                        });
                  const ok = await copyToClipboard(text);
                  if (ok) {
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }
                }}
                className="h-11 rounded-full bg-[#1D3B34] text-white text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[#162E28] cursor-pointer"
              >
                <AppIcon name={copiedLink ? 'check' : 'copy'} size={14} color="#FFFFFF" />
                {copiedLink ? '已复制文案' : '复制分享文案'}
              </button>

              <a
                href={shareCardUrl || '#'}
                download={`${room.event.title}-邀请卡.png`}
                className={`h-11 rounded-full bg-[#E9EEE8] text-[#182420] text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[#DCE4DB] ${
                  shareCardUrl ? '' : 'pointer-events-none opacity-50'
                }`}
              >
                <AppIcon name="poster" size={14} color="#1D3B34" />
                下载邀请卡 PNG
              </a>
            </div>

            <div className="px-3 py-2 rounded-[12px] bg-[#F1F4F0] flex items-center justify-between gap-2">
              <span className="text-xs text-[#5D6E68] truncate tabular-nums">{shareUrl}</span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(shareUrl);
                  if (ok) {
                    setCopiedRawUrl(true);
                    setTimeout(() => setCopiedRawUrl(false), 2000);
                  }
                }}
                className="px-2.5 py-1 rounded-full bg-white border border-[#E3E8E1] text-[11px] font-medium text-[#1D3B34] shrink-0 cursor-pointer hover:bg-[#F8FAF7]"
              >
                {copiedRawUrl ? '已复制' : '仅复制链接'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Decision Wheel Modal */}
      {wheelCategory && (
        <DecisionWheelModal
          title={wheelCategory === 'food' ? '吃什么 · 随机转盘' : '玩什么 · 随机转盘'}
          options={wheelCategory === 'food' ? room.foodOptions : room.activityOptions}
          isHost={room.isHost}
          onClose={() => setWheelCategory(null)}
          onPickAsFinal={handlePickWheelAsFinal}
        />
      )}

      {/* Finalize & Poster Modal */}
      {finalizeModalMode && (
        <FinalizeAndPosterModal
          room={room}
          initialMode={finalizeModalMode}
          pickedOverride={wheelPickedOverride}
          onClose={() => {
            setFinalizeModalMode(null);
            setWheelPickedOverride(null);
          }}
          onFinalize={async (plan) => {
            await finalizeEvent(eventId, plan);
            setWheelPickedOverride(null);
            await loadRoom(false);
          }}
          onReopen={async () => {
            await reopenEvent(eventId);
            await loadRoom(false);
            flashToast('已重新开放投票');
          }}
          onUnlockHostWithPin={async (pin) => {
            await verifyHostPin(eventId, pin);
            await loadRoom(false);
            flashToast('已解锁发起人管理权限');
          }}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#1D3B34] text-white text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
};
