import { useState } from 'react';

interface BrandEmblemProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const LOGO_PATH =
  '/assets/aistudio/file_00000000e03c8211b7bf8b74124735a8_81aa64_a76a9f1c.png';

export function BrandEmblem({ size = 'md', className = '' }: BrandEmblemProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-9 h-9 rounded-xl'
      : size === 'lg'
        ? 'w-20 h-20 rounded-2xl'
        : 'w-11 h-11 rounded-xl';

  if (failed) {
    return (
      <div
        className={`${dims} ${className} bg-gradient-to-br from-[#0066FF] to-[#0B1229] border border-[#424656] flex items-center justify-center shrink-0`}
        aria-label="Harbor Work emblem"
      >
        <span className="font-display font-extrabold text-[#F8F7FF] text-lg tracking-tight">
          HW
        </span>
      </div>
    );
  }

  return (
    <div
      className={`${dims} ${className} overflow-hidden border border-[#424656] bg-[#141A32] shrink-0`}
    >
      <img
        src={LOGO_PATH}
        alt="Harbor Work studio emblem"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover"
      />
    </div>
  );
}
