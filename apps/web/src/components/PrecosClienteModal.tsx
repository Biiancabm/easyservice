import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { mensagemDaApi } from '../lib/erros';
import { formatarMoeda } from '../lib/format';
import { precoCombinado, usePrecosCliente } from '../lib/precos';
import type { Membro, PrecoCliente, Servico } from '../types';
import { Button } from './ui/Button';
import { Skeleton } from './ui/Card';
import { Modal } from './ui/Modal';

// O admin combina um preço por serviço com um cliente (ex.: mais baixo por ele ter vários pets)
export function PrecosClienteModal({
  cliente,
  empresaId,
  onClose,
}: {
  cliente: Membro;
  empresaId: string;
  onClose: () => void;
}) {
  const { data: precos, isError: erroPrecos } = usePrecosCliente(empresaId, cliente.id);
  const { data: servicos, isError: erroServicos } = useQuery({
    queryKey: ['servicos', empresaId, 'pendencias'],
    queryFn: async () =>
      (await api.get<Servico[]>(`/empresas/${empresaId}/servicos`, { params: { incluirInativos: 'true' } })).data,
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Preços de ${cliente.user.nome}`}
      description="Preencha só o que for diferente. Esse preço vale para qualquer passeador, nos próximos agendamentos."
    >
      {erroPrecos || erroServicos ? (
        <p role="alert" className="text-sm text-danger">
          Não foi possível carregar os preços. Feche e tente de novo.
        </p>
      ) : !precos || !servicos ? (
        <Skeleton linhas={3} />
      ) : (
        <Formulario
          cliente={cliente}
          empresaId={empresaId}
          precos={precos}
          servicos={servicos.filter((s) => s.ativo && s.aprovado)}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

const paraTexto = (valor: string | null) => (valor === null ? '' : Number(valor).toFixed(2).replace('.', ','));
const valido = (texto: string) => /^\d+([.,]\d{1,2})?$/.test(texto) && Number(texto.replace(',', '.')) > 0;

function Formulario({
  cliente,
  empresaId,
  precos,
  servicos,
  onClose,
}: {
  cliente: Membro;
  empresaId: string;
  precos: PrecoCliente[];
  servicos: Servico[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  // Só o que foi mexido; o resto mostra o valor salvo
  const [editados, setEditados] = useState<Record<string, string>>({});
  const [invalido, setInvalido] = useState<string | null>(null);

  const salvar = useMutation({
    mutationFn: async (mudancas: { servicoId: string; valor: number | null }[]) =>
      api.put(`/empresas/${empresaId}/clientes/${cliente.id}/precos`, { precos: mudancas }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['precos-cliente', empresaId, cliente.id] });
      queryClient.invalidateQueries({ queryKey: ['membros', empresaId] });
      onClose();
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const mudancas = Object.entries(editados).map(([servicoId, t]) => ({ servicoId, texto: t.trim() }));
    const errado = mudancas.find((m) => m.texto && !valido(m.texto));
    setInvalido(errado?.servicoId ?? null);
    if (errado) return;
    if (!mudancas.length) return onClose();
    salvar.mutate(
      mudancas.map((m) => ({ servicoId: m.servicoId, valor: m.texto ? Number(m.texto.replace(',', '.')) : null })),
    );
  }

  if (!servicos.length) {
    return <p className="text-sm text-text-muted">Nenhum serviço ativo ainda. Cadastre em Serviços.</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <ul className="overflow-hidden rounded-lg border border-border">
        {servicos.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-3.5 py-3 last:border-0">
            <label htmlFor={`preco-${s.id}`} className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-text">{s.nome}</span>
              <span className="block text-[13px] text-text-muted">Preço da empresa: {formatarMoeda(s.valor)}</span>
            </label>
            <span
              className={`flex h-9 items-center rounded-lg border bg-panel text-sm focus-within:border-primary ${
                invalido === s.id ? 'border-danger' : 'border-border-strong'
              }`}
            >
              <span className="pl-2.5 text-text-subtle">R$</span>
              <input
                id={`preco-${s.id}`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="normal"
                aria-invalid={invalido === s.id || undefined}
                value={editados[s.id] ?? paraTexto(precoCombinado(s.id, precos))}
                onChange={(e) => {
                  setInvalido(null);
                  setEditados((atual) => ({ ...atual, [s.id]: e.target.value }));
                }}
                className="num h-full w-24 bg-transparent px-2 text-right text-text outline-none placeholder:text-text-subtle"
              />
            </span>
            {invalido === s.id && (
              <p role="alert" className="basis-full text-right text-[13px] text-danger">
                Digite um valor maior que zero, como 45,00.
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[13px] text-text-muted">
        Deixe vazio para usar o preço normal. O que já está agendado não muda.
      </p>
      {salvar.isError && (
        <p role="alert" className="text-sm text-danger">
          {mensagemDaApi(salvar.error, 'Não foi possível salvar. Tente de novo.')}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={salvar.isPending}>
          Salvar preços
        </Button>
      </div>
    </form>
  );
}
