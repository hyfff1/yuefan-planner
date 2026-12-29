import React, { useMemo, useState } from 'react';
import {
  formatDateShort,
  type BestTimeRange,
  type EventRoomResponse,
  type ParticipantPublic,
  type RankedOption,
} from '../../shared/types.ts';
import { copyToClipboard } from '../api.ts';
import { AppIcon } from './Icons.tsx';
import { AvatarBadge } from './MorandiAvatars.tsx';

interface ResultsPanelProps {
  room: EventRoomResponse;
  shareUrl: string;
  onOpenFinalize: () => void;
  onOpenEditEvent: () => void;
  onDeleteParticipant: (participantId: string) => Promise<void>;
  onUnlockHostWithPin: (pin: string) => Promise<void>;
  onFlashToast: (msg: string) => void;
}

function summarizeParticipantSlots(
  participantId: string,
  availabilityBySlot: Record<string, string[]>
): string {
  const byDate = new Map<string, number[]>();
  for (const [slotKey, ids] of Object.entries(availabilityBySlot)) {
    if (!ids.includes(participantId)) continue;
    const [date, hStr] = slotKey.split('T');
    const h = Number(hStr);
    if (!date || !Number.isInteger(h)) continue;
    const arr = byDate.get(date);
    if (arr) arr.push(h);
    else byDate.set(date, [h]);
  }
  if (byDate.size === 0) return '暂未填写时间';

  const parts: string[] = [];
  for (const date of Array.from(byDate.keys()).sort()) {
    const hrs = byDate.get(date)!.sort((a, b) => a - b);
    const spans: string[] = [];
    let start = hrs[0];
    let prev = hrs[0];
    for (let i = 1; i < hrs.length; i++) {
      if (hrs[i] === prev + 1) {
        prev = hrs[i];
      } else {
        spans.push(`${start}–${prev + 1}`);
        start = hrs[i];
        prev = hrs[i];
      }
    }
    spans.push(`${start}–${prev + 1}`);
    parts.push(`${formatDateShort(date)} ${spans.join('/')}点`);
  }
  return parts.join('；');
}

function buildProgressNudgeText(room: EventRoomResponse, shareUrl: string): string {
  const unsubmitted = room.participants.filter((p) => !p.hasSubmitted).map((p) => p.name);
  const lines: string[] = [
    `${room.event.title}（已填 ${room.submittedCount}/${room.totalParticipants} 人）`,
  ];
  const best = room.bestTimeRanges[0];
  if (best) {
    lines.push(
      `目前最齐时间：${formatDateShort(best.date)} ${String(best.startHour).padStart(
        2,
        '0'
      )}:00–${String(best.endHour).padStart(2, '0')}:00（${best.count}/${best.totalParticipants} 人）`
    );
  }
  const topFood = room.foodOptions.find((o) => o.vetoCount === 0 && o.score > 0);
  const topAct = room.activityOptions.find((o) => o.vetoCount === 0 && o.score > 0);
  const picks: string[] = [];
  if (topFood) picks.push(`吃：${topFood.title}`);
  if (topAct) picks.push(`玩：${topAct.title}`);
  if (picks.length > 0) lines.push(`当前领先：${picks.join(' · ')}`);
  if (unsubmitted.length > 0) {
    lines.push(`还没填的朋友：${unsubmitted.join('、')}`);
  }
  lines.push('还没填的点这里：');
  lines.push(shareUrl);
  return lines.join('\n');
}

export const ResultsPanel: React.FC<ResultsPanelProps> = ({
  room,
  shareUrl,
  onOpenFinalize,
  onOpenEditEvent,
  onDeleteParticipant,
  onUnlockHostWithPin,
  onFlashToast,
}) => {
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [showPinForm, setShowPinForm] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  const progressPct =
    room.totalParticipants > 0
      ? Math.round((room.submittedCount / room.totalParticipants) * 100)
      : 0;

  const unsubmittedNames = useMemo(
    () => room.participants.filter((p) => !p.hasSubmitted).map((p) => p.name),
    [room.participants]
  );

  const votesByParticipantName = useMemo(() => {
    const map = new Map<string, { supers: string[]; likes: string[] }>();
    const add = (name: string, kind: 'supers' | 'likes', label: string) => {
      let bucket = map.get(name);
      if (!bucket) {
        bucket = { supers: [], likes: [] };
        map.set(name, bucket);
      }
      bucket[kind].push(label);
    };
    // STRICT PRIVACY: Only aggregate superLikers and likers — NEVER veto voters!
    for (const opt of [...room.foodOptions, ...room.activityOptions]) {
      for (const n of opt.superLikers) add(n, 'supers', opt.title);
      for (const n of opt.likers) add(n, 'likes', opt.title);
    }
    return map;
  }, [room.foodOptions, room.activityOptions]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    setUnlocking(true);
    try {
      await onUnlockHostWithPin(pinInput.trim());
      setPinInput('');
      setShowPinForm(false);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : '密码不正确');
    } finally {
      setUnlocking(false);
    }
  };

  const renderHostUnlockBox = () => {
    if (room.isHost || !room.event.hasHostPin) return null;
    return (
      <div className="surface-card p-3.5 space-y-2.5">
        <button
          type="button"
          onClick={() => setShowPinForm((v) => !v)}
          className="w-full flex items-center justify-between text-xs text-[#5D6E68] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <AppIcon name="lock" size={13} color="#5D6E68" />
            我是发起人，输入 4 位密码解锁完整视图
          </span>
          <AppIcon
            name="chevronDown"
            size={14}
            color="#5D6E68"
            className={`transition-transform ${showPinForm ? 'rotate-180' : ''}`}
          />
        </button>
        {showPinForm && (
          <form onSubmit={handleUnlock} className="flex gap-2 pt-1">
            <input
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value);
                setPinError('');
              }}
              maxLength={4}
              placeholder="4 位密码"
              className="flex-1 h-9 px-3 rounded-[10px] bg-[#F1F4F0] text-sm tabular-nums text-[#182420] focus:outline-none"
            />
            <button
              type="submit"
              disabled={unlocking}
              className="px-4 h-9 rounded-full bg-[#1D3B34] text-white text-xs font-medium disabled:opacity-60 cursor-pointer shrink-0"
            >
              解锁
            </button>
          </form>
        )}
        {pinError && <p className="text-xs text-[#9A3412]">{pinError}</p>}
      </div>
    );
  };

  const renderRankCard = (title: string, options: RankedOption[], detailed: boolean) => {
    const shown = detailed ? options : options.slice(0, 3);
    return (
      <section className="surface-card p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#182420]">{title}</h3>
          <span className="text-xs text-[#96A59F] tabular-nums">
            {detailed ? `共 ${options.length} 项` : `前 ${shown.length} 名`}
          </span>
        </div>
        {shown.length === 0 ? (
          <p className="text-xs text-[#5D6E68]">暂无候选</p>
        ) : (
          <div className="divide-y divide-[#E3E8E1]">
            {shown.map((opt, idx) => {
              const isVetoed = opt.vetoCount > 0;
              return (
                <div key={opt.id} className="py-2.5 first:pt-1 last:pb-0.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 tabular-nums ${
                          idx === 0 && !isVetoed && opt.score > 0
                            ? 'bg-[#1D3B34] text-white'
                            : 'bg-[#E9EEE8] text-[#5D6E68]'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="text-sm font-medium text-[#182420] truncate">
                        {opt.title}
                      </span>
                      {isVetoed && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#9A3412]/10 text-[#9A3412] text-[11px] shrink-0">
                          {detailed ? `匿名排雷 ${opt.vetoCount}` : '有朋友不便'}
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-semibold text-[#1D3B34] tabular-nums shrink-0">
                      {opt.score} 分
                    </span>
                  </div>
                  {detailed && (opt.superLikers.length > 0 || opt.likers.length > 0) && (
                    <div className="pl-7 text-xs text-[#5D6E68] leading-relaxed">
                      {opt.superLikers.length > 0 && (
                        <span className="text-[#B45309] mr-2">
                          超爱：{opt.superLikers.join('、')}
                        </span>
                      )}
                      {opt.likers.length > 0 && (
                        <span>赞：{opt.likers.join('、')}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  const renderTimeCard = (ranges: BestTimeRange[], detailed: boolean) => (
    <section className="surface-card p-4 space-y-2.5">
      <h3 className="text-sm font-semibold text-[#182420]">最佳时间 Top 3</h3>
      {ranges.length === 0 ? (
        <p className="text-xs text-[#5D6E68]">暂无可用时间交集</p>
      ) : (
        <div className="space-y-2">
          {ranges.map((r, i) => {
            const absentNames = room.participants
              .filter((p) => !r.participantIds.includes(p.id))
              .map((p) => p.name);
            return (
              <div
                key={`${r.date}-${r.startHour}-${i}`}
                className="p-3 rounded-[12px] bg-[#F1F4F0] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#182420] tabular-nums">
                    {formatDateShort(r.date)} {String(r.startHour).padStart(2, '0')}:00–
                    {String(r.endHour).padStart(2, '0')}:00
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#E9F0EC] text-[#1D3B34] text-[11px] font-semibold tabular-nums shrink-0">
                    {r.count}/{r.totalParticipants} 人
                  </span>
                </div>
                {detailed && (
                  <div className="space-y-0.5 text-xs text-[#5D6E68]">
                    <div>可来：{r.participantNames.join('、') || '无'}</div>
                    {absentNames.length > 0 && (
                      <div className="text-[#96A59F]">缺席/未填：{absentNames.join('、')}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  // Blind-locked view for unsubmitted guests
  if (room.blindLocked) {
    return (
      <div className="space-y-3 pb-4">
        <div className="surface-card p-6 text-center space-y-2">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#E9F0EC] mx-auto">
            <AppIcon name="blind" active size={18} color="#1D3B34" />
          </div>
          <p className="text-sm font-semibold text-[#182420]">盲投中</p>
          <p className="text-xs text-[#5D6E68] leading-relaxed">
            已有 {room.submittedCount}/{room.totalParticipants} 人提交。提交你的时间或投一票后，即可查看汇总结果。
          </p>
        </div>
        {renderHostUnlockBox()}
      </div>
    );
  }

  return (
    <div className="space-y-3.5 pb-4">
      {/* Host toolbar + progress card */}
      <section className="surface-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-[#182420] tabular-nums">
              已填 {room.submittedCount}/{room.totalParticipants} 人
            </span>
            {room.isHost && (
              <span className="px-2 py-0.5 rounded-full bg-[#1D3B34] text-white text-[11px] font-medium shrink-0">
                发起人视图
              </span>
            )}
          </div>
          <span className="text-xs text-[#5D6E68] tabular-nums">{progressPct}%</span>
        </div>

        <div className="h-2 rounded-full bg-[#E9EEE8] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#1D3B34] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {room.isHost && unsubmittedNames.length > 0 && (
          <p className="text-xs text-[#5D6E68]">
            未填写：{unsubmittedNames.join('、')}
          </p>
        )}

        {room.isHost && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenFinalize}
              className="h-9 px-3.5 rounded-full bg-[#1D3B34] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#162E28]"
            >
              <AppIcon name="crown" active size={13} color="#FFFFFF" />
              按榜首定局
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyToClipboard(buildProgressNudgeText(room, shareUrl));
                onFlashToast(ok ? '已复制进度催填文案' : '复制失败，请手动复制');
              }}
              className="h-9 px-3.5 rounded-full bg-[#E9EEE8] text-[#182420] text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#DCE4DB]"
            >
              <AppIcon name="copy" size={13} color="#1D3B34" />
              复制进度文案
            </button>
            <button
              type="button"
              onClick={onOpenEditEvent}
              className="h-9 px-3.5 rounded-full bg-white border border-[#E3E8E1] text-[#182420] text-xs font-medium cursor-pointer hover:bg-[#F8FAF7]"
            >
              编辑房间
            </button>
          </div>
        )}
      </section>

      {/* Best Time Top 3 */}
      {renderTimeCard(room.bestTimeRanges, room.isHost)}

      {/* Food & Activity Rankings */}
      {renderRankCard(
        room.isHost ? '吃什么完整排行' : '吃什么领先榜',
        room.foodOptions,
        room.isHost
      )}
      {renderRankCard(
        room.isHost ? '玩什么完整排行' : '玩什么领先榜',
        room.activityOptions,
        room.isHost
      )}

      {/* Dietary & Budget Summary */}
      {(room.dietarySummary.tags.length > 0 ||
        (room.event.enableBudget && room.dietarySummary.minBudget !== null)) && (
        <section className="surface-card p-4 space-y-2">
          <h3 className="text-sm font-semibold text-[#182420]">忌口与偏好汇总</h3>
          <div className="flex flex-wrap gap-1.5">
            {room.dietarySummary.tags.map((t) => (
              <span
                key={t.tag}
                className="px-2.5 py-1 rounded-full bg-[#E9F0EC] text-[#1D3B34] text-xs font-medium tabular-nums"
              >
                {t.tag} ({t.count})
              </span>
            ))}
            {room.event.enableBudget && room.dietarySummary.minBudget !== null && (
              <span className="px-2.5 py-1 rounded-full bg-[#F3EDE2] text-[#B45309] text-xs font-medium tabular-nums">
                预算上限 ≤ ¥{room.dietarySummary.minBudget}
              </span>
            )}
          </div>
        </section>
      )}

      {/* Host-only Per-Participant Breakdown Table */}
      {room.isHost && (
        <section className="surface-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#182420]">
              成员明细（{room.participants.length}）
            </h3>
            <span className="text-[11px] text-[#96A59F]">排雷结果严格匿名</span>
          </div>

          {room.participants.length === 0 ? (
            <p className="text-xs text-[#5D6E68]">暂无成员加入</p>
          ) : (
            <div className="divide-y divide-[#E3E8E1]">
              {room.participants.map((p: ParticipantPublic) => {
                const slotText = summarizeParticipantSlots(p.id, room.availabilityBySlot);
                const myVotes = votesByParticipantName.get(p.name);
                const isConfirming = confirmRemoveId === p.id;
                const isBusy = removingId === p.id;
                return (
                  <div key={p.id} className="py-3 first:pt-1 last:pb-0.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <AvatarBadge name={p.name} size={24} />
                        <span className="font-semibold text-[#182420] truncate">{p.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] shrink-0 ${
                            p.hasSubmitted
                              ? 'bg-[#E9F0EC] text-[#1D3B34]'
                              : 'bg-[#E9EEE8] text-[#96A59F]'
                          }`}
                        >
                          {p.hasSubmitted ? '已填' : '未填'}
                        </span>
                      </div>

                      {isConfirming ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setRemovingId(p.id);
                            try {
                              await onDeleteParticipant(p.id);
                              setConfirmRemoveId(null);
                            } catch (err) {
                              onFlashToast(err instanceof Error ? err.message : '移除失败');
                            } finally {
                              setRemovingId(null);
                            }
                          }}
                          className="px-2.5 py-1 rounded-full bg-[#9A3412] text-white text-[11px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? '移除中…' : '确认移除'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRemoveId(p.id);
                            setTimeout(
                              () => setConfirmRemoveId((cur) => (cur === p.id ? null : cur)),
                              3000
                            );
                          }}
                          className="text-[11px] text-[#96A59F] hover:text-[#9A3412] shrink-0 cursor-pointer"
                        >
                          移除
                        </button>
                      )}
                    </div>

                    <div className="pl-8 space-y-1 text-[#5D6E68] leading-relaxed">
                      <div>
                        <span className="text-[#96A59F]">时间：</span>
                        <span className="tabular-nums">{slotText}</span>
                      </div>
                      {myVotes && (myVotes.supers.length > 0 || myVotes.likes.length > 0) && (
                        <div>
                          <span className="text-[#96A59F]">投票：</span>
                          {myVotes.supers.length > 0 && (
                            <span className="text-[#B45309] mr-2">
                              超爱 {myVotes.supers.join('、')}
                            </span>
                          )}
                          {myVotes.likes.length > 0 && (
                            <span>赞 {myVotes.likes.join('、')}</span>
                          )}
                        </div>
                      )}
                      {(p.dietary.length > 0 ||
                        (room.event.enableBudget && p.maxBudget !== null) ||
                        p.travelNote) && (
                        <div>
                          <span className="text-[#96A59F]">备注：</span>
                          {[
                            p.dietary.length > 0 ? p.dietary.join('、') : '',
                            room.event.enableBudget && p.maxBudget !== null
                              ? `预算≤¥${p.maxBudget}`
                              : '',
                            p.travelNote,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Cross-device host unlock for non-host browsers */}
      {renderHostUnlockBox()}
    </div>
  );
};
