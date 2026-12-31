import React from 'react';

interface StepFooterProps {
  label: string;
  disabled?: boolean;
  /** 按钮上方的一行状态或报错，跟按钮一起常驻，不会被挡在屏幕外 */
  note?: React.ReactNode;
  onClick: () => void;
}

/** 每一步底部常驻的「往下走」按钮，手机上不用滑到底也看得到。 */
export const StepFooter: React.FC<StepFooterProps> = ({ label, disabled = false, note, onClick }) => (
  <div className="sticky bottom-0 z-20 -mx-4 px-4 pt-2.5 pb-4 bg-[#F4F6F3]/90 backdrop-blur-md">
    {note}
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="w-full h-11 rounded-full bg-[#1D3B34] text-white text-sm font-medium hover:bg-[#162E28] disabled:opacity-60 transition-colors cursor-pointer"
    >
      {label}
    </button>
  </div>
);
