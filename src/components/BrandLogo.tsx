import React from 'react';

export type BrandLogoVariant = 'white' | 'black';
export type BrandLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface BrandLogoProps {
  variant?: BrandLogoVariant;
  size?: BrandLogoSize;
  className?: string;
  priority?: boolean;
}

const SIZE_CLASSES: Record<BrandLogoSize, string> = {
  xs: 'w-20',
  sm: 'w-28',
  md: 'w-36',
  lg: 'w-48',
  xl: 'w-64 sm:w-72',
};

export const BrandLogo: React.FC<BrandLogoProps> = ({
  variant = 'white',
  size = 'md',
  className = '',
  priority = false,
}) => {
  const src = variant === 'black' ? '/brand/logo-black.png' : '/brand/logo-white.png';

  return (
    <img
      src={src}
      alt="BAIXA CULTURA BR — Mais que carros. Uma cultura sobre rodas."
      width={1094}
      height={621}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      draggable={false}
      className={`block h-auto object-contain select-none shrink-0 ${SIZE_CLASSES[size]} ${className}`}
    />
  );
};
