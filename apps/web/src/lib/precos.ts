import { useQuery } from '@tanstack/react-query';
import type { PrecoCliente, Servico } from '../types';
import { api } from './api';

// Preços combinados com um cliente (o admin define em Equipe)
export function usePrecosCliente(empresaId: string, vinculoClienteId: string, ativo = true) {
  return useQuery({
    queryKey: ['precos-cliente', empresaId, vinculoClienteId],
    queryFn: async () =>
      (await api.get<PrecoCliente[]>(`/empresas/${empresaId}/clientes/${vinculoClienteId}/precos`)).data,
    enabled: ativo && !!vinculoClienteId,
  });
}

export function precoCombinado(servicoId: string, precos: PrecoCliente[] | undefined) {
  return precos?.find((p) => p.servicoId === servicoId)?.valor ?? null;
}

// Mesma ordem da API: o preço combinado com o cliente; sem ele, o preço próprio do passeador
// (aprovado pelo admin); sem os dois, o do catálogo
export function precoDe(servico: Servico, vinculoExecutorId: string, precos?: PrecoCliente[]) {
  const doPasseador = servico.executores.find((e) => e.vinculoExecutorId === vinculoExecutorId)?.valor;
  return Number(precoCombinado(servico.id, precos) ?? doPasseador ?? servico.valor);
}
