import type { OrdemServicoItem } from '../types';

type Comissao = string | number | null | undefined;

// A comissão que vale para um item: a gravada quando o passeio foi concluído ou, se ainda
// não aconteceu, a que o passeador tem hoje. Assim, mudar a comissão não altera o passado.
export function comissaoDoItem(item: OrdemServicoItem, atual: Comissao): number | null {
  const percentual = item.comissaoPercentual ?? atual ?? null;
  return percentual === null ? null : Number(percentual);
}

// Quanto o passeador ganha nesse item
export function ganhoDoItem(item: OrdemServicoItem, atual: Comissao): number {
  return (Number(item.valor) * (comissaoDoItem(item, atual) ?? 0)) / 100;
}

// "40% de comissão", ou "comissão variou no mês (40% e 50%)" se mudou no meio.
// null = nenhuma comissão definida.
export function descricaoComissao(itens: OrdemServicoItem[], atual: Comissao): string | null {
  const percentuais = new Set(itens.map((i) => comissaoDoItem(i, atual)).filter((p) => p !== null));
  if (!percentuais.size && atual !== null && atual !== undefined) percentuais.add(Number(atual));
  const textos = [...percentuais].sort((a, b) => a - b).map((p) => `${p.toLocaleString('pt-BR')}%`);
  if (!textos.length) return null;
  if (textos.length === 1) return `${textos[0]} de comissão`;
  return `comissão variou no mês (${textos.slice(0, -1).join(', ')} e ${textos[textos.length - 1]})`;
}
