// Contas de datas da repetição sem data para acabar.
// Somar semanas inteiras mantém o horário porque o Brasil não tem mais horário de verão.

const DIA = 86_400_000;

// Quanto da repetição sem fim já fica marcado na agenda
export const SEMANAS_NA_AGENDA = 8;

export const semanas = (quantidade: number) => quantidade * 7 * DIA;

// Todas as datas até "ate" e, de cada dia da semana, a primeira que ficou de fora
export function expandir(proximas: Date[], intervaloSemanas: number, ate: Date) {
  const datas: Date[] = [];
  const restantes = proximas.map((primeira) => {
    let data = primeira;
    while (data <= ate) {
      datas.push(data);
      data = new Date(data.getTime() + semanas(intervaloSemanas));
    }
    return data;
  });
  const emOrdem = (a: Date, b: Date) => a.getTime() - b.getTime();
  return { datas: datas.sort(emOrdem), proximas: restantes.sort(emOrdem) };
}

// A repetição ainda vai ocupar esse período? Devolve a data em que isso acontece
export function dataNoPeriodo(
  { proximas, intervaloSemanas }: { proximas: Date[]; intervaloSemanas: number },
  inicio: number,
  fim: number,
  duracao: number,
): Date | undefined {
  const passo = semanas(intervaloSemanas);
  for (const proxima of proximas) {
    // Primeira ocorrência que ainda não terminou quando o período começa
    const pular = Math.max(0, Math.floor((inicio - duracao - proxima.getTime()) / passo) + 1);
    const data = proxima.getTime() + pular * passo;
    if (data < fim) return new Date(data);
  }
  return undefined;
}
