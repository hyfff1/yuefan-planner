import React, { useEffect, useMemo, useState } from 'react';
import {
  formatDateMonthDay,
  type EventRoomResponse,
  type FinalizedPlan,
  type OptionCategory,
  type RankedOption,
} from '../../shared/types.ts';
import { copyToClipboard } from '../api.ts';
import { downloadEventIcs } from '../utils/icsExport.ts';
import { buildWeChatAnnouncementText, generateInvitationPoster } from '../utils/posterCanvas.ts';
import { AppIcon } from './Icons.tsx';

interface FinalizeAndPosterModalProps {
  room: EventRoomResponse;
  initialMode: 'finalize' | 'poster';
  pickedOverride?: { category: OptionCategory; option: RankedOption } | null;
  onClose: () => void;
  onFinalize: (plan: Omit<FinalizedPlan, 'finalizedAt'>) => Promise<void>;
  onReopen: () => Promise<void>;
  onUnlockHostWithPin: (pin: string) => Promise<void>;
}

export const FinalizeAndPosterModal: React.FC<FinalizeAndPosterModalProps> = ({
  room,
  initialMode,
  pickedOverride,
  onClose,
  onFinalize,
  onReopen,
  onUnlockHostWithPin,
}) => {
  const bestRange = room.bestTimeRanges[0];
  const topFood = room.foodOptions[0];
  const topActivity = room.activityOptions[0];

  const overrideFood = pickedOverride?.category === 'food' ? pickedOverride.option : null;
  const overrideActivity = pickedOverride?.category === 'activity' ? pickedOverride.option : null;

  const [mode, setMode] = useState<'finalize' | 'poster'>(
    room.event.status === 'finalized' && initialMode === 'poster' ? 'poster' : initialMode
  );
  const [dateLabel, setDateLabel] = useState(
    room.event.finalized?.dateLabel ??
      (bestRange ? formatDateMonthDay(bestRange.date) : formatDateMonthDay(room.event.dates[0] ?? ''))
  );
  const [timeRange, setTimeRange] = useState(
    room.event.finalized?.timeRange ??
      (bestRange
        ? `${String(bestRange.startHour).padStart(2, '0')}:00–${String(bestRange.endHour).padStart(2, '0')}:00`
        : '19:00–21:00')
  );
  const [foodTitle, setFoodTitle] = useState(
    overrideFood?.title ?? room.event.finalized?.foodTitle ?? (topFood?.title ?? '')
  );
  const [foodPrice, setFoodPrice] = useState(
    overrideFood
      ? overrideFood.pricePerPerson !== null
        ? String(overrideFood.pricePerPerson)
        : ''
      : room.event.finalized?.foodPrice !== undefined && room.event.finalized?.foodPrice !== null
        ? String(room.event.finalized.foodPrice)
        : topFood?.pricePerPerson !== null && topFood?.pricePerPerson !== undefined
          ? String(topFood.pricePerPerson)
          : ''
  );
  const [activityTitle, setActivityTitle] = useState(
    overrideActivity?.title ?? room.event.finalized?.activityTitle ?? (topActivity?.title ?? '')
  );
  const [location, setLocation] = useState(room.event.finalized?.location ?? '');
  const [notes, setNotes] = useState(room.event.finalized?.notes ?? '');

  const [hostPinInput, setHostPinInput] = useState('');
  const [hostPinError, setHostPinError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmReopen, setConfirmReopen] = useState(false);

  const [posterUrl, setPosterUrl] = useState<string>('');
  const [posterGenerating, setPosterGenerating] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  const shareUrl = `${window.location.origin}/e/${room.event.id}`;
  const isFinalized = room.event.status === 'finalized';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const activePlan: FinalizedPlan = useMemo(
    () =>
      room.event.finalized ?? {
        dateLabel,
        timeRange,
        foodTitle,
        foodPrice: foodPrice.trim() ? Number(foodPrice) : null,
        activityTitle,
        location,
        notes,
        finalizedAt: '',
      },
    [room.event.finalized, dateLabel, timeRange, foodTitle, foodPrice, activityTitle, location, notes]
  );

  // Content signature prevents 15s polling from flickering/unmounting the poster image
  const posterSignature = useMemo(
    () =>
      JSON.stringify({
        isFinalized,
        enableBudget: room.event.enableBudget,
        title: room.event.title,
        plan: {
          dateLabel: activePlan.dateLabel,
          timeRange: activePlan.timeRange,
          foodTitle: activePlan.foodTitle,
          foodPrice: activePlan.foodPrice,
          activityTitle: activePlan.activityTitle,
          location: activePlan.location,
          notes: activePlan.notes,
        },
        participants: room.participants.map((p) => ({ name: p.name, travelNote: p.travelNote })),
        dietary: room.dietarySummary,
        shareUrl,
      }),
    [isFinalized, room.event.title, activePlan, room.participants, room.dietarySummary, shareUrl]
  );

  useEffect(() => {
    if (mode !== 'poster') return;
    let cancelled = false;
    setPosterGenerating(true);
    generateInvitationPoster({
      eventTitle: room.event.title,
      plan: activePlan,
      participants: room.participants,
      dietarySummary: room.dietarySummary,
      shareUrl,
      isFinalized,
      enableBudget: room.event.enableBudget,
    })
      .then((url) => {
        if (!cancelled) setPosterUrl(url);
      })
      .finally(() => {
        if (!cancelled) setPosterGenerating(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, posterSignature]);

  const handleFinalizeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dateLabel.trim() || !timeRange.trim()) {
      setError('请填写最终日期与时间段');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onFinalize({
        dateLabel: dateLabel.trim(),
        timeRange: timeRange.trim(),
        foodTitle: foodTitle.trim(),
        foodPrice: foodPrice.trim() === '' ? null : Number(foodPrice),
        activityTitle: activityTitle.trim(),
        location: location.trim(),
        notes: notes.trim(),
      });
      setMode('poster');
    } catch (err) {
      setError(err instanceof Error ? err.message : '定局失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockHost = async (e: React.FormEvent) => {
    e.preventDefault();
    setHostPinError('');
    try {
      await onUnlockHostWithPin(hostPinInput.trim());
      setHostPinInput('');
    } catch (err) {
      setHostPinError(err instanceof Error ? err.message : '密码不正确');
    }
  };

  const handleCopyAnnouncement = async () => {
    const text = buildWeChatAnnouncementText({
      eventTitle: room.event.title,
      plan: activePlan,
      participants: room.participants,
      dietarySummary: room.dietarySummary,
      shareUrl,
    });
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    }
  };

  return (
    <div
      className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-panel w-full sm:max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AppIcon name={mode === 'poster' ? 'poster' : 'crown'} active size={18} color="#1D3B34" />
            <h3 className="text-base font-bold text-[#182420]">
              {mode === 'poster' ? (isFinalized ? '邀请函长图' : '热门方案预览卡') : '拍板定局'}
            </h3>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F1F4F0] flex items-center justify-center text-[#5D6E68] cursor-pointer"
          >
            <AppIcon name="close" size={16} />
          </button>
        </div>

        {/* Non-host lock notice */}
        {mode === 'finalize' && !room.isHost && (
          <div className="space-y-3 py-2">
            <p className="text-xs text-[#5D6E68] leading-relaxed">
              发起人管理权限默认保存在建局时的那台浏览器中。
              {room.event.hasHostPin
                ? '你设置了 4 位换设备管理密码，输入即可在此设备解锁定局权限：'
                : '该局未设置换设备管理密码，请回到发起建局时的浏览器操作。'}
            </p>
            {room.event.hasHostPin && (
              <form onSubmit={handleUnlockHost} className="space-y-2.5">
                <input
                  value={hostPinInput}
                  onChange={(e) => setHostPinInput(e.target.value)}
                  maxLength={4}
                  placeholder="输入 4 位换设备管理密码"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tracking-widest text-center tabular-nums focus:outline-none"
                />
                {hostPinError && <p className="text-xs text-[#9A3412]">{hostPinError}</p>}
                <button
                  type="submit"
                  className="w-full h-10 rounded-full bg-[#1D3B34] text-white text-sm font-medium cursor-pointer"
                >
                  验证并解锁
                </button>
              </form>
            )}
          </div>
        )}

        {/* Host finalize form (all inputs >= 16px on mobile) */}
        {mode === 'finalize' && room.isHost && (
          <form onSubmit={handleFinalizeSubmit} className="space-y-3">
            <p className="text-xs text-[#5D6E68]">
              已自动填入当前最佳组合，确认后一键锁定并生成可长按保存的极简邀请卡。
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">日期</label>
                <input
                  value={dateLabel}
                  onChange={(e) => setDateLabel(e.target.value)}
                  placeholder="如：1月3日 周六"
                  className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">时间段</label>
                <input
                  value={timeRange}
                  onChange={(e) => setTimeRange(e.target.value)}
                  placeholder="如：19:00–21:00"
                  className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                />
              </div>
            </div>

            {room.event.enableBudget ? (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-[#5D6E68] mb-1">吃什么</label>
                  <input
                    value={foodTitle}
                    onChange={(e) => setFoodTitle(e.target.value)}
                    placeholder="选定餐厅或菜系"
                    className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5D6E68] mb-1">人均(元)</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={foodPrice}
                    onChange={(e) => setFoodPrice(e.target.value)}
                    placeholder="200"
                    className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">吃什么</label>
                <input
                  value={foodTitle}
                  onChange={(e) => setFoodTitle(e.target.value)}
                  placeholder="选定餐厅或菜系"
                  className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#5D6E68] mb-1">玩什么</label>
              <input
                value={activityTitle}
                onChange={(e) => setActivityTitle(e.target.value)}
                placeholder="如：桌游 / 微醺清吧"
                className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5D6E68] mb-1">集合地址 / 分店</label>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="如：南山海岸城西区 3F"
                className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5D6E68] mb-1">补充提醒</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="如：我提前 15 分钟取号"
                className="w-full h-10 px-3 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
              />
            </div>

            {error && <p className="text-xs text-[#9A3412]">{error}</p>}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? '锁定中…' : '确认定局并生成邀请卡'}
            </button>
          </form>
        )}

        {/* Poster View — never unmounts previous image during regeneration */}
        {mode === 'poster' && (
          <div className="space-y-3.5">
            <div className="rounded-2xl overflow-hidden bg-[#F1F4F0] min-h-[240px] flex items-center justify-center relative">
              {posterUrl ? (
                <img
                  src={posterUrl}
                  alt="聚会邀请函长图"
                  className={`w-full h-auto block transition-opacity ${
                    posterGenerating ? 'opacity-75' : 'opacity-100'
                  }`}
                />
              ) : (
                <span className="text-xs text-[#5D6E68]">正在生成高清邀请卡…</span>
              )}
            </div>

            <p className="text-xs text-center text-[#5D6E68]">
              微信内长按图片即可保存相册或直接转发至群聊
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void handleCopyAnnouncement()}
                className="h-11 rounded-full bg-[#E9EEE8] text-[#182420] text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[#DCE4DB] cursor-pointer"
              >
                <AppIcon name={copiedText ? 'check' : 'copy'} size={14} color="#1D3B34" />
                {copiedText ? '已复制群公告' : '复制群公告'}
              </button>
              <a
                href={posterUrl || '#'}
                download={`${room.event.title}-邀请卡.png`}
                className={`h-11 rounded-full bg-[#1D3B34] text-white text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[#162E28] ${
                  posterUrl ? '' : 'pointer-events-none opacity-50'
                }`}
              >
                <AppIcon name="poster" active size={14} color="#FFFFFF" />
                下载 PNG
              </a>
            </div>

            {isFinalized && (
              <button
                type="button"
                onClick={() =>
                  downloadEventIcs({
                    eventId: room.event.id,
                    eventTitle: room.event.title,
                    plan: activePlan,
                    fallbackDates: room.event.dates,
                    shareUrl,
                  })
                }
                className="w-full h-10 rounded-full border border-[#DCE4DB] bg-white text-[#182420] text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[#F1F4F0] cursor-pointer"
              >
                <AppIcon name="calendar" size={14} color="#1D3B34" />
                导入手机/电脑日历 (.ics)
              </button>
            )}

            {room.isHost && (
              <div className="flex items-center justify-between pt-2 border-t border-[#E3E8E1] text-xs">
                <button
                  type="button"
                  onClick={() => setMode('finalize')}
                  className="text-[#182420] font-medium cursor-pointer"
                >
                  修改定局内容
                </button>
                {isFinalized && (
                  confirmReopen ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await onReopen();
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-full bg-[#9A3412] text-white font-medium cursor-pointer"
                    >
                      确认重新开放？
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmReopen(true);
                        setTimeout(() => setConfirmReopen(false), 3000);
                      }}
                      className="text-[#5D6E68] hover:text-[#9A3412] cursor-pointer"
                    >
                      重新开放投票
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
