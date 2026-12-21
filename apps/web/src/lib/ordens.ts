import type { OrdemServico, PapelVinculo } from '../types';

// Já chegou (ou passou) o horário marcado?
export function horarioPassou(os: OrdemServico) {
  return new Date(os.dataAgendada).getTime() <= Date.now();
}

// O funcionário está designado em algum serviço dessa OS?
export function souExecutorDaOs(os: OrdemServico, vinculoId: string) {
  return os.itens.some((item) => item.vinculoExecutorId === vinculoId);
}

// Falta uma resposta desta pessoa: um pedido novo ou uma nova data proposta pelo outro lado
export function esperaMinhaResposta(os: OrdemServico, papel: PapelVinculo | undefined) {
  if (papel === 'EXECUTOR') return os.status === 'PENDENTE_EXECUTOR' || os.novaDataPor === 'CLIENTE';
  if (papel === 'CLIENTE') return os.status === 'PENDENTE_CLIENTE' || os.novaDataPor === 'EXECUTOR';
  return false;
}

// Passeios da mesma repetição pedidos juntos se respondem juntos: fica só o primeiro de cada uma.
// Recebe a lista já em ordem de data.
export function primeirosDaRepeticao(ordens: OrdemServico[]) {
  const vistas = new Set<string>();
  return ordens.filter((os) => {
    if (!os.serieId || os.novaData) return true;
    if (vistas.has(os.serieId)) return false;
    vistas.add(os.serieId);
    return true;
  });
}

// O que o funcionário pode fazer agora com essa OS
export type AcaoFuncionario = 'responder' | 'iniciar' | 'ja-concluido' | 'registrar' | null;

export function acaoDoFuncionario(os: OrdemServico, vinculoId: string): AcaoFuncionario {
  if (!souExecutorDaOs(os, vinculoId)) return null;
  const faltaRelatorio = os.itens.some(
    (item) => item.vinculoExecutorId === vinculoId && !item.relatorio,
  );
  // Cliente pediu: o passeador precisa aceitar ou recusar
  if (os.status === 'PENDENTE_EXECUTOR') return 'responder';
  if (os.status === 'EXECUTANDO') return faltaRelatorio ? 'registrar' : null;
  if (os.status === 'AGENDADO') {
    if (!horarioPassou(os)) return os.novaDataPor === 'CLIENTE' ? 'responder' : 'iniciar';
    return faltaRelatorio ? 'ja-concluido' : null;
  }
  return null;
}
