import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { RankedOption } from '../../shared/types.ts';
import { copyToClipboard } from '../api.ts';
import { AppIcon } from './Icons.tsx';

interface DecisionWheelModalProps {
  title: string;
  options: RankedOption[];
  isHost: boolean;
  onClose: () => void;
  onPickAsFinal?: (opt: RankedOption) => void;
}

const SLICE_COLORS = [
  '#1D3B34',
  '#2F594A',
  '#4A7C6A',
  '#B45309',
  '#5D6E68',
  '#3B6E5C',
  '#C85A32',
  '#78716C',
];

export const DecisionWheelModal: React.FC<DecisionWheelModalProps> = ({
  title,
  options,
  isHost,
  onClose,
  onPickAsFinal,
}) => {
  const defaultSelected = useMemo(() => {
    const clean = options.filter((o) => o.vetoCount === 0);
    const pool = clean.length >= 2 ? clean : options;
    return pool.slice(0, 8).map((o) => o.id);
  }, [options]);

  const [selectedIds, setSelectedIds] = useState<string[]>(defaultSelected);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<RankedOption | null>(null);
  const [copied, setCopied] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const angleRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const activeOptions = useMemo(
    () => options.filter((o) => selectedIds.includes(o.id)),
    [options, selectedIds]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const drawWheel = (angle: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 280;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 8;

    if (activeOptions.length === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#F1F4F0';
      ctx.fill();
      return;
    }

    const sliceAngle = (Math.PI * 2) / activeOptions.length;
    activeOptions.forEach((opt, i) => {
      const start = angle + i * sliceAngle;
      const end = start + sliceAngle;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, start, end);
      ctx.closePath();
      ctx.fillStyle = SLICE_COLORS[i % SLICE_COLORS.length];
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(start + sliceAngle / 2);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.font =
        '600 13px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
      const label = opt.title.length > 7 ? opt.title.slice(0, 6) + '…' : opt.title;
      ctx.fillText(label, r - 18, 0);
      ctx.restore();
    });
  };

  useEffect(() => {
    drawWheel(angleRef.current);
  }, [activeOptions]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleSpin = () => {
    if (spinning || activeOptions.length < 2) return;
    setSpinning(true);
    setWinner(null);
    setCopied(false);

    const pickIdx = Math.floor(Math.random() * activeOptions.length);
    const slice = (Math.PI * 2) / activeOptions.length;
    // Slight natural landing jitter inside the winning slice (±30%)
    const jitter = (Math.random() - 0.5) * slice * 0.6;
    const targetOffset = -Math.PI / 2 - (pickIdx * slice + slice / 2 + jitter);
    const fullSpins = 5 + Math.floor(Math.random() * 2);
    const startAngle = angleRef.current;
    const normalizedStart = startAngle % (Math.PI * 2);
    let delta = targetOffset - normalizedStart;
    while (delta < 0) delta += Math.PI * 2;
    const endAngle = startAngle + fullSpins * Math.PI * 2 + delta;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      angleRef.current = endAngle;
      drawWheel(endAngle);
      setSpinning(false);
      setWinner(activeOptions[pickIdx]);
      return;
    }

    const duration = 3100;
    const startedAt = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = startAngle + (endAngle - startAngle) * eased;
      angleRef.current = cur;
      drawWheel(cur);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(frame);
      } else {
        setSpinning(false);
        setWinner(activeOptions[pickIdx]);
      }
    };
    rafRef.current = requestAnimationFrame(frame);
  };

  const toggleOption = (id: string) => {
    if (spinning) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <div
      className="modal-backdrop fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-panel w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AppIcon name="wheel" size={18} color="#1D3B34" />
            <h3 className="text-base font-bold text-[#182420]">{title}</h3>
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

        {/* Wheel with clickable center hub */}
        <div className="relative flex flex-col items-center py-2">
          <div
            className="w-3.5 h-3.5 rounded-full bg-[#1D3B34] mb-[-7px] z-20 ring-2 ring-white"
            style={{ borderBottomRightRadius: 2, transform: 'rotate(45deg)' }}
          />
          <div className="relative w-[280px] h-[280px]">
            <canvas ref={canvasRef} className="w-[280px] h-[280px]" aria-label="随机决策转盘" />
            <button
              type="button"
              disabled={spinning || activeOptions.length < 2}
              onClick={handleSpin}
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-full bg-white text-[#182420] font-bold text-sm shadow-md border border-black/10 hover:scale-105 active:scale-95 transition-transform disabled:opacity-50 cursor-pointer"
            >
              {spinning ? '…' : '抽'}
            </button>
          </div>
        </div>

        {winner && (
          <div className="rounded-2xl bg-[#F1F4F0] p-4 text-center space-y-2.5">
            <div className="text-xs text-[#5D6E68]">天选结果</div>
            <div className="text-lg font-bold text-[#182420]">{winner.title}</div>
            <div className="flex items-center justify-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(`【转盘抽签结果】最终选中：${winner.title}！`);
                  if (ok) setCopied(true);
                }}
                className="px-3.5 py-1.5 rounded-full bg-white border border-[#DCE4DB] text-xs font-medium text-[#182420] cursor-pointer"
              >
                {copied ? '已复制战报' : '复制战报'}
              </button>
              {isHost && onPickAsFinal && (
                <button
                  type="button"
                  onClick={() => onPickAsFinal(winner)}
                  className="px-3.5 py-1.5 rounded-full bg-[#1D3B34] text-white text-xs font-medium cursor-pointer"
                >
                  设为定局项
                </button>
              )}
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={spinning || activeOptions.length < 2}
          onClick={handleSpin}
          className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-50 cursor-pointer"
        >
          {spinning ? '旋转中…' : activeOptions.length < 2 ? '请至少勾选 2 个候选' : '再抽一次 / 开始抽签'}
        </button>

        <div className="space-y-1.5 pt-2 border-t border-[#E3E8E1]">
          <div className="text-xs text-[#5D6E68]">参与抽签的候选（默认排除被排雷项）：</div>
          <div className="flex flex-wrap gap-1.5">
            {options.map((o) => {
              const checked = selectedIds.includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => toggleOption(o.id)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
                    checked ? 'bg-[#1D3B34] text-white' : 'bg-[#E9EEE8] text-[#5D6E68]'
                  }`}
                >
                  {o.title}
                  {o.vetoCount > 0 ? ' (避雷)' : ''}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
