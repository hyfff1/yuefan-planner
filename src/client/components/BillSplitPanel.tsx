import React, { useEffect, useMemo, useState } from 'react';
import {
  buildBillSummaryText,
  computeMultiCurrencyBillSplit,
  formatCents,
  formatTotalsLabel,
  parseYuanToCents,
} from '../../shared/billSplit.ts';
import type { CurrencyCode, EventRoomResponse } from '../../shared/types.ts';
import { copyToClipboard } from '../api.ts';
import { AppIcon } from './Icons.tsx';

interface BillSplitPanelProps {
  room: EventRoomResponse;
  onAddExpense: (payload: {
    title: string;
    amountCents: number;
    currency: CurrencyCode;
    paidByParticipantId: string;
    splitParticipantIds: string[];
  }) => Promise<void>;
  onDeleteExpense: (expenseId: string) => Promise<void>;
  onToggleSettlement: (transferKey: string, settled: boolean) => Promise<void>;
  onRequireJoin: () => void;
  onFlashToast: (msg: string) => void;
}

export const BillSplitPanel: React.FC<BillSplitPanelProps> = ({
  room,
  onAddExpense,
  onDeleteExpense,
  onToggleSettlement,
  onRequireJoin,
  onFlashToast,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('CNY');
  const [paidById, setPaidById] = useState('');
  const [splitIds, setSplitIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [busyTransferKey, setBusyTransferKey] = useState<string | null>(null);

  const settledSet = useMemo(
    () => new Set(room.settledTransferKeys),
    [room.settledTransferKeys]
  );

  const splitResult = useMemo(
    () => computeMultiCurrencyBillSplit(room.expenses, room.participants),
    [room.expenses, room.participants]
  );

  const namesById = useMemo(
    () => new Map(room.participants.map((p) => [p.id, p.name])),
    [room.participants]
  );

  useEffect(() => {
    if (!showAdd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdd(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAdd]);

  const openAddModal = () => {
    if (!room.me) {
      onRequireJoin();
      return;
    }
    setTitle('');
    setAmountInput('');
    setCurrency('CNY');
    setPaidById(room.me.id);
    setSplitIds(room.participants.map((p) => p.id));
    setFormError('');
    setShowAdd(true);
  };

  const toggleSplitId = (id: string) => {
    setSplitIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError('请输入消费项目');
      return;
    }
    const cents = parseYuanToCents(amountInput);
    if (!cents) {
      setFormError('请输入有效金额（最多两位小数）');
      return;
    }
    if (!paidById) {
      setFormError('请选择谁付的钱');
      return;
    }
    if (splitIds.length === 0) {
      setFormError('请至少选择 1 位分摊成员');
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      await onAddExpense({
        title: cleanTitle,
        amountCents: cents,
        currency,
        paidByParticipantId: paidById,
        splitParticipantIds: splitIds,
      });
      setShowAdd(false);
      onFlashToast('已记入账单');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const totalLabel = formatTotalsLabel(splitResult.totalsByCurrency);

  return (
    <div className="space-y-3.5 pb-4">
      {/* Summary Card */}
      <section className="surface-card p-4 space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-[#5D6E68]">总花费</div>
            <div className="text-2xl font-bold text-[#182420] tabular-nums mt-0.5 break-words">
              {totalLabel}
            </div>
          </div>
          <span className="text-xs text-[#96A59F] tabular-nums shrink-0">
            共 {room.expenses.length} 笔
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openAddModal}
            className="flex-1 h-10 rounded-full bg-[#1D3B34] text-white text-xs font-medium inline-flex items-center justify-center gap-1 hover:bg-[#162E28] cursor-pointer"
          >
            <AppIcon name="plus" size={14} color="#FFFFFF" />
            记一笔
          </button>
          <button
            type="button"
            disabled={room.expenses.length === 0}
            onClick={async () => {
              const text = buildBillSummaryText(
                room.event.title,
                room.expenses,
                splitResult.transfers,
                settledSet,
                room.participants
              );
              const ok = await copyToClipboard(text);
              onFlashToast(ok ? '已复制收款明细' : '复制失败，请手动复制');
            }}
            className="flex-1 h-10 rounded-full bg-[#E9EEE8] text-[#182420] text-xs font-medium inline-flex items-center justify-center gap-1 hover:bg-[#DCE4DB] disabled:opacity-45 cursor-pointer"
          >
            <AppIcon name="copy" size={13} color="#1D3B34" />
            复制收款明细
          </button>
        </div>
      </section>

      {/* Settlement Transfers */}
      <section className="surface-card p-4 space-y-2.5">
        <h3 className="text-sm font-semibold text-[#182420]">结算方案</h3>
        {room.expenses.length === 0 ? (
          <p className="text-xs text-[#5D6E68] leading-relaxed">
            聚完餐或买单后点「记一笔」，自动按本局成员算清每人该转多少钱。
          </p>
        ) : splitResult.transfers.length === 0 ? (
          <p className="text-xs text-[#1D3B34]">账目已平，无需互相转账。</p>
        ) : (
          <div className="space-y-2">
            {splitResult.transfers.map((t) => {
              const settled = settledSet.has(t.key);
              const busy = busyTransferKey === t.key;
              return (
                <div
                  key={t.key}
                  className={`px-3 py-2.5 rounded-[12px] flex items-center justify-between gap-2 transition-opacity ${
                    settled ? 'bg-[#F1F4F0] opacity-60' : 'bg-[#F3EDE2]'
                  }`}
                >
                  <div
                    className={`text-xs font-medium min-w-0 truncate ${
                      settled ? 'line-through text-[#5D6E68]' : 'text-[#182420]'
                    }`}
                  >
                    <span>{t.fromName}</span>
                    <span className="text-[#96A59F] mx-1">→</span>
                    <span>{t.toName}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-sm font-bold tabular-nums ${
                        settled ? 'line-through text-[#5D6E68]' : 'text-[#1D3B34]'
                      }`}
                    >
                      {formatCents(t.amountCents, t.currency)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (!room.me && !room.isHost) {
                          onRequireJoin();
                          return;
                        }
                        setBusyTransferKey(t.key);
                        try {
                          await onToggleSettlement(t.key, !settled);
                        } catch (err) {
                          onFlashToast(err instanceof Error ? err.message : '操作失败');
                        } finally {
                          setBusyTransferKey(null);
                        }
                      }}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
                        settled
                          ? 'bg-[#1D3B34] text-white'
                          : 'bg-white border border-[#E3E8E1] text-[#5D6E68]'
                      }`}
                    >
                      {settled ? '已结清' : '标结清'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Expense List */}
      {room.expenses.length > 0 && (
        <section className="surface-card p-4 space-y-2">
          <h3 className="text-sm font-semibold text-[#182420]">消费记录</h3>
          <div className="divide-y divide-[#E3E8E1]">
            {room.expenses.map((exp) => {
              const cur: CurrencyCode = exp.currency === 'HKD' ? 'HKD' : 'CNY';
              const validSplits = exp.splitParticipantIds.filter((id) => namesById.has(id));
              const allIn =
                validSplits.length === room.participants.length && room.participants.length > 0;
              const perPersonCents =
                validSplits.length > 0 ? Math.round(exp.amountCents / validSplits.length) : 0;
              const canDelete =
                room.isHost || (room.me !== null && exp.createdByParticipantId === room.me.id);

              return (
                <div
                  key={exp.id}
                  className="py-2.5 first:pt-1 last:pb-0.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-medium text-[#182420] truncate">
                        {exp.title}
                      </span>
                      {cur === 'HKD' && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#E9F0EC] text-[#1D3B34] text-[10px] font-semibold shrink-0">
                          HKD
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#5D6E68] leading-relaxed">
                      <span>{exp.paidByName} 垫付</span>
                      <span className="mx-1">·</span>
                      <span className="tabular-nums">
                        {allIn
                          ? `全员 ${validSplits.length} 人（约 ${formatCents(perPersonCents, cur)}/人）`
                          : `${validSplits.map((id) => namesById.get(id)).join('、')} 分摊`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-semibold text-[#182420] tabular-nums">
                      {formatCents(exp.amountCents, cur)}
                    </span>
                    {canDelete &&
                      (confirmDelId === exp.id ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteExpense(exp.id);
                            setConfirmDelId(null);
                            onFlashToast('已删除该笔账单');
                          }}
                          className="px-2 py-0.5 rounded-full bg-[#9A3412] text-white text-[11px] font-medium cursor-pointer"
                        >
                          确认删
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label="删除账单"
                          onClick={() => {
                            setConfirmDelId(exp.id);
                            setTimeout(
                              () => setConfirmDelId((curId) => (curId === exp.id ? null : curId)),
                              2500
                            );
                          }}
                          className="p-1 text-[#96A59F] hover:text-[#9A3412] cursor-pointer"
                        >
                          <AppIcon name="trash" size={13} />
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Add Expense Modal */}
      {showAdd && (
        <div
          className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleAddSubmit}
            onClick={(e) => e.stopPropagation()}
            className="modal-panel w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#182420]">记一笔账单</h3>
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
                  消费项目 <span className="text-[#9A3412]">*</span>
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={60}
                  placeholder="如：火锅 / 桌游 / 酒水"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm text-[#182420] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-[#5D6E68]">
                    金额（{currency === 'HKD' ? '港币 HK$' : '人民币 ¥'}）{' '}
                    <span className="text-[#9A3412]">*</span>
                  </label>
                  <div className="inline-flex p-0.5 rounded-full bg-[#E9EEE8]">
                    <button
                      type="button"
                      onClick={() => setCurrency('CNY')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-all ${
                        currency === 'CNY'
                          ? 'bg-white text-[#182420] shadow-xs'
                          : 'text-[#5D6E68]'
                      }`}
                    >
                      人民币 ¥
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurrency('HKD')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-all ${
                        currency === 'HKD'
                          ? 'bg-white text-[#182420] shadow-xs'
                          : 'text-[#5D6E68]'
                      }`}
                    >
                      港币 HK$
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder={currency === 'HKD' ? '例如：420.5' : '例如：386.5'}
                  className="w-full h-11 px-3.5 rounded-[12px] bg-[#F1F4F0] text-base sm:text-sm tabular-nums text-[#182420] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#5D6E68]">谁付的钱</label>
                <div className="flex flex-wrap gap-1.5">
                  {room.participants.map((p) => {
                    const active = paidById === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPaidById(p.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#1D3B34] text-white'
                            : 'bg-[#E9EEE8] text-[#5D6E68] hover:text-[#182420]'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#5D6E68]">
                    谁一起摊（已选 {splitIds.length}/{room.participants.length}）
                  </span>
                  <button
                    type="button"
                    onClick={() => setSplitIds(room.participants.map((p) => p.id))}
                    className="text-[#1D3B34] font-medium cursor-pointer hover:underline"
                  >
                    全选
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {room.participants.map((p) => {
                    const checked = splitIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleSplitId(p.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#E9F0EC] text-[#1D3B34] ring-1 ring-[#1D3B34]/35'
                            : 'bg-[#F1F4F0] text-[#96A59F]'
                        }`}
                      >
                        {checked ? '✓ ' : ''}
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {formError && <p className="text-xs text-[#9A3412]">{formError}</p>}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? '保存中…' : '保存账单'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
