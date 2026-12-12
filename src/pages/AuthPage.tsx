import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, Lock, UserPlus } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../contexts/AuthContext';
import {
  loginSchema,
  registerSchema,
  type LoginFormValues,
  type RegisterFormValues,
} from '../lib/domainRules';

export const AuthPage: React.FC = () => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(
    null,
  );
  const { signIn, signUp, isSupabaseConfigured, user } = useAuth();
  const navigate = useNavigate();

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const registerForm = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      fullName: '',
      username: '',
      city: '',
      state: 'MG',
      email: '',
      password: '',
    },
  });

  const onLoginSubmit = async (values: LoginFormValues) => {
    setFeedback(null);
    const { error } = await signIn(values.email, values.password);
    if (error) {
      setFeedback({ type: 'error', message: error });
      return;
    }
    setFeedback({ type: 'success', message: 'Sessão iniciada com sucesso.' });
    navigate('/perfil');
  };

  const onRegisterSubmit = async (values: RegisterFormValues) => {
    setFeedback(null);
    const { error } = await signUp(values);
    if (error) {
      setFeedback({ type: 'error', message: error });
      return;
    }
    setFeedback({
      type: 'success',
      message: 'Cadastro enviado. Verifique seu e-mail caso a confirmação esteja ativa no Supabase.',
    });
  };

  return (
    <div className="max-w-lg mx-auto py-6">
      <div className="bg-[#1a1a1a] border border-[#2e2e2e] rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandLogo variant="white" size="sm" priority />
          <p className="mt-3 text-sm text-neutral-400">
            Mais que carros. Uma cultura sobre rodas.
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-start gap-3">
            <AlertCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold text-amber-100">Credenciais Supabase pendentes</p>
              <p className="mt-1 text-amber-200/80 leading-relaxed">
                Configure <code className="font-mono">VITE_SUPABASE_URL</code> e{' '}
                <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> no ambiente para habilitar
                autenticação real de membros.
              </p>
            </div>
          </div>
        )}

        {user && (
          <div className="mb-6 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs text-emerald-200 flex items-center justify-between gap-3">
            <span>Você já está conectado como {user.email}.</span>
            <Link to="/perfil" className="font-bold underline text-white shrink-0">
              Ir para Perfil
            </Link>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1 p-1 bg-black rounded-lg border border-[#2e2e2e] mb-6">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setFeedback(null);
            }}
            className={`py-2 text-xs font-semibold rounded-md transition cursor-pointer ${
              mode === 'login' ? 'bg-[#2e2e2e] text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setFeedback(null);
            }}
            className={`py-2 text-xs font-semibold rounded-md transition cursor-pointer ${
              mode === 'register' ? 'bg-[#2e2e2e] text-white' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Criar conta
          </button>
        </div>

        {feedback && (
          <div
            role="alert"
            className={`mb-5 rounded-xl border p-3.5 text-xs flex items-start gap-2.5 ${
              feedback.type === 'error'
                ? 'border-red-600/50 bg-red-600/10 text-red-200'
                : 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            {feedback.type === 'error' ? (
              <AlertCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <CheckCircle2
                className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={loginForm.handleSubmit(onLoginSubmit)} className="space-y-4" noValidate>
            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-neutral-300 mb-1.5">
                E-mail
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                {...loginForm.register('email')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
                placeholder="piloto@baixaculturabr.com.br"
              />
              {loginForm.formState.errors.email && (
                <p className="mt-1 text-xs text-red-400">
                  {loginForm.formState.errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-neutral-300 mb-1.5">
                Senha
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                {...loginForm.register('password')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
                placeholder="Mínimo 6 caracteres"
              />
              {loginForm.formState.errors.password && (
                <p className="mt-1 text-xs text-red-400">
                  {loginForm.formState.errors.password.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={loginForm.formState.isSubmitting}
              className="w-full h-11 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{loginForm.formState.isSubmitting ? 'Autenticando...' : 'Entrar na plataforma'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={registerForm.handleSubmit(onRegisterSubmit)} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="reg-fullname" className="block text-xs font-medium text-neutral-300 mb-1.5">
                  Nome completo
                </label>
                <input
                  id="reg-fullname"
                  type="text"
                  {...registerForm.register('fullName')}
                  className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
                />
                {registerForm.formState.errors.fullName && (
                  <p className="mt-1 text-xs text-red-400">
                    {registerForm.formState.errors.fullName.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="reg-username" className="block text-xs font-medium text-neutral-300 mb-1.5">
                  Usuário (@)
                </label>
                <input
                  id="reg-username"
                  type="text"
                  {...registerForm.register('username')}
                  className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
                  placeholder="seu.arroba"
                />
                {registerForm.formState.errors.username && (
                  <p className="mt-1 text-xs text-red-400">
                    {registerForm.formState.errors.username.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label htmlFor="reg-city" className="block text-xs font-medium text-neutral-300 mb-1.5">
                  Cidade
                </label>
                <input
                  id="reg-city"
                  type="text"
                  {...registerForm.register('city')}
                  className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
                  placeholder="Manhuaçu"
                />
                {registerForm.formState.errors.city && (
                  <p className="mt-1 text-xs text-red-400">
                    {registerForm.formState.errors.city.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="reg-state" className="block text-xs font-medium text-neutral-300 mb-1.5">
                  UF
                </label>
                <input
                  id="reg-state"
                  type="text"
                  maxLength={2}
                  {...registerForm.register('state')}
                  className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white uppercase focus:border-white focus:outline-none"
                />
                {registerForm.formState.errors.state && (
                  <p className="mt-1 text-xs text-red-400">
                    {registerForm.formState.errors.state.message}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-xs font-medium text-neutral-300 mb-1.5">
                E-mail
              </label>
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                {...registerForm.register('email')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
              />
              {registerForm.formState.errors.email && (
                <p className="mt-1 text-xs text-red-400">
                  {registerForm.formState.errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-xs font-medium text-neutral-300 mb-1.5">
                Senha
              </label>
              <input
                id="reg-password"
                type="password"
                autoComplete="new-password"
                {...registerForm.register('password')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3.5 text-sm text-white focus:border-white focus:outline-none"
              />
              {registerForm.formState.errors.password && (
                <p className="mt-1 text-xs text-red-400">
                  {registerForm.formState.errors.password.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={registerForm.formState.isSubmitting}
              className="w-full h-11 rounded-lg bg-white hover:bg-neutral-200 disabled:opacity-50 text-black text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>{registerForm.formState.isSubmitting ? 'Criando conta...' : 'Cadastrar membro'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
