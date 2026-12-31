import React, { useMemo, useState } from 'react';
import type { ParticipantPublic } from '../../shared/types.ts';
import {
  buildOrderReminder,
  buildOrderReminderText,
  formatAvoidLine,
  NO_DIETARY_TAG,
} from '../../shared/dietary.ts';
import { copyToClipboard } from '../api.ts';
import { AppIcon } from './Icons.tsx';
import { AvatarBadge } from './MorandiAvatars.tsx';

interface OrderReminderCardProps {
  eventTitle: string;
  participants: ParticipantPublic[];
  /** 定局的餐厅，或当前领先的餐厅；是火锅时提醒会写鸳鸯锅 */
  foodTitle: string;
  budgetLimit: number | null;
  onFlashToast: (msg: string) => void;
}

const Row: React.FC<{ label: string; danger?: boolean; children: React.ReactNode }> = ({
  label,
  danger = false,
  children,
}) => (
  <div className="flex items-start gap-3 text-xs leading-relaxed">
    <span
      className={`w-[62px] shrink-0 font-semibold ${danger ? 'text-[#9A3412]' : 'text-[#5D6E68]'}`}
    >
      {label}
    </span>
    <div className="min-w-0 flex-1 text-[#182420]">{children}</div>
  </div>
);

export const OrderReminderCard: React.FC<OrderReminderCardProps> = ({
  eventTitle,
  participants,
  foodTitle,
  budgetLimit,
  onFlashToast,
}) => {
  const [copied, setCopied] = useState(false);
  const reminder = useMemo(
    () => buildOrderReminder(participants, foodTitle),
    [participants, foodTitle]
  );
  const anyFilled = participants.some((p) => p.dietaryFilled);

  const handleCopy = async () => {
    const ok = await copyToClipboard(buildOrderReminderText(eventTitle, reminder));
    onFlashToast(ok ? '已复制，可以发到群里或发给餐厅' : '复制失败，请手动复制');
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <section className="surface-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <AppIcon name="diet" size={16} color="#1D3B34" />
          <h3 className="text-sm font-semibold text-[#182420]">点菜提醒</h3>
        </div>
        {anyFilled && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-8 px-3 rounded-full bg-[#1D3B34] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#162E28] shrink-0"
          >
            <AppIcon name={copied ? 'check' : 'copy'} size={13} color="#FFFFFF" />
            {copied ? '已复制' : '复制'}
          </button>
        )}
      </div>

      <p className="p-3 rounded-[12px] bg-[#F1F4F0] text-[15px] font-bold leading-relaxed text-[#182420]">
        {reminder.headline}
      </p>

      <div className="space-y-2.5">
        {anyFilled && (
          <>
            <Row label="绝对不能碰" danger={reminder.must.length > 0}>
              {reminder.must.length === 0 ? (
                <span className="text-[#5D6E68]">没人填过敏或素食</span>
              ) : (
                reminder.must.map((m) => (
                  <div key={m.label}>
                    <span className="font-semibold">{m.label}</span>
                    <span className="text-[#5D6E68]">：{m.names.join('、')}</span>
                  </div>
                ))
              )}
            </Row>
            <Row label="尽量避开">
              {reminder.avoid.length === 0 ? (
                <span className="text-[#5D6E68]">没有</span>
              ) : (
                reminder.avoid.map((a) => (
                  <div key={a.label} className="tabular-nums">
                    {formatAvoidLine(a)}
                  </div>
                ))
              )}
            </Row>
          </>
        )}
        <Row label="还没填">
          <span className={reminder.missing.length > 0 ? 'text-[#B45309]' : 'text-[#5D6E68]'}>
            {participants.length === 0
              ? '还没有人加入'
              : reminder.missing.length > 0
                ? reminder.missing.join('、')
                : '都填了'}
          </span>
        </Row>
        {budgetLimit !== null && (
          <Row label="预算上限">
            <span className="tabular-nums">≤ ¥{budgetLimit}/人</span>
          </Row>
        )}
      </div>

      {participants.length > 0 && (
        <div className="pt-3 border-t border-[#E3E8E1] space-y-2">
          <div className="text-xs text-[#96A59F]">每个人的忌口</div>
          {participants.map((p) => (
            <div key={p.id} className="flex items-start gap-2 text-xs">
              <AvatarBadge name={p.name} size={20} />
              <span className="w-16 shrink-0 truncate font-semibold leading-5 text-[#182420]">
                {p.name}
              </span>
              <span
                className={`min-w-0 flex-1 leading-5 ${
                  p.dietaryFilled ? 'text-[#5D6E68]' : 'text-[#B45309]'
                }`}
              >
                {!p.dietaryFilled
                  ? '未填'
                  : p.dietary.length > 0
                    ? p.dietary.join('、')
                    : NO_DIETARY_TAG}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
