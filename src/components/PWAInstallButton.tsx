import React from 'react';
import { Download, ExternalLink, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  if (isInstalled) {
    return (
      <Link
        to="/baixar-aplicativo"
        className="inline-flex items-center gap-2 border border-neutral-700 bg-neutral-900 px-3 py-2 text-xs font-semibold text-white transition hover:border-white whitespace-nowrap shrink-0 rounded-lg"
      >
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        <span>App Instalado</span>
      </Link>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-2 bg-white px-4 py-2 text-xs font-bold text-black transition hover:bg-neutral-200 whitespace-nowrap shrink-0 rounded-lg cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{compact ? 'Instalar' : 'Instalar aplicativo'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <Link
        to="/baixar-aplicativo"
        className="inline-flex items-center gap-2 border border-neutral-700 bg-neutral-900 px-3 py-2 text-xs font-semibold text-white transition hover:border-white whitespace-nowrap shrink-0 rounded-lg"
      >
        <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Instalar no iPhone</span>
      </Link>
    );
  }

  return (
    <Link
      to="/baixar-aplicativo"
      className="inline-flex items-center gap-2 border border-neutral-700 bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:border-white whitespace-nowrap shrink-0 rounded-lg"
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{compact ? 'Baixar App' : 'Baixar aplicativo'}</span>
    </Link>
  );
};
