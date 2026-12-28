import QRCode from 'qrcode';
import {
  formatDateMonthDay,
  type DietaryBudgetSummary,
  type FinalizedPlan,
  type ParticipantPublic,
} from '../../shared/types.ts';
import { getInitialChar, getMorandiColor } from '../components/MorandiAvatars.tsx';

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", sans-serif';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawTopRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const lines: string[] = [];
  let line = '';
  for (const ch of text) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines - 1) break;
    } else {
      line = test;
    }
  }
  const consumed = lines.join('').length;
  const remainder = text.slice(consumed);
  if (remainder.length > 0) {
    let last = remainder;
    if (ctx.measureText(last).width > maxWidth) {
      while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
        last = last.slice(0, -1);
      }
      last += '…';
    }
    lines.push(last);
  }
  return lines.length > 0 ? lines : [''];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export interface PosterInput {
  eventTitle: string;
  plan: FinalizedPlan;
  participants: ParticipantPublic[];
  dietarySummary: DietaryBudgetSummary;
  shareUrl: string;
  isFinalized: boolean;
  enableBudget?: boolean;
}

export interface ShareInviteCardInput {
  eventTitle: string;
  description: string;
  dates: string[];
  startHour: number;
  endHour: number;
  foodTitles: string[];
  activityTitles: string[];
  participants: ParticipantPublic[];
  blindMode: boolean;
  shareUrl: string;
}

function formatHourRange(startHour: number, endHour: number): string {
  return `${String(startHour).padStart(2, '0')}:00–${String(endHour).padStart(2, '0')}:00`;
}

function formatDateListLabel(dates: string[], maxItems: number, moreSuffix: (total: number) => string): string {
  if (dates.length === 0) return '待定日期';
  const labels = dates.slice(0, maxItems).map((d) => formatDateMonthDay(d));
  return dates.length > maxItems ? `${labels.join(' · ')} ${moreSuffix(dates.length)}` : labels.join(' · ');
}

function formatOptionSummary(titles: string[], maxItems = 6): string {
  if (titles.length === 0) return '欢迎进房自由提名';
  const shown = titles.slice(0, maxItems).join(' · ');
  return titles.length > maxItems ? `${shown} 等 ${titles.length} 项` : shown;
}

/**
 * Generates Scheme 3 — Editorial Sage Pre-Finalization Share Invitation Card (松林青瓷邀约卡)
 * Shows dates, time window, food/activity candidates, attendees, and a large WeChat-friendly QR code.
 */
export async function generateShareInviteCard(input: ShareInviteCardInput): Promise<string> {
  const W = 1080;
  const outerPad = 60;
  const cardX = outerPad;
  const cardY = outerPad;
  const cardW = W - outerPad * 2;
  const padX = cardX + 68;
  const innerW = cardW - 136;

  const mCanvas = document.createElement('canvas');
  const mCtx = mCanvas.getContext('2d');
  if (!mCtx) throw new Error('无法创建画布');

  mCtx.font = `700 54px ${FONT_STACK}`;
  const titleLines = wrapText(mCtx, input.eventTitle, innerW, 2);

  const timeRangeLabel = formatHourRange(input.startHour, input.endHour);
  const headerDatePreview = formatDateListLabel(input.dates, 3, (n) => `等${n}天`);
  const candidateDateLabel = formatDateListLabel(input.dates, 4, (n) => `等共 ${n} 天`);

  const rows: { label: string; value: string; bold?: boolean }[] = [
    { label: '候选日期', value: candidateDateLabel, bold: true },
    { label: '时间段', value: timeRangeLabel, bold: true },
    { label: '吃什么', value: formatOptionSummary(input.foodTitles, 6) },
    { label: '玩什么', value: formatOptionSummary(input.activityTitles, 6) },
  ];
  if (input.description.trim()) {
    rows.push({ label: '补充', value: input.description.trim() });
  }
  if (input.blindMode) {
    rows.push({ label: '规则', value: '盲投模式 · 提交后解锁他人选择，防从众' });
  }

  mCtx.font = `500 29px ${FONT_STACK}`;
  const valueOffsetX = 166;
  const wrappedRows = rows.map((r) => ({
    ...r,
    lines: wrapText(mCtx, r.value, innerW - valueOffsetX - 36, 2),
  }));
  const infoBoxH =
    60 + wrappedRows.reduce((acc, r) => acc + r.lines.length * 42 + 24, 0) - 8;

  mCtx.font = `500 26px ${FONT_STACK}`;
  const pillNames =
    input.participants.length > 0 ? input.participants.map((p) => p.name) : ['等待第一位好友加入'];
  let pillRows = 1;
  let px = 0;
  for (const name of pillNames) {
    const pw = mCtx.measureText(name).width + 78;
    if (px > 0 && px + pw > innerW) {
      pillRows++;
      px = pw + 14;
    } else {
      px += pw + 14;
    }
  }
  const pillsH = 44 + pillRows * 68;

  const headerH = 148 + titleLines.length * 68 + 64;
  const footerH = 284;
  const cardH = headerH + 46 + infoBoxH + 48 + pillsH + 48 + footerH;
  const H = Math.max(1220, outerPad * 2 + cardH);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');

  // Outer porcelain sage canvas
  ctx.fillStyle = '#F4F6F3';
  ctx.fillRect(0, 0, W, H);

  // Elevated pure white card
  ctx.save();
  ctx.shadowColor = 'rgba(29, 59, 52, 0.09)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 18;
  drawRoundedRect(ctx, cardX, cardY, cardW, H - outerPad * 2, 44);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, H - outerPad * 2, 44);
  ctx.strokeStyle = '#E3E8E1';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Deep Pine header block (#1D3B34)
  drawTopRoundedRect(ctx, cardX, cardY, cardW, headerH, 44);
  ctx.fillStyle = '#1D3B34';
  ctx.fill();

  const statusText =
    input.participants.length > 0
      ? `邀约投票中 · 已有 ${input.participants.length} 人加入`
      : '邀约投票中 · 等你来选时间';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.font = `500 26px ${FONT_STACK}`;
  ctx.fillText(statusText, padX, cardY + 76);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.fillText('随便吧 · 邀请卡', cardX + cardW - 68, cardY + 76);
  ctx.textAlign = 'left';

  let ty = cardY + 150;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 54px ${FONT_STACK}`;
  for (const tl of titleLines) {
    ctx.fillText(tl, padX, ty);
    ty += 68;
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.font = `500 28px ${FONT_STACK}`;
  const subtitleLines = wrapText(ctx, `${headerDatePreview}  ${timeRangeLabel}`, innerW, 1);
  ctx.fillText(subtitleLines[0], padX, ty + 8);

  // Warm sand summary block (#F3EDE2)
  let y = cardY + headerH + 46;
  drawRoundedRect(ctx, padX, y, innerW, infoBoxH, 28);
  ctx.fillStyle = '#F3EDE2';
  ctx.fill();

  let iy = y + 50;
  for (const r of wrappedRows) {
    ctx.fillStyle = '#5D6E68';
    ctx.font = `500 26px ${FONT_STACK}`;
    ctx.fillText(r.label, padX + 38, iy);

    ctx.fillStyle = '#182420';
    ctx.font = `${r.bold ? 600 : 500} 29px ${FONT_STACK}`;
    for (const line of r.lines) {
      ctx.fillText(line, padX + valueOffsetX, iy);
      iy += 42;
    }
    iy += 24;
  }

  y += infoBoxH + 48;

  // Soft sage attendee pills (#E9F0EC)
  ctx.fillStyle = '#5D6E68';
  ctx.font = `600 26px ${FONT_STACK}`;
  ctx.fillText(
    input.participants.length > 0 ? `已入局伙伴（${input.participants.length} 人）` : '已入局伙伴',
    padX,
    y
  );
  y += 34;

  let cx = padX;
  let cy = y;
  ctx.font = `500 26px ${FONT_STACK}`;
  for (const name of pillNames) {
    const pw = mCtx.measureText(name).width + 78;
    if (cx > padX && cx + pw > padX + innerW) {
      cx = padX;
      cy += 68;
    }
    drawRoundedRect(ctx, cx, cy, pw, 52, 26);
    ctx.fillStyle = '#E9F0EC';
    ctx.fill();

    const mc = getMorandiColor(name);
    ctx.beginPath();
    ctx.arc(cx + 27, cy + 26, 17, 0, Math.PI * 2);
    ctx.fillStyle = mc.bg;
    ctx.fill();
    ctx.fillStyle = mc.fg;
    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText(getInitialChar(name), cx + 27, cy + 27);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#1D3B34';
    ctx.font = `500 26px ${FONT_STACK}`;
    ctx.fillText(name, cx + 54, cy + 27);
    cx += pw + 14;
  }

  // WeChat Fast-Open Footer
  const footerTop = cardY + (H - outerPad * 2) - footerH + 14;
  ctx.strokeStyle = '#E3E8E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerTop);
  ctx.lineTo(padX + innerW, footerTop);
  ctx.stroke();

  ctx.fillStyle = '#182420';
  ctx.font = `600 32px ${FONT_STACK}`;
  ctx.fillText('微信长按识别二维码', padX, footerTop + 76);
  ctx.fillStyle = '#5D6E68';
  ctx.font = `400 25px ${FONT_STACK}`;
  ctx.fillText('免注册 1 秒进房选时间、投吃喝玩乐', padX, footerTop + 126);
  ctx.font = `400 24px ${FONT_STACK}`;
  ctx.fillText('也可直接点击微信群里的蓝色链接打开', padX, footerTop + 170);
  ctx.fillStyle = '#1D3B34';
  ctx.font = `500 24px ${FONT_STACK}`;
  ctx.fillText('随便吧 · 专治“我都随便”', padX, footerTop + 216);

  const qrDataUrl = await QRCode.toDataURL(input.shareUrl, {
    width: 420,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#1D3B34', light: '#FFFFFF' },
  });
  const qrImg = await loadImage(qrDataUrl);
  const qrSize = 200;
  const qrX = cardX + cardW - 68 - qrSize;
  const qrY = footerTop + 34;
  drawRoundedRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E3E8E1';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

  return canvas.toDataURL('image/png');
}

/**
 * Generates Scheme 3 — Editorial Sage Porcelain Invitation Card (松林青瓷邀请卡)
 * Deep pine header (#1D3B34) + warm sand info block (#F3EDE2) + sage pills (#E9F0EC)
 * with dynamic content-aware height so large groups never overlap the footer.
 */
export async function generateInvitationPoster(input: PosterInput): Promise<string> {
  const W = 1080;
  const outerPad = 60;
  const cardX = outerPad;
  const cardY = outerPad;
  const cardW = W - outerPad * 2;
  const padX = cardX + 68;
  const innerW = cardW - 136;

  const mCanvas = document.createElement('canvas');
  const mCtx = mCanvas.getContext('2d');
  if (!mCtx) throw new Error('无法创建画布');

  mCtx.font = `700 54px ${FONT_STACK}`;
  const titleLines = wrapText(mCtx, input.eventTitle, innerW, 2);

  const foodLabel = input.plan.foodTitle
    ? input.plan.foodPrice
      ? `${input.plan.foodTitle} · ¥${input.plan.foodPrice}/人`
      : input.plan.foodTitle
    : '待定 / 群里再敲定';
  const rows: { label: string; value: string; bold?: boolean }[] = [
    { label: '时间', value: `${input.plan.dateLabel}  ${input.plan.timeRange}`, bold: true },
    { label: '晚餐', value: foodLabel, bold: true },
  ];
  if (input.plan.activityTitle) rows.push({ label: '玩法', value: input.plan.activityTitle });
  if (input.plan.location) rows.push({ label: '地点', value: input.plan.location });
  if (input.dietarySummary.tags.length > 0) {
    rows.push({
      label: '忌口',
      value: input.dietarySummary.tags
        .slice(0, 5)
        .map((t) => `${t.tag}(${t.count})`)
        .join(' · '),
    });
  }
  if (input.enableBudget && input.dietarySummary.minBudget !== null) {
    rows.push({ label: '预算', value: `建议 ≤ ¥${input.dietarySummary.minBudget}/人` });
  }

  mCtx.font = `500 30px ${FONT_STACK}`;
  const wrappedRows = rows.map((r) => ({
    ...r,
    lines: wrapText(mCtx, r.value, innerW - 180, 2),
  }));
  const infoBoxH =
    60 + wrappedRows.reduce((acc, r) => acc + r.lines.length * 42 + 24, 0) - 8;

  mCtx.font = `500 26px ${FONT_STACK}`;
  const pillNames =
    input.participants.length > 0 ? input.participants.map((p) => p.name) : ['等待好友加入'];
  let pillRows = 1;
  let px = 0;
  for (const name of pillNames) {
    const pw = mCtx.measureText(name).width + 78;
    if (px > 0 && px + pw > innerW) {
      pillRows++;
      px = pw + 14;
    } else {
      px += pw + 14;
    }
  }
  const pillsH = 44 + pillRows * 68;

  const travelNotes = input.participants
    .filter((p) => p.travelNote.trim())
    .map((p) => `${p.name}：${p.travelNote.trim()}`);
  const reminderLines: string[] = [];
  mCtx.font = `400 26px ${FONT_STACK}`;
  if (input.plan.notes.trim()) {
    reminderLines.push(...wrapText(mCtx, `补充：${input.plan.notes.trim()}`, innerW - 64, 3));
  }
  if (travelNotes.length > 0) {
    reminderLines.push(...wrapText(mCtx, `出行：${travelNotes.join(' / ')}`, innerW - 64, 4));
  }
  const reminderH = reminderLines.length > 0 ? 78 + reminderLines.length * 40 : 0;

  const headerH = 148 + titleLines.length * 68 + 64;
  const footerH = 284;
  const cardH =
    headerH +
    46 +
    infoBoxH +
    48 +
    pillsH +
    (reminderH > 0 ? 34 + reminderH : 0) +
    44 +
    footerH;
  const H = Math.max(1260, outerPad * 2 + cardH);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');

  // Outer porcelain sage canvas
  ctx.fillStyle = '#F4F6F3';
  ctx.fillRect(0, 0, W, H);

  // Elevated pure white card
  ctx.save();
  ctx.shadowColor = 'rgba(29, 59, 52, 0.09)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 18;
  drawRoundedRect(ctx, cardX, cardY, cardW, H - outerPad * 2, 44);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, H - outerPad * 2, 44);
  ctx.strokeStyle = '#E3E8E1';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Deep Pine header block (#1D3B34)
  drawTopRoundedRect(ctx, cardX, cardY, cardW, headerH, 44);
  ctx.fillStyle = '#1D3B34';
  ctx.fill();

  const statusText = input.isFinalized
    ? `已确认 · ${input.participants.length} 人同行`
    : `投票中 · 已有 ${input.participants.length} 人参与`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.font = `500 26px ${FONT_STACK}`;
  ctx.fillText(statusText, padX, cardY + 76);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.fillText('随便吧 · 确认卡', cardX + cardW - 68, cardY + 76);
  ctx.textAlign = 'left';

  let ty = cardY + 150;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 54px ${FONT_STACK}`;
  for (const tl of titleLines) {
    ctx.fillText(tl, padX, ty);
    ty += 68;
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.font = `500 28px ${FONT_STACK}`;
  ctx.fillText(`${input.plan.dateLabel}  ${input.plan.timeRange}`, padX, ty + 8);

  // Warm sand highlight info block (#F3EDE2)
  let y = cardY + headerH + 46;
  drawRoundedRect(ctx, padX, y, innerW, infoBoxH, 28);
  ctx.fillStyle = '#F3EDE2';
  ctx.fill();

  let iy = y + 50;
  for (const r of wrappedRows) {
    ctx.fillStyle = '#5D6E68';
    ctx.font = `500 28px ${FONT_STACK}`;
    ctx.fillText(r.label, padX + 42, iy);

    ctx.fillStyle = '#182420';
    ctx.font = `${r.bold ? 600 : 500} 30px ${FONT_STACK}`;
    for (const line of r.lines) {
      ctx.fillText(line, padX + 148, iy);
      iy += 42;
    }
    iy += 24;
  }

  y += infoBoxH + 48;

  // Soft sage attendee pills (#E9F0EC)
  ctx.fillStyle = '#5D6E68';
  ctx.font = `600 26px ${FONT_STACK}`;
  ctx.fillText(`同行伙伴（${input.participants.length} 人）`, padX, y);
  y += 34;

  let cx = padX;
  let cy = y;
  ctx.font = `500 26px ${FONT_STACK}`;
  for (const name of pillNames) {
    const pw = ctx.measureText(name).width + 78;
    if (cx > padX && cx + pw > padX + innerW) {
      cx = padX;
      cy += 68;
    }
    drawRoundedRect(ctx, cx, cy, pw, 52, 26);
    ctx.fillStyle = '#E9F0EC';
    ctx.fill();

    const mc = getMorandiColor(name);
    ctx.beginPath();
    ctx.arc(cx + 27, cy + 26, 17, 0, Math.PI * 2);
    ctx.fillStyle = mc.bg;
    ctx.fill();
    ctx.fillStyle = mc.fg;
    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText(getInitialChar(name), cx + 27, cy + 27);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#1D3B34';
    ctx.font = `500 26px ${FONT_STACK}`;
    ctx.fillText(name, cx + 54, cy + 27);
    cx += pw + 14;
  }

  y = cy + 68;

  if (reminderLines.length > 0) {
    y += 28;
    drawRoundedRect(ctx, padX, y, innerW, reminderH, 24);
    ctx.fillStyle = '#F4F6F3';
    ctx.fill();
    ctx.fillStyle = '#1D3B34';
    ctx.font = `600 24px ${FONT_STACK}`;
    ctx.fillText('出行与备注', padX + 32, y + 40);
    ctx.fillStyle = '#5D6E68';
    ctx.font = `400 26px ${FONT_STACK}`;
    let ry = y + 84;
    for (const rl of reminderLines) {
      ctx.fillText(rl, padX + 32, ry);
      ry += 40;
    }
  }

  // Footer
  const footerTop = cardY + (H - outerPad * 2) - footerH + 16;
  ctx.strokeStyle = '#E3E8E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerTop);
  ctx.lineTo(padX + innerW, footerTop);
  ctx.stroke();

  ctx.fillStyle = '#182420';
  ctx.font = `600 32px ${FONT_STACK}`;
  ctx.fillText(
    input.isFinalized ? '微信长按识别二维码查看最新安排' : '微信长按识别二维码一起投票',
    padX,
    footerTop + 86
  );
  ctx.fillStyle = '#5D6E68';
  ctx.font = `400 25px ${FONT_STACK}`;
  ctx.fillText('长按图片可保存或转发至微信群', padX, footerTop + 138);
  ctx.fillStyle = '#1D3B34';
  ctx.font = `500 24px ${FONT_STACK}`;
  ctx.fillText('随便吧 · 专治“我都随便”', padX, footerTop + 188);

  const qrDataUrl = await QRCode.toDataURL(input.shareUrl, {
    width: 420,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#1D3B34', light: '#FFFFFF' },
  });
  const qrImg = await loadImage(qrDataUrl);
  const qrSize = 200;
  const qrX = cardX + cardW - 68 - qrSize;
  const qrY = footerTop + 34;
  drawRoundedRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E3E8E1';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

  return canvas.toDataURL('image/png');
}

export function buildWeChatInviteText(input: {
  eventTitle: string;
  totalParticipants: number;
  blindMode: boolean;
  shareUrl: string;
}): string {
  const statusLine =
    input.totalParticipants > 0
      ? `已有 ${input.totalParticipants} 人加入啦${input.blindMode ? '（盲投模式，先填后看）' : ''}`
      : '点开免注册，1 分钟填完';
  return `来约饭啦！「${input.eventTitle}」\n${statusLine}\n选有空时间、投吃啥玩啥、顺便填忌口，点下方链接直接打开：\n${input.shareUrl}`;
}

export function buildWeChatAnnouncementText(input: {
  eventTitle: string;
  plan: FinalizedPlan;
  participants: ParticipantPublic[];
  dietarySummary: DietaryBudgetSummary;
  shareUrl: string;
}): string {
  const lines: string[] = [
    `【约局已定】${input.eventTitle}`,
    `时间：${input.plan.dateLabel} ${input.plan.timeRange}`,
  ];
  if (input.plan.foodTitle) {
    const pricePart = input.plan.foodPrice ? `（人均约 ¥${input.plan.foodPrice}）` : '';
    lines.push(`吃什么：${input.plan.foodTitle}${pricePart}`);
  }
  if (input.plan.activityTitle) lines.push(`玩什么：${input.plan.activityTitle}`);
  if (input.plan.location) lines.push(`地点：${input.plan.location}`);
  if (input.participants.length > 0) {
    lines.push(
      `同行（${input.participants.length}人）：${input.participants.map((p) => p.name).join('、')}`
    );
  }
  if (input.dietarySummary.tags.length > 0) {
    lines.push(
      `忌口提醒：${input.dietarySummary.tags.map((t) => `${t.tag}(${t.count})`).join('、')}`
    );
  }
  const travel = input.participants
    .filter((p) => p.travelNote.trim())
    .map((p) => `${p.name}(${p.travelNote.trim()})`);
  if (travel.length > 0) lines.push(`出行备注：${travel.join('、')}`);
  if (input.plan.notes.trim()) lines.push(`补充说明：${input.plan.notes.trim()}`);
  lines.push(`点击下方链接查看详情与备注：\n${input.shareUrl}`);
  return lines.join('\n');
}
