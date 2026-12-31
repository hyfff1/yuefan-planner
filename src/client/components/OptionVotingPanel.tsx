import React, { useEffect, useMemo, useState } from 'react';
import type {
  DietaryBudgetSummary,
  OptionCategory,
  RankedOption,
  VoteType,
} from '../../shared/types.ts';
import { AppIcon } from './Icons.tsx';
import { AvatarStack } from './MorandiAvatars.tsx';
import { StepFooter } from './StepFooter.tsx';

interface OptionVotingPanelProps {
  category: OptionCategory;
  options: RankedOption[];
  dietarySummary: DietaryBudgetSummary;
  enableBudget: boolean;
  blindLocked: boolean;
  submittedCount: number;
  meId: string | null;
  isHost: boolean;
  onVote: (optionId: string, voteType: VoteType) => Promise<void>;
  onBulkLike: (enable: boolean) => Promise<void>;
  onAdd: (payload: {
    category: OptionCategory;
    title: string;
    pricePerPerson: number | null;
    linkUrl: string;
    note: string;
  }) => Promise<void>;
  onDelete: (optionId: string) => Promise<void>;
  onOpenWheel: () => void;
  onOpenDietary: () => void;
  onRequireJoin: () => void;
  /** 往下一步；定局后不再带着往下走，就不传 */
  onNext?: (choice: 'anyOk' | 'picked') => void;
}

const SPICY_PATTERN = /川|麻辣|辣|湘|重庆|牛油|火锅|水煮|毛血旺|串串/;

export const OptionVotingPanel: React.FC<OptionVotingPanelProps> = ({
  category,
  options,
  dietarySummary,
  enableBudget,
  blindLocked,
  submittedCount,
  meId,
  isHost,
  onVote,
  onBulkLike,
  onAdd,
  onDelete,
  onOpenWheel,
  onOpenDietary,
  onRequireJoin,
  onNext,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const isFood = category === 'food';
  const MAX_SPECIAL = 2;
  const mySuperCount = options.filter((o) => o.myVote === 'super').length;
  const myVetoCount = options.filter((o) => o.myVote === 'veto').length;
  const allLikedOrVoted =
    options.length > 0 && options.every((o) => o.myVote !== null);
  const hasPicked = options.some((o) => o.myVote !== null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const maxScore = Math.max(1, ...options.map((o) => o.score));
  const hasNoSpicyFriend = dietarySummary.tags.some((t) => t.tag.includes('不吃辣'));

  // Determine true #1 leader from backend-ranked options, then render cards in fixed original order
  // so clicking like/super/veto NEVER makes cards jump around under the user's finger.
  const leadingId = useMemo(() => {
    if (blindLocked) return null;
    const first = options.find((o) => o.vetoCount === 0 && o.score > 0);
    return first?.id ?? null;
  }, [options, blindLocked]);

  const displayOptions = useMemo(
    () =>
      [...options].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
      ),
    [options]
  );

  useEffect(() => {
    if (!showAdd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdd(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAdd]);

  const handleVoteClick = async (optionId: string, type: VoteType) => {
    if (!meId) {
      onRequireJoin();
      return;
    }
    setBusyId(optionId);
    try {
      await onVote(optionId, type);
    } finally {
      setBusyId(null);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meId) {
      onRequireJoin();
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError(isFood ? '请填写餐厅或菜系名称' : '请填写活动名称');
      return;
    }
    const priceNum = price.trim() === '' ? null : Number(price);
    if (priceNum !== null && (!Number.isInteger(priceNum) || priceNum < 0)) {
      setError('人均预算请填非负整数');
      return;
    }
    if (linkUrl.trim() && !/^https?:\/\//i.test(linkUrl.trim())) {
      setError('参考链接需以 http:// 或 https:// 开头');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onAdd({
        category,
        title: cleanTitle,
        pricePerPerson: priceNum,
        linkUrl: linkUrl.trim(),
        note: note.trim(),
      });
      setTitle('');
      setPrice('');
      setLinkUrl('');
      setNote('');
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '添加失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Conversational single-line dietary & budget summary pill */}
      {isFood && (
        <button
          type="button"
          onClick={onOpenDietary}
          className="surface-card w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-left hover:bg-[#F8FAF7] transition-colors cursor-pointer"
        >
          <span className="truncate text-[#182420]">
            {dietarySummary.tags.length > 0 || (enableBudget && dietarySummary.minBudget !== null) ? (
              <>
                <span className="text-[#5D6E68]">大家忌口：</span>
                <span className="font-medium text-[#1D3B34]">
                  {dietarySummary.tags.length > 0
                    ? dietarySummary.tags
                        .slice(0, 3)
                        .map((t) => `${t.tag}(${t.count})`)
                        .join(' · ')
                    : '暂无'}
                </span>
                {enableBudget && dietarySummary.minBudget !== null && (
                  <span className="text-[#5D6E68] tabular-nums ml-1.5">
                    · 预算 ≤ ¥{dietarySummary.minBudget}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[#5D6E68]">
                还没人填忌口
              </span>
            )}
          </span>
          <span className="shrink-0 text-[#5D6E68]">改我的 →</span>
        </button>
      )}

      {/* Blind mode alert */}
      {blindLocked && (
        <div className="surface-card px-3.5 py-3 flex items-start gap-2.5 text-xs text-[#5D6E68]">
          <AppIcon name="blind" active size={16} color="#1D3B34" className="shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            盲投中（已有 {submittedCount} 人提交），提交后显示排名。
          </div>
        </div>
      )}

      {/* Subtle quota caption + one-tap select all */}
      <div className="flex items-center justify-between gap-2 text-xs text-[#96A59F] px-1">
        <span className="tabular-nums truncate">
          超爱 {Math.max(0, MAX_SPECIAL - mySuperCount)}/{MAX_SPECIAL} · 排雷{' '}
          {Math.max(0, MAX_SPECIAL - myVetoCount)}/{MAX_SPECIAL}
        </span>
        {options.length > 0 && (
          <button
            type="button"
            disabled={bulkBusy}
            onClick={async () => {
              if (!meId) return onRequireJoin();
              setBulkBusy(true);
              try {
                await onBulkLike(!allLikedOrVoted);
              } finally {
                setBulkBusy(false);
              }
            }}
            className={`shrink-0 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
              allLikedOrVoted
                ? 'bg-[#1D3B34] text-white'
                : 'bg-[#E9F0EC] text-[#1D3B34] hover:bg-[#DCE4DB]'
            }`}
          >
            {allLikedOrVoted ? '已全选赞' : '全选赞'}
          </button>
        )}
      </div>

      {/* Cards */}
      {options.length === 0 ? (
        <div className="surface-card py-12 px-4 text-center space-y-1.5">
          <div className="text-sm font-semibold text-[#182420]">
            {isFood ? '还没有餐厅候选' : '还没有活动候选'}
          </div>
          <p className="text-xs text-[#5D6E68]">点下方「提名」添一个你想去的地方吧</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {displayOptions.map((opt) => {
            const isVetoed = !blindLocked && opt.vetoCount > 0;
            const isLeading = leadingId !== null && opt.id === leadingId;
            const isOverBudget =
              enableBudget &&
              isFood &&
              dietarySummary.minBudget !== null &&
              opt.pricePerPerson !== null &&
              opt.pricePerPerson > dietarySummary.minBudget;
            const hasSpicyNote =
              isFood && hasNoSpicyFriend && SPICY_PATTERN.test(`${opt.title} ${opt.note}`);
            const canDelete = isHost || (meId !== null && opt.createdByParticipantId === meId);
            const sharePct = blindLocked ? 0 : Math.round((opt.score / maxScore) * 100);
            const allVoterNames = Array.from(new Set([...opt.superLikers, ...opt.likers]));

            return (
              <article
                key={opt.id}
                className="relative overflow-hidden surface-card p-4 space-y-3 transition-all"
                style={{
                  borderColor: isLeading ? '#1D3B34' : undefined,
                  opacity: isVetoed ? 0.65 : 1,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <h3 className="text-sm font-semibold text-[#182420] break-words">
                        {opt.title}
                      </h3>
                      {isLeading && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#E9F0EC] text-[#1D3B34]">
                          人气第一
                        </span>
                      )}
                      {isVetoed && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#9A3412]/8 text-[#9A3412]">
                          有朋友不便 · 匿名
                        </span>
                      )}
                      {isOverBudget && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#F3EDE2] text-[#B45309]">
                          超预算
                        </span>
                      )}
                      {hasSpicyNote && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#E9EEE8] text-[#5D6E68]">
                          含辣留意
                        </span>
                      )}
                    </div>

                    {(opt.pricePerPerson !== null || opt.note || opt.linkUrl) && (
                      <p className="text-xs text-[#5D6E68] leading-relaxed">
                        {opt.pricePerPerson !== null && (
                          <span className="font-medium text-[#182420] tabular-nums mr-1.5">
                            ¥{opt.pricePerPerson}
                          </span>
                        )}
                        {opt.note && <span>{opt.note}</span>}
                        {opt.linkUrl && (
                          <a
                            href={opt.linkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[#1D3B34] ml-2 hover:underline"
                          >
                            <AppIcon name="link" size={11} color="#1D3B34" />
                            链接
                          </a>
                        )}
                      </p>
                    )}
                  </div>

                  {/* Right score + gentle 2-tap delete */}
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {!blindLocked && opt.score > 0 && (
                      <div className="text-right leading-none">
                        <span
                          className={`text-lg font-bold tabular-nums ${
                            isVetoed ? 'text-[#96A59F]' : 'text-[#182420]'
                          }`}
                        >
                          {opt.score}
                        </span>
                        <div className="text-[11px] text-[#96A59F] mt-0.5">分</div>
                      </div>
                    )}
                    {canDelete && (
                      confirmDeleteId === opt.id ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDelete(opt.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-0.5 rounded-full bg-[#9A3412] text-white text-[11px] font-medium cursor-pointer"
                        >
                          确认删?
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label="删除选项"
                          onClick={() => {
                            setConfirmDeleteId(opt.id);
                            setTimeout(() => setConfirmDeleteId((cur) => (cur === opt.id ? null : cur)), 2500);
                          }}
                          className="p-1 rounded-full text-[#96A59F] hover:text-[#9A3412] hover:bg-[#9A3412]/8 cursor-pointer"
                        >
                          <AppIcon name="trash" size={13} />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Bottom row: Morandi voter stack + compact pill actions */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="min-w-0">
                    {!blindLocked && allVoterNames.length > 0 ? (
                      <AvatarStack names={allVoterNames} maxShow={4} size={22} />
                    ) : (
                      <span className="text-xs text-[#96A59F]">
                        {opt.createdByName ? `${opt.createdByName}提名` : ''}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === opt.id}
                      onClick={() => void handleVoteClick(opt.id, 'like')}
                      className={`h-8 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 ${
                        opt.myVote === 'like'
                          ? 'bg-[#E9F0EC] text-[#1D3B34]'
                          : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                      }`}
                    >
                      <AppIcon name="like" active={opt.myVote === 'like'} size={13} />
                      <span className="tabular-nums">
                        {!blindLocked && opt.likeCount > 0 ? opt.likeCount : '赞'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={busyId === opt.id}
                      onClick={() => void handleVoteClick(opt.id, 'super')}
                      className={`h-8 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 ${
                        opt.myVote === 'super'
                          ? 'bg-[#F3EDE2] text-[#B45309]'
                          : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                      }`}
                    >
                      <AppIcon name="super" active={opt.myVote === 'super'} size={13} />
                      <span>超爱</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyId === opt.id}
                      onClick={() => void handleVoteClick(opt.id, 'veto')}
                      className={`h-8 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 ${
                        opt.myVote === 'veto'
                          ? 'bg-[#9A3412]/10 text-[#9A3412]'
                          : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                      }`}
                    >
                      <AppIcon name="veto" active={opt.myVote === 'veto'} size={13} />
                      <span>{opt.myVote === 'veto' ? '已排' : '排雷'}</span>
                    </button>
                  </div>
                </div>

                {/* Signature 2.5px relative vote-share progress bar */}
                {!blindLocked && (
                  <div className="absolute left-0 right-0 bottom-0 h-[2.5px] bg-[#E9EEE8]">
                    <div
                      className="h-full transition-all duration-200"
                      style={{
                        width: `${isVetoed ? Math.max(opt.score > 0 ? 8 : 0, sharePct * 0.4) : sharePct}%`,
                        backgroundColor: isVetoed ? '#96A59F' : '#1D3B34',
                      }}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Bottom Action Pills */}
      <div className={`flex items-center gap-2.5 pt-2 ${onNext ? '' : 'pb-4'}`}>
        <button
          type="button"
          onClick={onOpenWheel}
          disabled={options.length < 2 || blindLocked}
          className="surface-card flex-1 h-11 rounded-full text-xs font-medium text-[#182420] flex items-center justify-center gap-1.5 hover:bg-[#F8FAF7] disabled:opacity-45 cursor-pointer"
        >
          <AppIcon name="wheel" size={15} color="#1D3B34" />
          转盘抽签
        </button>
        <button
          type="button"
          onClick={() => {
            if (!meId) return onRequireJoin();
            setShowAdd(true);
          }}
          className="flex-1 h-11 rounded-full bg-[#1D3B34] text-white text-xs font-medium flex items-center justify-center gap-1 hover:bg-[#162E28] cursor-pointer"
        >
          <AppIcon name="plus" size={14} color="#FFFFFF" />
          {isFood ? '提名新餐厅' : '提名新玩法'}
        </button>
      </div>

      {onNext && (
        <StepFooter
          label={`${hasPicked ? '选好了' : '都可以'}，${isFood ? '去选玩什么' : '去填忌口'}`}
          onClick={() => {
            if (!meId) return onRequireJoin();
            onNext(hasPicked ? 'picked' : 'anyOk');
          }}
        />
      )}

      {/* Add Option Drawer */}
      {showAdd && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleAddSubmit}
            onClick={(e) => e.stopPropagation()}
            className="modal-panel w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#182420]">
                {isFood ? '提名新餐厅 / 菜系' : '提名新活动 / 玩法'}
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setShowAdd(false)}
                className="w-8 h-8 rounded-full bg-[#F1F4F0] flex items-center justify-center text-[#5D6E68] cursor-pointer"
              >
                <AppIcon name="close" size={16} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">
                  名称 <span className="text-[#9A3412]">*</span>
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={60}
                  placeholder={isFood ? '如：潮汕鲜切牛肉火锅' : '如：桌游 / 微醺清吧'}
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              {enableBudget && (
                <div>
                  <label className="block text-xs font-medium text-[#5D6E68] mb-1">
                    人均预计（元，可选）
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="如：200"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">
                  参考链接（可选）
                </label>
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5D6E68] mb-1">
                  备注（可选）
                </label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={140}
                  placeholder="如：有包间、不辣友好、地铁直达"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              {error && <p className="text-xs text-[#9A3412]">{error}</p>}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? '提交中…' : '确认添加'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
