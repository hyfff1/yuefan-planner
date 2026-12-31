import React, { useEffect, useRef, useState } from 'react';
import { DIETARY_GROUPS, DIETARY_PRESETS, type ParticipantPublic } from '../../shared/types.ts';
import { MAX_DIETARY_TAGS, NO_DIETARY_TAG, toggleDietaryTag } from '../../shared/dietary.ts';
import { AppIcon } from './Icons.tsx';
import { StepFooter } from './StepFooter.tsx';

interface DietaryStepPanelProps {
  me: ParticipantPublic | null;
  enableBudget: boolean;
  saving: boolean;
  /** 每点一下就存；列表里可能含「没有忌口」标记 */
  onChange: (next: string[]) => void;
  /** 定局后不再带着往下走，就不传 */
  onNext?: () => void;
  onOpenProfile: () => void;
  onRequireJoin: () => void;
}

export const DietaryStepPanel: React.FC<DietaryStepPanelProps> = ({
  me,
  enableBudget,
  saving,
  onChange,
  onNext,
  onOpenProfile,
  onRequireJoin,
}) => {
  const [custom, setCustomState] = useState('');
  const customRef = useRef('');
  const setCustom = (text: string) => {
    customRef.current = text;
    setCustomState(text);
  };
  const [error, setError] = useState('');

  const filled = Boolean(me?.dietaryFilled);
  const tags = me?.dietary ?? [];
  const isNone = filled && tags.length === 0;
  const stored = isNone ? [NO_DIETARY_TAG] : tags;
  const customTags = tags.filter((t) => !DIETARY_PRESETS.includes(t));

  const handleToggle = (tag: string) => {
    if (!me) return onRequireJoin();
    const next = toggleDietaryTag(stored, tag);
    if (next.length > MAX_DIETARY_TAGS) {
      setError(`忌口最多选 ${MAX_DIETARY_TAGS} 项`);
      return;
    }
    setError('');
    onChange(next);
  };

  /** 打了字没点「添加」也算数，切走不会丢。返回 false 表示加不进去。 */
  const commitCustom = (): boolean => {
    const clean = customRef.current.trim();
    if (!clean) return true;
    if (!me) {
      onRequireJoin();
      return false;
    }
    if (!stored.includes(clean)) {
      if (tags.length >= MAX_DIETARY_TAGS) {
        setError(`忌口最多选 ${MAX_DIETARY_TAGS} 项`);
        return false;
      }
      onChange(toggleDietaryTag(stored, clean));
    }
    setCustom('');
    setError('');
    return true;
  };

  const commitOnLeaveRef = useRef<() => void>(() => {});
  useEffect(() => {
    commitOnLeaveRef.current = () => {
      if (me) commitCustom();
    };
  });
  useEffect(() => () => commitOnLeaveRef.current(), []);

  const chipClass = (active: boolean) =>
    `px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
      active ? 'bg-[#1D3B34] text-white' : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
    }`;

  const hasAnswer = filled || custom.trim() !== '';

  return (
    <div className="space-y-3">
      <section className="surface-card p-4 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <AppIcon name="diet" size={16} color="#1D3B34" />
              <h3 className="text-sm font-semibold text-[#182420]">你有什么忌口？</h3>
            </div>
            <span className="text-xs text-[#5D6E68]">
              {saving ? '保存中…' : filled ? '已自动保存' : '还没填'}
            </span>
          </div>
          <p className="text-xs text-[#5D6E68]">点一下就存好，不用再按保存。</p>
        </div>

        <button
          type="button"
          aria-pressed={isNone}
          onClick={() => handleToggle(NO_DIETARY_TAG)}
          className={`w-full h-11 rounded-full text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            isNone
              ? 'bg-[#1D3B34] text-white'
              : 'bg-[#E9F0EC] text-[#1D3B34] hover:bg-[#DCE4DB]'
          }`}
        >
          {isNone && <AppIcon name="check" size={14} color="#FFFFFF" />}
          没有忌口
        </button>

        <div className="space-y-3">
          {DIETARY_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1.5">
              <div className="text-xs text-[#96A59F]">{group.label}</div>
              <div className="flex flex-wrap gap-1.5">
                {group.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={tags.includes(tag)}
                    onClick={() => handleToggle(tag)}
                    className={chipClass(tags.includes(tag))}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs text-[#96A59F]">其他（过敏请写上「过敏」两个字）</div>
          {customTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {customTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => handleToggle(tag)}
                  className={chipClass(true)}
                >
                  {tag} ×
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <input
              value={custom}
              onChange={(e) => {
                setCustom(e.target.value);
                setError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  commitCustom();
                }
              }}
              maxLength={20}
              placeholder="如：芒果过敏"
              className="flex-1 min-w-0 h-10 px-3.5 rounded-full bg-[#F1F4F0] text-base sm:text-sm text-[#182420] placeholder:text-[#96A59F] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => commitCustom()}
              className="px-4 h-10 rounded-full bg-[#E9EEE8] text-xs font-medium text-[#182420] cursor-pointer shrink-0"
            >
              添加
            </button>
          </div>
          {error && !onNext && <p className="text-xs text-[#9A3412] px-1">{error}</p>}
        </div>

        {enableBudget && (
          <button
            type="button"
            onClick={onOpenProfile}
            className="text-xs text-[#5D6E68] hover:text-[#182420] cursor-pointer"
          >
            人均预算在「备注」里填 →
          </button>
        )}
      </section>

      {onNext && (
        <StepFooter
          note={error && <p className="text-xs text-[#9A3412] px-1 mb-2">{error}</p>}
          label={!me ? '先填昵称再填忌口' : hasAnswer ? '填好了，看结果' : '没有忌口，看结果'}
          onClick={() => {
            if (!me) return onRequireJoin();
            if (!commitCustom()) return;
            if (!hasAnswer) onChange([NO_DIETARY_TAG]);
            onNext();
          }}
        />
      )}
    </div>
  );
};
