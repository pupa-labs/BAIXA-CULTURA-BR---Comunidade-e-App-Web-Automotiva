import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Download,
  ExternalLink,
  HelpCircle,
  Laptop,
  Monitor,
  Smartphone,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { triggerPWAUpdate, usePWAUpdateState } from '../lib/pwaState';

const INSTALL_GUIDES = [
  {
    id: 'android',
    title: 'Android',
    icon: Smartphone,
    subtitle: 'Chrome / Edge / Samsung Internet',
    steps: [
      'Toque em "Instalar aplicativo" nesta página se o botão direto estiver disponível.',
      'Ou abra o menu do navegador (três pontos no canto superior direito) e selecione "Instalar aplicativo" ou "Adicionar à tela inicial".',
    ],
  },
  {
    id: 'ios',
    title: 'iOS (iPhone)',
    icon: Smartphone,
    subtitle: 'Procedimento manual obrigatório no Safari',
    steps: [
      'Abra esta página no navegador Safari do iPhone ou iPad.',
      'Toque no ícone Compartilhar (quadrado com seta para cima) na barra inferior.',
      'Role as opções e toque em "Adicionar à Tela de Início" e confirme em "Adicionar".',
    ],
  },
  {
    id: 'windows',
    title: 'Windows',
    icon: Monitor,
    subtitle: 'Microsoft Edge / Google Chrome',
    steps: [
      'Clique no botão "Instalar aplicativo" acima ou no ícone de instalação na barra de endereços.',
      'No menu do navegador, acesse Aplicativos > "Instalar este site como aplicativo".',
    ],
  },
  {
    id: 'macos',
    title: 'macOS',
    icon: Laptop,
    subtitle: 'Safari (macOS Sonoma+) / Chrome',
    steps: [
      'No Safari, clique em Arquivo > "Adicionar ao Dock".',
      'No Google Chrome, abra o menu > Salvar e compartilhar > "Instalar página como aplicativo".',
    ],
  },
] as const;

const FAQ_ITEMS = [
  {
    q: 'Por que o iPhone exige instalação manual?',
    a: 'O sistema iOS (WebKit/Safari) não suporta o disparo automático beforeinstallprompt. Por isso, a instalação deve ser feita manualmente pelo menu Compartilhar > Adicionar à Tela de Início.',
  },
  {
    q: 'O aplicativo funciona offline?',
    a: 'Sim. O Service Worker armazena a casca da interface e ativos estáticos em cache para carregamento rápido e exibição de aviso offline quando não houver rede.',
  },
  {
    q: 'Como funcionam as atualizações do aplicativo?',
    a: 'O PWA verifica novas versões automaticamente a cada abertura e atualiza em segundo plano sem precisar baixar novamente na loja.',
  },
] as const;

export const DownloadAppPage: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, platform, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const { needRefresh, offlineReady } = usePWAUpdateState();
  const [installNotice, setInstallNotice] = useState<string | null>(null);

  const handleInstallClick = async () => {
    setInstallNotice(null);
    if (isInstallable) {
      const accepted = await install();
      setInstallNotice(
        accepted
          ? 'Instalação confirmada. O BAIXA CULTURA BR já pode ser aberto na sua tela inicial.'
          : 'Instalação cancelada pelo navegador. Você pode tentar novamente quando desejar.',
      );
      return;
    }

    if (isIOS) {
      setInstallNotice(
        'No iPhone/iPad, utilize o botão Compartilhar do Safari e escolha "Adicionar à Tela de Início".',
      );
      return;
    }

    setInstallNotice(
      'Seu navegador atual exige instalação manual pelo menu (ex.: Menu > Instalar aplicativo / Adicionar ao Dock).',
    );
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Card Esquerdo: Mockup Oficial do App (conforme prancha visual) */}
        <section className="lg:col-span-5 rounded-3xl border border-[#2e2e2e] bg-[#0d0d0d] p-6 sm:p-8 flex flex-col items-center justify-between text-center gap-6">
          <div className="space-y-3 flex flex-col items-center">
            <BrandLogo variant="white" size="md" priority />
            <p className="text-sm font-medium text-neutral-200">
              Mais que carros. Uma cultura sobre rodas.
            </p>
          </div>

          <div className="w-full rounded-2xl overflow-hidden border border-[#2e2e2e] bg-black">
            <img
              src="/src/assets/images/car_classic_rebaixado_1796947266377.jpg"
              alt="Aplicativo BAIXA CULTURA BR"
              referrerPolicy="no-referrer"
              className="w-full aspect-[4/3] object-cover"
            />
          </div>

          <div className="w-full space-y-3">
            {isInstalled ? (
              <Link
                to="/"
                className="w-full h-12 rounded-xl bg-white text-black font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-neutral-200 transition"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span>Abrir aplicativo</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="w-full h-12 rounded-xl bg-white text-black font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-neutral-200 transition cursor-pointer"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>
                  {isInstallable
                    ? 'Instalar aplicativo'
                    : isIOS
                      ? 'Como instalar no iPhone'
                      : 'Instalar aplicativo'}
                </span>
              </button>
            )}

            {needRefresh && (
              <button
                type="button"
                onClick={() => void triggerPWAUpdate()}
                className="w-full h-10 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs transition cursor-pointer"
              >
                Nova versão disponível — Atualizar agora
              </button>
            )}

            <p className="text-xs text-neutral-400">
              PWA · Acesso híbrido · Modo:{' '}
              <span className="text-white font-medium">
                {isInstalled
                  ? 'Standalone instalado'
                  : platform === 'android'
                    ? 'Navegador Android'
                    : platform === 'ios'
                      ? 'Safari iOS'
                      : platform === 'windows'
                        ? 'Navegador Windows'
                        : platform === 'macos'
                          ? 'Navegador macOS'
                          : 'Navegador Web'}
              </span>
            </p>

            {installNotice && (
              <p
                role="status"
                className="rounded-xl border border-[#2e2e2e] bg-[#1a1a1a] p-3 text-xs text-neutral-200 text-left"
              >
                {installNotice}
              </p>
            )}
          </div>
        </section>

        {/* Card Direito: Orientações por Plataforma */}
        <section className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6">
            <h2 className="font-display-heading italic text-2xl font-bold uppercase text-white">
              Como instalar em cada dispositivo
            </h2>
            <p className="text-xs text-neutral-400 mt-1">
              O botão direto aparece automaticamente quando o navegador oferece suporte nativo ao{' '}
              <code className="font-mono text-neutral-300">beforeinstallprompt</code>. Nos demais
              casos, siga o passo a passo oficial abaixo.
            </p>

            <div className="mt-5 space-y-3">
              {INSTALL_GUIDES.map((guide) => {
                const Icon = guide.icon;
                return (
                  <div
                    key={guide.id}
                    className="rounded-xl border border-[#2e2e2e] bg-black p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 text-red-500 shrink-0" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-white">{guide.title}</h3>
                      </div>
                      <span className="text-[11px] text-neutral-400">{guide.subtitle}</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1 text-xs text-neutral-300 leading-relaxed">
                      {guide.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-4 flex items-start gap-3">
              <CheckCircle2 className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-xs font-bold text-white">Cache e Fallback Offline</p>
                <p className="text-xs text-neutral-400">
                  Rede: {isOnline ? 'Conectado' : 'Modo offline ativo'} · Service Worker:{' '}
                  {offlineReady ? 'Cache pronto' : 'Ativo'}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-4 flex items-start gap-3">
              <Bell className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-xs font-bold text-white">Notificações</p>
                <p className="text-xs text-neutral-400">
                  No iOS, notificações Web Push exigem o app instalado na Tela de Início.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Perguntas Frequentes */}
      <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-4">
        <h3 className="text-base font-bold text-white flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-red-500" aria-hidden="true" />
          <span>Perguntas frequentes sobre o PWA</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {FAQ_ITEMS.map((item) => (
            <div key={item.q} className="rounded-xl border border-[#2e2e2e] bg-black p-4 space-y-2">
              <p className="text-xs font-bold text-white">{item.q}</p>
              <p className="text-xs text-neutral-400 leading-relaxed">{item.a}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
