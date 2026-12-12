import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Car, CheckCircle2, Plus, Wrench } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { useAuth } from '../contexts/AuthContext';
import {
  SUSPENSION_TYPES,
  vehicleSchema,
  type VehicleFormValues,
} from '../lib/domainRules';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export const GaragePage: React.FC = () => {
  const { user } = useAuth();
  const [showForm, setShowForm] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  const form = useForm<VehicleFormValues>({
    resolver: zodResolver(vehicleSchema) as never,
    defaultValues: {
      brand: '',
      model: '',
      year: 2012,
      version: '',
      bodyStyle: '',
      engine: '',
      suspensionType: 'Fixa',
      wheels: '',
      wheelDiameterInch: 17,
      description: '',
    },
  });

  const onSubmit = async (values: VehicleFormValues) => {
    setSubmitMessage(null);
    if (!supabase || !user) {
      setSubmitMessage(
        'Para salvar na sua garagem na nuvem, conecte o Supabase e entre na sua conta.',
      );
      return;
    }

    const { error } = await supabase.from('vehicles').insert({
      owner_id: user.id,
      brand: values.brand,
      model: values.model,
      year: values.year,
      version: values.version ?? '',
      body_style: values.bodyStyle ?? '',
      engine: values.engine,
      suspension_type: values.suspensionType,
      wheels: values.wheels ?? '',
      wheel_diameter_inch: values.wheelDiameterInch,
      description: values.description ?? '',
    });

    if (error) {
      setSubmitMessage(`Erro ao cadastrar veículo: ${error.message}`);
      return;
    }

    form.reset();
    setShowForm(false);
    setSubmitMessage('Veículo cadastrado com sucesso na sua Garagem.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display-heading italic text-2xl sm:text-3xl font-bold uppercase text-white">
            Minha Garagem Digital
          </h2>
          <p className="text-sm text-neutral-400">
            Cadastre seus carros, ficha técnica de suspensão, motor, rodas e histórico de projetos.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((prev) => !prev)}
          className="h-11 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{showForm ? 'Fechar formulário' : 'Cadastrar veículo'}</span>
        </button>
      </div>

      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="Minha Garagem" />

      {submitMessage && (
        <div
          role="status"
          className="rounded-xl border border-[#2e2e2e] bg-[#1a1a1a] p-4 text-xs text-neutral-200 flex items-center gap-2.5"
        >
          <CheckCircle2 className="h-4 w-4 text-red-500 shrink-0" aria-hidden="true" />
          <span>{submitMessage}</span>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-4"
          noValidate
        >
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Wrench className="h-4 w-4 text-red-500" aria-hidden="true" />
            <span>Ficha Técnica do Veículo</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="veh-brand" className="block text-xs text-neutral-300 mb-1.5">
                Marca
              </label>
              <input
                id="veh-brand"
                type="text"
                {...form.register('brand')}
                placeholder="Chevrolet"
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white focus:border-white focus:outline-none"
              />
              {form.formState.errors.brand && (
                <p className="mt-1 text-xs text-red-400">{form.formState.errors.brand.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="veh-model" className="block text-xs text-neutral-300 mb-1.5">
                Modelo
              </label>
              <input
                id="veh-model"
                type="text"
                {...form.register('model')}
                placeholder="Classic"
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white focus:border-white focus:outline-none"
              />
              {form.formState.errors.model && (
                <p className="mt-1 text-xs text-red-400">{form.formState.errors.model.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="veh-year" className="block text-xs text-neutral-300 mb-1.5">
                Ano
              </label>
              <input
                id="veh-year"
                type="number"
                {...form.register('year')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white tabular-nums focus:border-white focus:outline-none"
              />
              {form.formState.errors.year && (
                <p className="mt-1 text-xs text-red-400">{form.formState.errors.year.message}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="veh-engine" className="block text-xs text-neutral-300 mb-1.5">
                Motor
              </label>
              <input
                id="veh-engine"
                type="text"
                {...form.register('engine')}
                placeholder="1.0 Flex"
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white focus:border-white focus:outline-none"
              />
              {form.formState.errors.engine && (
                <p className="mt-1 text-xs text-red-400">{form.formState.errors.engine.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="veh-suspension" className="block text-xs text-neutral-300 mb-1.5">
                Suspensão
              </label>
              <select
                id="veh-suspension"
                {...form.register('suspensionType')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white focus:border-white focus:outline-none"
              >
                {SUSPENSION_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="veh-aro" className="block text-xs text-neutral-300 mb-1.5">
                Diâmetro do Aro
              </label>
              <input
                id="veh-aro"
                type="number"
                {...form.register('wheelDiameterInch')}
                className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white tabular-nums focus:border-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="veh-desc" className="block text-xs text-neutral-300 mb-1.5">
              Descrição do projeto e modificações
            </label>
            <textarea
              id="veh-desc"
              rows={3}
              {...form.register('description')}
              className="w-full rounded-lg bg-black border border-[#2e2e2e] p-3 text-sm text-white focus:border-white focus:outline-none"
              placeholder="Detalhes de preparação, chassi, rodas, legalização..."
            />
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-10 px-4 rounded-lg border border-[#2e2e2e] text-xs font-semibold text-neutral-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="h-10 px-5 rounded-lg bg-white text-black text-xs font-bold hover:bg-neutral-200 transition cursor-pointer"
            >
              Salvar na Garagem
            </button>
          </div>
        </form>
      )}

      {/* Visual Reference Layout Card (Modelo estrutural fiel à prancha) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] overflow-hidden">
          <img
            src="/src/assets/images/car_classic_rebaixado_1796947266377.jpg"
            alt="Referência visual de ficha de veículo na Garagem"
            referrerPolicy="no-referrer"
            className="w-full aspect-[4/3] object-cover bg-black"
          />
        </div>
        <div className="lg:col-span-5 rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div>
              <p className="text-xs text-neutral-400">Estrutura de ficha técnica da Garagem</p>
              <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white mt-1">
                Ficha do Projeto
              </h3>
            </div>
            <dl className="divide-y divide-[#2e2e2e] text-sm">
              <div className="py-2.5 flex justify-between">
                <dt className="text-neutral-400">Campos principais</dt>
                <dd className="text-white font-medium">Marca · Modelo · Ano</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-neutral-400">Conjunto</dt>
                <dd className="text-white font-medium">Motor · Carroceria · Preparação</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-neutral-400">Setup</dt>
                <dd className="text-white font-medium">Suspensão · Rodas · Aro</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-neutral-400">Integração</dt>
                <dd className="text-white font-medium">Feed e BC ARENA</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-[#2e2e2e] bg-black p-4 text-xs text-neutral-400 flex items-start gap-2.5">
            <Car className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Veículos cadastrados pelos membros ficam vinculados ao perfil e podem ser
              selecionados diretamente nas batalhas da BC ARENA.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
