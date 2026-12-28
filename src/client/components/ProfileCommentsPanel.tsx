import React, { useEffect, useState } from 'react';
import {
  BUDGET_PRESETS,
  DIETARY_GROUPS,
  DIETARY_PRESETS,
  type CommentItem,
  type ParticipantPublic,
} from '../../shared/types.ts';
import { AppIcon } from './Icons.tsx';
import { AvatarBadge } from './MorandiAvatars.tsx';

interface ProfileCommentsPanelProps {
  me: ParticipantPublic | null;
  participants: ParticipantPublic[];
  comments: CommentItem[];
  isHost: boolean;
  enableBudget: boolean;
  onSaveProfile: (payload: {
    dietary: string[];
    maxBudget: number | null;
    travelNote: string;
  }) => Promise<void>;
  onAddComment: (content: string) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onRequireJoin: () => void;
}

const FEATURED_DIETARY = [
  '完全不吃辣',
  '不吃香菜',
  '不吃禽类（鸡鸭鹅）',
  '不吃生蚝 / 贝壳类',
  '不吃虾蟹',
  '不喝酒',
];

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`;
}

export const ProfileCommentsPanel: React.FC<ProfileCommentsPanelProps> = ({
  me,
  participants,
  comments,
  isHost,
  enableBudget,
  onSaveProfile,
  onAddComment,
  onDeleteComment,
  onRequireJoin,
}) => {
  const [dietary, setDietary] = useState<string[]>(me?.dietary ?? []);
  const [customDiet, setCustomDiet] = useState('');
  const [maxBudget, setMaxBudget] = useState<number | null>(me?.maxBudget ?? null);
  const [travelNote, setTravelNote] = useState(me?.travelNote ?? '');
  const [isDirty, setIsDirty] = useState(false);
  const [showAllDietary, setShowAllDietary] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [saveErr, setSaveErr] = useState('');

  const [commentText, setCommentText] = useState('');
  const [posting, setPosting] = useState(false);
  const [commentErr, setCommentErr] = useState('');
  const [confirmDelComment, setConfirmDelComment] = useState<string | null>(null);

  // Sync only when participant changes OR form is not dirty (prevents 15s polling from wiping drafts!)
  const meDietaryKey = (me?.dietary ?? []).join('|');
  useEffect(() => {
    if (!isDirty) {
      setDietary(me?.dietary ?? []);
      setMaxBudget(me?.maxBudget ?? null);
      setTravelNote(me?.travelNote ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id, meDietaryKey, me?.maxBudget, me?.travelNote, isDirty]);

  useEffect(() => {
    setIsDirty(false);
  }, [me?.id]);

  const toggleDiet = (tag: string) => {
    setIsDirty(true);
    setSaveErr('');
    setDietary((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const addCustomDiet = () => {
    const clean = customDiet.trim();
    if (!clean) return;
    if (dietary.length >= 16) {
      setSaveErr('忌口标签最多选择 16 项');
      return;
    }
    setIsDirty(true);
    setSaveErr('');
    if (!dietary.includes(clean)) setDietary((prev) => [...prev, clean]);
    setCustomDiet('');
  };

  const handleSave = async () => {
    if (!me) return onRequireJoin();
    if (dietary.length > 16) {
      setSaveErr('忌口标签最多选择 16 项，请精简后再保存');
      return;
    }
    setSaving(true);
    setSavedMsg('');
    setSaveErr('');
    try {
      await onSaveProfile({
        dietary,
        maxBudget,
        travelNote: travelNote.trim(),
      });
      setIsDirty(false);
      setSavedMsg('偏好与备注已保存');
      setTimeout(() => setSavedMsg(''), 2000);
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!me) return onRequireJoin();
    const clean = commentText.trim();
    if (!clean) return;
    setPosting(true);
    setCommentErr('');
    try {
      await onAddComment(clean);
      setCommentText('');
    } catch (err) {
      setCommentErr(err instanceof Error ? err.message : '发送失败，请重试');
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="space-y-4 pb-4">
      {/* My dietary + budget + travel note card */}
      <section className="surface-card p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <AppIcon name="diet" size={16} color="#1D3B34" />
            <h3 className="text-sm font-semibold text-[#182420]">
              {enableBudget ? '我的忌口、预算与备注' : '我的忌口与备注'}
            </h3>
          </div>
          {!me && (
            <button
              type="button"
              onClick={onRequireJoin}
              className="text-xs font-medium text-[#1D3B34] cursor-pointer"
            >
              先填昵称 →
            </button>
          )}
        </div>

        {/* Decluttered Dietary Selector */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#5D6E68]">
              忌口标签（已选 {dietary.length}/16）
            </span>
            <button
              type="button"
              onClick={() => setShowAllDietary((v) => !v)}
              className="text-xs font-medium text-[#182420] cursor-pointer"
            >
              {showAllDietary ? '收起分类' : `展开全部 ${DIETARY_PRESETS.length} 项`}
            </button>
          </div>

          {!showAllDietary ? (
            <div className="flex flex-wrap gap-1.5">
              {Array.from(new Set([...dietary, ...FEATURED_DIETARY])).map((tag) => {
                const active = dietary.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleDiet(tag)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1D3B34] text-white'
                        : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              {DIETARY_GROUPS.map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <div className="text-xs text-[#96A59F]">{group.label}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.tags.map((tag) => {
                      const active = dietary.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleDiet(tag)}
                          className={`px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1D3B34] text-white'
                              : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {dietary.some((t) => !DIETARY_PRESETS.includes(t)) && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {dietary
                    .filter((t) => !DIETARY_PRESETS.includes(t))
                    .map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleDiet(tag)}
                        className="px-2.5 py-1.5 rounded-full text-xs font-medium bg-[#1D3B34] text-white cursor-pointer"
                      >
                        {tag} ×
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2 pt-0.5">
            <input
              value={customDiet}
              onChange={(e) => setCustomDiet(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustomDiet();
                }
              }}
              maxLength={20}
              placeholder="其他忌口或过敏原（如：芒果）"
              className="flex-1 h-10 px-3.5 rounded-full bg-[#F1F4F0] text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
            />
            <button
              type="button"
              onClick={addCustomDiet}
              className="px-4 h-10 rounded-full bg-[#E9EEE8] text-xs font-medium text-[#182420] cursor-pointer shrink-0"
            >
              添加
            </button>
          </div>
        </div>

        {/* Wide budget selector (only shown when host enables budget collection) */}
        {enableBudget && (
          <div className="space-y-2">
            <div className="text-xs text-[#5D6E68]">人均预算上限</div>
            <div className="flex flex-wrap gap-1.5">
              {BUDGET_PRESETS.map((bp) => {
                const active = maxBudget === bp.value;
                return (
                  <button
                    key={bp.label}
                    type="button"
                    onClick={() => {
                      setIsDirty(true);
                      setMaxBudget(bp.value);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1D3B34] text-white'
                        : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                    }`}
                  >
                    {bp.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Travel note */}
        <div className="space-y-1.5">
          <label className="block text-xs text-[#5D6E68]">出发地 / 拼车 / 晚到备注</label>
          <input
            value={travelNote}
            onChange={(e) => {
              setIsDirty(true);
              setTravelNote(e.target.value);
            }}
            maxLength={120}
            placeholder="如：南山出发可捎 2 人 / 晚到 15 分钟"
            className="w-full h-10 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="text-xs">
            {saveErr ? (
              <span className="text-[#9A3412]">{saveErr}</span>
            ) : savedMsg ? (
              <span className="text-[#1D3B34]">{savedMsg}</span>
            ) : isDirty ? (
              <span className="text-[#B45309]">有未保存的修改</span>
            ) : null}
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-5 h-10 rounded-full bg-[#1D3B34] text-white text-xs font-medium hover:bg-[#162E28] disabled:opacity-60 cursor-pointer shrink-0"
          >
            {saving ? '保存中…' : '保存偏好'}
          </button>
        </div>
      </section>

      {/* Roster */}
      <section className="surface-card p-4 space-y-2.5">
        <h3 className="text-sm font-semibold text-[#182420] tabular-nums">
          大家的情况（{participants.length}）
        </h3>
        {participants.length === 0 ? (
          <p className="text-xs text-[#5D6E68]">先把链接甩到微信群摇人吧～</p>
        ) : (
          <div className="divide-y divide-[#E3E8E1]">
            {participants.map((p) => (
              <div key={p.id} className="py-2.5 flex items-start justify-between gap-2.5 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AvatarBadge name={p.name} size={28} />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[#182420]">{p.name}</span>
                      {p.hasPin && <AppIcon name="lock" size={11} color="#96A59F" />}
                      {enableBudget && p.maxBudget !== null && (
                        <span className="tabular-nums px-1.5 py-0.5 rounded-full bg-[#E9EEE8] text-[#5D6E68]">
                          ≤¥{p.maxBudget}
                        </span>
                      )}
                      {p.dietary.map((t) => (
                        <span key={t} className="px-1.5 py-0.5 rounded-full bg-[#E9F0EC] text-[#1D3B34]">
                          {t}
                        </span>
                      ))}
                    </div>
                    {p.travelNote && <div className="text-[#5D6E68]">{p.travelNote}</div>}
                  </div>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    p.hasSubmitted
                      ? 'bg-[#E9F0EC] text-[#1D3B34]'
                      : 'bg-[#E9EEE8] text-[#96A59F]'
                  }`}
                >
                  {p.hasSubmitted ? '已填' : '未填'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Comments board with relative timestamps & 2-tap delete */}
      <section className="surface-card p-4 space-y-3">
        <div className="flex items-center gap-1.5">
          <AppIcon name="comment" size={16} color="#1D3B34" />
          <h3 className="text-sm font-semibold text-[#182420] tabular-nums">
            群友留言（{comments.length}）
          </h3>
        </div>

        {comments.length === 0 ? (
          <p className="text-xs text-[#5D6E68] py-2">还没有留言，来提醒一句「谁带 UNO」吧</p>
        ) : (
          <div className="space-y-2">
            {comments.map((c) => {
              const canDel = isHost || (me && me.id === c.participantId);
              return (
                <div
                  key={c.id}
                  className="p-3 rounded-[12px] bg-[#F1F4F0] flex items-start justify-between gap-2.5"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AvatarBadge name={c.authorName} size={24} />
                    <div className="min-w-0 space-y-0.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#182420]">{c.authorName}</span>
                        <span className="text-[11px] text-[#96A59F] tabular-nums">
                          {formatRelativeTime(c.createdAt)}
                        </span>
                      </div>
                      <p className="text-[#2D3E38] leading-relaxed break-words">{c.content}</p>
                    </div>
                  </div>
                  {canDel && (
                    confirmDelComment === c.id ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteComment(c.id);
                          setConfirmDelComment(null);
                        }}
                        className="px-2 py-0.5 rounded-full bg-[#9A3412] text-white text-[11px] shrink-0 cursor-pointer"
                      >
                        删?
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label="删除留言"
                        onClick={() => {
                          setConfirmDelComment(c.id);
                          setTimeout(
                            () => setConfirmDelComment((cur) => (cur === c.id ? null : cur)),
                            2500
                          );
                        }}
                        className="p-1 text-[#96A59F] hover:text-[#9A3412] shrink-0 cursor-pointer"
                      >
                        <AppIcon name="trash" size={13} />
                      </button>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}

        <form onSubmit={handlePostComment} className="space-y-1.5">
          <div className="flex gap-2">
            <input
              value={commentText}
              onChange={(e) => {
                setCommentText(e.target.value);
                setCommentErr('');
              }}
              maxLength={280}
              placeholder="说点什么，比如：谁带 UNO？"
              className="flex-1 h-10 px-3.5 rounded-full bg-[#F1F4F0] text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
            />
            <button
              type="submit"
              disabled={posting}
              className="px-4 h-10 rounded-full bg-[#1D3B34] text-white text-xs font-medium disabled:opacity-60 cursor-pointer shrink-0"
            >
              发送
            </button>
          </div>
          {commentErr && <p className="text-xs text-[#9A3412] px-1">{commentErr}</p>}
        </form>
      </section>
    </div>
  );
};
