import React from 'react';
import { Database, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';

interface DatabaseStatusNoticeProps {
  configured: boolean;
  moduleName: string;
}

export const DatabaseStatusNotice: React.FC<DatabaseStatusNoticeProps> = ({
  configured,
  moduleName,
}) => {
  if (configured) return null;

  return (
    <div className="rounded-xl border border-[#2e2e2e] bg-[#141414] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <Database className="h-5 w-5 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-white">
            {moduleName} aguardando conexão com o Supabase
          </p>
          <p className="mt-1 text-xs text-neutral-400 leading-relaxed">
            A estrutura de banco, políticas RLS e sincronização Realtime estão prontas em{' '}
            <code className="font-mono text-neutral-300">supabase/migrations/001_initial_schema.sql</code>.
            Configure as variáveis de ambiente para gravar e consultar registros reais.
          </p>
        </div>
      </div>
      <Link
        to="/entrar"
        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#2e2e2e] bg-black text-xs font-semibold text-white hover:border-white transition whitespace-nowrap shrink-0"
      >
        <span>Ver acesso</span>
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
};
