import { useMutation } from '@tanstack/react-query';
import { CalendarClock, Check, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { conflitoDeHorario, mensagemDaApi } from '../lib/erros';
import { formatarDiaHora, paraDatetimeLocal } from '../lib/format';
import type { OrdemServico, PapelVinculo } from '../types';
import { AvisoConflito } from './AvisoConflito';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

const primeiroNome = (nome: string) => nome.split(' ')[0];

// Quem está do outro lado: para o cliente é o passeador; para o passeador, o cliente
function nomes(os: OrdemServico) {
  return {
    CLIENTE: primeiroNome(os.vinculoCliente.user.nome),
    EXECUTOR: primeiroNome(os.itens[0]?.vinculoExecutor.user.nome ?? 'o passeador'),
  };
}

export function podeRemarcar(os: OrdemServico) {
  return (
    ['PENDENTE_CLIENTE', 'PENDENTE_EXECUTOR', 'AGENDADO'].includes(os.status) && !os.itens.some((i) => i.relatorio)
  );
}

// O que acontece depois de enviar a nova data (muda conforme quem pede e a situação)
function explicacao(os: OrdemServico, papel: PapelVinculo) {
  if (papel === 'ADMIN') return 'A mudança vale na hora, sem precisar de resposta.';
  const outro = nomes(os)[papel === 'CLIENTE' ? 'EXECUTOR' : 'CLIENTE'];
  if (os.status === 'AGENDADO') return `${outro} precisa aceitar. Até lá, vale a data atual.`;
  return `${outro} recebe a nova data para aceitar.`;
}

export function FormRemarcar({
  os,
  papel,
  empresaId,
  onAtualizado,
  onFechar,
}: {
  os: OrdemServico;
  papel: PapelVinculo;
  empresaId: string;
  onAtualizado: () => void;
  onFechar: () => void;
}) {
  const [data, setData] = useState(paraDatetimeLocal(os.dataAgendada));
  const enviar = useMutation({
    mutationFn: async (permitirConflito: boolean) =>
      api.patch(`/empresas/${empresaId}/ordens-servico/${os.id}/data`, {
        dataAgendada: new Date(data).toISOString(),
        permitirConflito: permitirConflito || undefined,
      }),
    onSuccess: () => {
      onAtualizado();
      onFechar();
      // A data nova (ou o aviso de que falta resposta) aparece no topo da página
      window.scrollTo({ top: 0 });
    },
  });
  const conflito = papel === 'CLIENTE' ? null : conflitoDeHorario(enviar.error);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    enviar.mutate(false);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-xl border border-border bg-panel p-4 shadow-card sm:p-5"
    >
      <div>
        <p className="text-[15px] font-semibold text-text">Mudar dia ou horário</p>
        <p className="mt-0.5 text-sm text-text-muted">
          {explicacao(os, papel)}
          {os.serieId && ' Os outros passeios da repetição não mudam.'}
        </p>
      </div>
      <Input
        label="Nova data e hora"
        name="novaData"
        type="datetime-local"
        required
        value={data}
        onChange={(e) => {
          enviar.reset();
          setData(e.target.value);
        }}
      />
      {conflito ? (
        <AvisoConflito
          conflito={conflito}
          rotulo="Mudar mesmo assim"
          enviando={enviar.isPending}
          onConfirmar={() => enviar.mutate(true)}
        />
      ) : (
        enviar.isError && (
          <p role="alert" className="text-sm text-danger">
            {mensagemDaApi(enviar.error, 'Não foi possível mudar a data. Tente de novo.')}
          </p>
        )
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onFechar}>
          Voltar
        </Button>
        <Button type="submit" loading={enviar.isPending}>
          {papel === 'ADMIN' ? 'Mudar data' : 'Enviar nova data'}
        </Button>
      </div>
    </form>
  );
}

// Nova data proposta em um passeio confirmado: quem recebe aceita ou recusa; quem propôs pode desistir
export function PropostaDeData({
  os,
  papel,
  empresaId,
  onAtualizado,
}: {
  os: OrdemServico;
  papel: PapelVinculo;
  empresaId: string;
  onAtualizado: () => void;
}) {
  const responder = useMutation({
    mutationFn: async (resposta: { aceitar: boolean; permitirConflito?: boolean }) =>
      api.patch(`/empresas/${empresaId}/ordens-servico/${os.id}/data/resposta`, resposta),
    onSuccess: onAtualizado,
  });
  if (!os.novaData || !os.novaDataPor || os.novaDataPor === 'ADMIN') return null;

  const fuiEu = os.novaDataPor === papel;
  const quem = nomes(os)[os.novaDataPor];
  const outro = nomes(os)[os.novaDataPor === 'CLIENTE' ? 'EXECUTOR' : 'CLIENTE'];
  const conflito = papel === 'CLIENTE' ? null : conflitoDeHorario(responder.error);
  const enviando = responder.isPending ? responder.variables.aceitar : null;

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-dashed border-primary/60 bg-primary-soft/50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="min-w-0">
        <p className="flex items-start gap-2 text-[15px] font-semibold text-text">
          <CalendarClock size={17} className="mt-0.5 shrink-0 text-primary-text" />
          <span>
            {fuiEu ? `Aguardando ${outro} aceitar` : `${quem} quer mudar para`}{' '}
            <span className="whitespace-nowrap">{formatarDiaHora(os.novaData)}</span>
          </span>
        </p>
        <p className="mt-0.5 text-sm text-text-muted">
          Enquanto não houver resposta, continua valendo {formatarDiaHora(os.dataAgendada)}.
        </p>
        {conflito ? (
          <div className="mt-3">
            <AvisoConflito
              conflito={conflito}
              rotulo="Aceitar mesmo assim"
              enviando={enviando === true}
              onConfirmar={() => responder.mutate({ aceitar: true, permitirConflito: true })}
            />
          </div>
        ) : (
          responder.isError && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {mensagemDaApi(responder.error, 'Não foi possível responder. Tente de novo.')}
            </p>
          )
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {fuiEu ? (
          <Button
            variant="ghost"
            className="text-text-subtle hover:text-danger"
            loading={enviando === false}
            onClick={() => responder.mutate({ aceitar: false })}
          >
            Desistir da mudança
          </Button>
        ) : (
          <>
            <Button variant="secondary" loading={enviando === false} onClick={() => responder.mutate({ aceitar: false })}>
              <X size={15} />
              Manter a atual
            </Button>
            <Button loading={enviando === true} onClick={() => responder.mutate({ aceitar: true })}>
              <Check size={15} strokeWidth={2.5} />
              Aceitar
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
