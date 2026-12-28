import React from 'react';

export type IconName =
  | 'create'
  | 'clock'
  | 'heatmap'
  | 'food'
  | 'activity'
  | 'like'
  | 'super'
  | 'veto'
  | 'wheel'
  | 'diet'
  | 'blind'
  | 'poster'
  | 'share'
  | 'lock'
  | 'comment'
  | 'check'
  | 'copy'
  | 'trash'
  | 'crown'
  | 'link'
  | 'close'
  | 'chevronDown'
  | 'back'
  | 'spark'
  | 'calendar'
  | 'plus';

interface AppIconProps {
  name: IconName;
  active?: boolean;
  size?: number;
  color?: string;
  innerColor?: string;
  className?: string;
}

/**
 * 风格 3 · 圆润友好实底切换 (Soft Rounded) — Fixed high-contrast color semantics.
 * When `color` is omitted, icons inherit `currentColor`.
 * When `active` is true, outer shape fills with `stroke` and inner strokes contrast cleanly.
 */
export const AppIcon: React.FC<AppIconProps> = ({
  name,
  active = false,
  size = 18,
  color,
  innerColor,
  className = '',
}) => {
  const stroke = color ?? 'currentColor';
  const fill = active ? stroke : 'none';
  const inner = active
    ? (innerColor ?? (stroke.toLowerCase() === '#ffffff' ? '#1D3B34' : '#FFFFFF'))
    : stroke;
  const sw = 1.9;

  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    xmlns: 'http://www.w3.org/2000/svg',
    className,
    'aria-hidden': true as const,
  };

  switch (name) {
    case 'create':
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="5.5" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M12 8v8M8 12h8" stroke={inner} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5.5v13M5.5 12h13" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        </svg>
      );
    case 'back':
      return (
        <svg {...common}>
          <path d="M15 18l-6-6 6-6" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'spark':
      return (
        <svg {...common}>
          <path
            d="M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7L12 3Z"
            fill={active ? stroke : 'none'}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'calendar':
      return (
        <svg {...common}>
          <rect x="3.5" y="5.5" width="17" height="15" rx="3.5" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M8 3.5v4M16 3.5v4M3.5 10.5h17" stroke={active ? inner : stroke} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M12 7.5V12l3.2 2" stroke={inner} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'heatmap':
      return (
        <svg {...common}>
          <rect x="4" y="4" width="6.5" height="6.5" rx="2" fill={active ? stroke : 'none'} stroke={stroke} strokeWidth={sw} />
          <rect x="13.5" y="4" width="6.5" height="6.5" rx="2" fill={active ? stroke : 'none'} fillOpacity={active ? 0.55 : 0} stroke={stroke} strokeWidth={sw} />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="2" fill={active ? stroke : 'none'} fillOpacity={active ? 0.8 : 0} stroke={stroke} strokeWidth={sw} />
          <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2" fill={active ? stroke : 'none'} stroke={stroke} strokeWidth={sw} />
        </svg>
      );
    case 'food':
      return (
        <svg {...common}>
          <path d="M4.5 11.5h15a7.5 7.5 0 0 1-15 0Z" fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M7.5 19h9" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
          <path d="M9.5 7.5c0-1 .8-1.5.8-2.5M14.5 7.5c0-1 .8-1.5.8-2.5" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'activity':
      return (
        <svg {...common}>
          <rect x="3.5" y="6.5" width="17" height="11" rx="5.5" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M8 10.5v3M6.5 12h3" stroke={inner} strokeWidth={sw} strokeLinecap="round" />
          <circle cx="15.4" cy="11" r="1" fill={inner} />
          <circle cx="17.3" cy="13.1" r="1" fill={inner} />
        </svg>
      );
    case 'like':
      return (
        <svg {...common}>
          <path
            d="M7 10.5V20H4.8a1.3 1.3 0 0 1-1.3-1.3v-6.9a1.3 1.3 0 0 1 1.3-1.3H7Zm0 0 3.6-6.2a1.4 1.4 0 0 1 2.6.7v3.5h5.2a1.8 1.8 0 0 1 1.75 2.2l-1.35 6.8a1.8 1.8 0 0 1-1.75 1.5H7"
            fill={active ? stroke : 'none'}
            fillOpacity={active ? 0.16 : 0}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'super':
      return (
        <svg {...common}>
          <path
            d="m12 3.5 2.55 5.18 5.7.83-4.12 4.02.97 5.67L12 16.52 6.9 19.2l.97-5.67-4.12-4.02 5.7-.83L12 3.5Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'veto':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.2" fill={active ? stroke : 'none'} fillOpacity={active ? 0.12 : 0} stroke={stroke} strokeWidth={sw} />
          <path d="M6.6 17.4 17.4 6.6" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'wheel':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M12 3.5v17M3.5 12h17M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8" stroke={inner} strokeWidth={1.4} strokeLinecap="round" opacity={active ? 0.9 : 0.65} />
          <circle cx="12" cy="12" r="2.1" fill={inner} />
        </svg>
      );
    case 'diet':
      return (
        <svg {...common}>
          <path
            d="M4.5 12.2V6.2A1.7 1.7 0 0 1 6.2 4.5h6l7.1 7.1a1.9 1.9 0 0 1 0 2.7l-5.05 5.05a1.9 1.9 0 0 1-2.7 0L4.5 12.2Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="8.6" cy="8.6" r="1.2" fill={inner} />
        </svg>
      );
    case 'blind':
      return (
        <svg {...common}>
          <path
            d="M3.5 12s3.2-5.8 8.5-5.8c1.5 0 2.9.45 4.1 1.15M20.5 12s-3.2 5.8-8.5 5.8c-1.5 0-2.9-.45-4.1-1.15"
            fill="none"
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="2.5" fill={active ? stroke : 'none'} stroke={stroke} strokeWidth={sw} />
          <path d="M4.5 4.5 19.5 19.5" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'poster':
      return (
        <svg {...common}>
          <path
            d="M6.2 4.5h11.6a1.7 1.7 0 0 1 1.7 1.7v3.3a2.5 2.5 0 0 0 0 5v3.3a1.7 1.7 0 0 1-1.7 1.7H6.2a1.7 1.7 0 0 1-1.7-1.7v-3.3a2.5 2.5 0 0 0 0-5V6.2a1.7 1.7 0 0 1 1.7-1.7Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M9.5 9.8h5M9.5 14h3.5" stroke={inner} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'share':
      return (
        <svg {...common}>
          <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="10.5" width="14" height="9.5" rx="3" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
          <circle cx="12" cy="15.2" r="1.2" fill={inner} />
        </svg>
      );
    case 'comment':
      return (
        <svg {...common}>
          <path
            d="M4.5 7.5A3.5 3.5 0 0 1 8 4h8a3.5 3.5 0 0 1 3.5 3.5v6A3.5 3.5 0 0 1 16 17h-4.5l-4.2 3v-3H8a3.5 3.5 0 0 1-3.5-3.5v-6Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M8.5 9.5h7M8.5 13h4" stroke={inner} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="m5.5 12.5 4.2 4.2L18.5 7.5" stroke={stroke} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'copy':
      return (
        <svg {...common}>
          <rect x="9" y="9" width="11" height="11" rx="2.5" fill={fill} stroke={stroke} strokeWidth={sw} />
          <path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M4.5 7h15M9.5 4.5h5M6.5 7l.9 11.2a2 2 0 0 0 2 1.8h5.2a2 2 0 0 0 2-1.8L17.5 7" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'crown':
      return (
        <svg {...common}>
          <path
            d="M4 17.5 3 8l4.8 3.6L12 6l4.2 5.6L21 8l-1 9.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z"
            fill={active ? stroke : 'none'}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'link':
      return (
        <svg {...common}>
          <path
            d="M10 14a4 4 0 0 0 5.66 0l2.83-2.83a4 4 0 1 0-5.66-5.66L11.5 6.84M14 10a4 4 0 0 0-5.66 0l-2.83 2.83a4 4 0 1 0 5.66 5.66l1.33-1.33"
            stroke={stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'close':
      return (
        <svg {...common}>
          <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case 'chevronDown':
      return (
        <svg {...common}>
          <path d="m6.5 9.5 5.5 5.5 5.5-5.5" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
};
