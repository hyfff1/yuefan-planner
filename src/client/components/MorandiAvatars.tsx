import React from 'react';

const MORANDI_PALETTE = [
  { bg: '#E7E0D6', fg: '#5E4B3C' },
  { bg: '#DAE3DF', fg: '#2F4F44' },
  { bg: '#E6DCE0', fg: '#6B4250' },
  { bg: '#DCE2EB', fg: '#394B61' },
  { bg: '#EFE6D5', fg: '#6E5528' },
];

export function getMorandiColor(name: string): { bg: string; fg: string } {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return MORANDI_PALETTE[Math.abs(hash) % MORANDI_PALETTE.length];
}

export function getInitialChar(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  const chars = Array.from(clean);
  // Prefer the last character for common 2-char Chinese names starting with 小/阿/老/大
  if (chars.length >= 2 && ['小', '阿', '老', '大'].includes(chars[0])) {
    return chars[chars.length - 1];
  }
  return chars[0].toUpperCase();
}

interface AvatarBadgeProps {
  name: string;
  size?: number;
  ringColor?: string;
  style?: React.CSSProperties;
}

export const AvatarBadge: React.FC<AvatarBadgeProps> = ({
  name,
  size = 24,
  ringColor,
  style,
}) => {
  const col = getMorandiColor(name);
  return (
    <span
      title={name}
      className="rounded-full inline-flex items-center justify-center font-semibold shrink-0 select-none"
      style={{
        width: size,
        height: size,
        backgroundColor: col.bg,
        color: col.fg,
        fontSize: Math.max(10, Math.round(size * 0.46)),
        lineHeight: 1,
        border: ringColor ? `1.5px solid ${ringColor}` : undefined,
        ...style,
      }}
    >
      {getInitialChar(name)}
    </span>
  );
};

interface AvatarStackProps {
  names: string[];
  maxShow?: number;
  size?: number;
  ringColor?: string;
}

export const AvatarStack: React.FC<AvatarStackProps> = ({
  names,
  maxShow = 4,
  size = 22,
  ringColor = '#FFFFFF',
}) => {
  if (names.length === 0) return null;
  const shown = names.slice(0, maxShow);
  const extra = names.length - shown.length;

  return (
    <div className="inline-flex items-center shrink-0">
      {shown.map((name, i) => (
        <AvatarBadge
          key={`${name}-${i}`}
          name={name}
          size={size}
          ringColor={ringColor}
          style={{ marginLeft: i === 0 ? 0 : -6 }}
        />
      ))}
      {extra > 0 && (
        <span
          className="rounded-full inline-flex items-center justify-center font-semibold shrink-0 tabular-nums"
          style={{
            width: size,
            height: size,
            marginLeft: -6,
            backgroundColor: '#F2F2F4',
            color: '#6E6E73',
            fontSize: 10,
            border: `1.5px solid ${ringColor}`,
          }}
        >
          +{extra}
        </span>
      )}
    </div>
  );
};
