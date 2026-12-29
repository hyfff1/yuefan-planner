import type { ExpenseItem, ParticipantPublic } from './types.ts';

export interface ParticipantBalance {
  participantId: string;
  name: string;
  paidCents: number;
  owedCents: number;
  netCents: number; // positive = should receive, negative = should pay
}

export interface SettlementTransfer {
  key: string;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amountCents: number;
}

export interface BillSplitResult {
  totalCents: number;
  balances: ParticipantBalance[];
  transfers: SettlementTransfer[];
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const yuan = Math.floor(abs / 100);
  const frac = abs % 100;
  if (frac === 0) return `${sign}¥${yuan}`;
  return `${sign}¥${yuan}.${String(frac).padStart(2, '0')}`;
}

export function parseYuanToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^[¥￥]/, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [intPart, fracPart = ''] = cleaned.split('.');
  const cents = Number(intPart) * 100 + Number(fracPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 100_000_000) return null;
  return cents;
}

export function computeBillSplit(
  expenses: ExpenseItem[],
  participants: ParticipantPublic[]
): BillSplitResult {
  const byId = new Map<string, ParticipantBalance>();
  for (const p of participants) {
    byId.set(p.id, {
      participantId: p.id,
      name: p.name,
      paidCents: 0,
      owedCents: 0,
      netCents: 0,
    });
  }

  let totalCents = 0;

  for (const exp of expenses) {
    if (!Number.isInteger(exp.amountCents) || exp.amountCents <= 0) continue;
    const payer = byId.get(exp.paidByParticipantId);
    const splitIds = Array.from(new Set(exp.splitParticipantIds))
      .filter((id) => byId.has(id))
      .sort();

    if (!payer || splitIds.length === 0) continue;

    totalCents += exp.amountCents;
    payer.paidCents += exp.amountCents;

    const base = Math.floor(exp.amountCents / splitIds.length);
    const rem = exp.amountCents % splitIds.length;
    splitIds.forEach((id, idx) => {
      const target = byId.get(id)!;
      target.owedCents += base + (idx < rem ? 1 : 0);
    });
  }

  const balances = Array.from(byId.values()).map((b) => ({
    ...b,
    netCents: b.paidCents - b.owedCents,
  }));

  const creditors = balances
    .filter((b) => b.netCents > 0)
    .map((b) => ({ id: b.participantId, name: b.name, amount: b.netCents }))
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));

  const debtors = balances
    .filter((b) => b.netCents < 0)
    .map((b) => ({ id: b.participantId, name: b.name, amount: -b.netCents }))
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));

  const transfers: SettlementTransfer[] = [];
  let ci = 0;
  let di = 0;

  while (ci < creditors.length && di < debtors.length) {
    const c = creditors[ci];
    const d = debtors[di];
    const amt = Math.min(c.amount, d.amount);
    if (amt > 0) {
      transfers.push({
        key: `${d.id}->${c.id}:${amt}`,
        fromId: d.id,
        fromName: d.name,
        toId: c.id,
        toName: c.name,
        amountCents: amt,
      });
      c.amount -= amt;
      d.amount -= amt;
    }
    if (c.amount === 0) ci++;
    if (d.amount === 0) di++;
  }

  return { totalCents, balances, transfers };
}

export function buildBillSummaryText(
  eventTitle: string,
  expenses: ExpenseItem[],
  transfers: SettlementTransfer[],
  settledSet: Set<string>,
  participants: ParticipantPublic[]
): string {
  const namesById = new Map(participants.map((p) => [p.id, p.name]));
  const totalCents = expenses.reduce((sum, e) => sum + e.amountCents, 0);
  const lines: string[] = [
    `【${eventTitle} · 账单明细】`,
    `总花费：${formatCents(totalCents)}（共 ${expenses.length} 笔）`,
  ];

  if (expenses.length > 0) {
    lines.push('');
    lines.push('消费记录：');
    for (const e of expenses) {
      const validIds = e.splitParticipantIds.filter((id) => namesById.has(id));
      const allIn = validIds.length === participants.length && participants.length > 0;
      const scope = allIn
        ? `全员 ${validIds.length} 人`
        : `${validIds.map((id) => namesById.get(id)).join('、')}`;
      lines.push(`- ${e.title} ${formatCents(e.amountCents)}（${e.paidByName}付，${scope}）`);
    }
  }

  if (transfers.length > 0) {
    lines.push('');
    lines.push('转账结算：');
    for (const t of transfers) {
      const done = settledSet.has(t.key) ? ' [已结清]' : '';
      lines.push(`- ${t.fromName} → ${t.toName}：${formatCents(t.amountCents)}${done}`);
    }
  } else if (expenses.length > 0) {
    lines.push('');
    lines.push('账目已平，无需转账。');
  }

  return lines.join('\n');
}
