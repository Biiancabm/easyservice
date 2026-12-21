// Passeio que se repete toda semana ou a cada 15 dias, até uma data ou sem data para acabar.
// As datas são calculadas aqui, no fuso da pessoa. Com data final, a API recebe a lista pronta;
// sem data final, recebe só o primeiro ciclo e continua sozinha.

export interface Repeticao {
  ativa: boolean;
  intervaloSemanas: 1 | 2;
  dias: number[]; // além do dia da semana da primeira data, que sempre entra
  semFim: boolean;
  ate: string; // aaaa-mm-dd, só quando tem data final
}

export const SEM_REPETICAO: Repeticao = { ativa: false, intervaloSemanas: 1, dias: [], semFim: false, ate: '' };

export const FREQUENCIAS = [
  { intervaloSemanas: 1, nome: 'Toda semana' },
  { intervaloSemanas: 2, nome: 'A cada 15 dias' },
] as const;

export const SEMANAS_NA_AGENDA = 8; // quanto a API já deixa marcado na repetição sem fim

export const MAX_PASSEIOS = 60; // mesmo limite da API

export const DIAS_SEMANA = [
  { curto: 'Dom', nome: 'domingo' },
  { curto: 'Seg', nome: 'segunda' },
  { curto: 'Ter', nome: 'terça' },
  { curto: 'Qua', nome: 'quarta' },
  { curto: 'Qui', nome: 'quinta' },
  { curto: 'Sex', nome: 'sexta' },
  { curto: 'Sáb', nome: 'sábado' },
];

// Datas depois da primeira, no mesmo horário. "inicio" é o valor do campo de data e hora
// (aaaa-mm-ddThh:mm). A semana começa no domingo, como no calendário.
export function datasDaRepeticao(inicio: string, repeticao: Repeticao): Date[] {
  const { ativa, intervaloSemanas, dias, semFim, ate } = repeticao;
  if (!ativa || !inicio || (!semFim && !ate)) return [];
  const primeira = new Date(inicio);
  const fim = new Date(semFim ? inicio : `${ate}T23:59:59`);
  // Sem data para acabar: só até completar o primeiro ciclo
  if (semFim) fim.setDate(fim.getDate() + intervaloSemanas * 7 - 1);

  const datas: Date[] = [];
  // Para um pouco além do limite: o bastante para a tela avisar que passou
  for (let i = 1; datas.length <= MAX_PASSEIOS; i++) {
    const d = new Date(primeira);
    d.setDate(d.getDate() + i);
    if (d > fim) break;
    const semana = Math.floor((primeira.getDay() + i) / 7);
    const diaMarcado = d.getDay() === primeira.getDay() || dias.includes(d.getDay());
    if (diaMarcado && semana % intervaloSemanas === 0) datas.push(d);
  }
  return datas;
}
