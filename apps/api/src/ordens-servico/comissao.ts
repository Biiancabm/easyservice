import { Prisma, StatusOS } from '@prisma/client';

// Itens já feitos: com relatório, ou de um passeio concluído
export const ITEM_CONCLUIDO: Prisma.OrdemServicoItemWhereInput = {
  OR: [
    { relatorio: { isNot: null } },
    { ordemServico: { status: { in: [StatusOS.FINALIZADO, StatusOS.RECEBIDO] } } },
  ],
};

// Grava nos itens a comissão que o passeador tem agora. Só preenche os que ainda não têm:
// depois de gravada, mudar a comissão do passeador não altera o que já foi feito.
export async function gravarComissao(
  tx: Prisma.TransactionClient,
  where: Prisma.OrdemServicoItemWhereInput,
) {
  const itens = await tx.ordemServicoItem.findMany({
    where: { AND: [where, { comissaoPercentual: null }] },
    select: { id: true, vinculoExecutor: { select: { comissaoPercentual: true } } },
  });

  const porComissao = new Map<string, string[]>();
  for (const item of itens) {
    const comissao = item.vinculoExecutor.comissaoPercentual;
    if (comissao === null) continue;
    const chave = comissao.toString();
    porComissao.set(chave, [...(porComissao.get(chave) ?? []), item.id]);
  }
  for (const [comissaoPercentual, ids] of porComissao) {
    await tx.ordemServicoItem.updateMany({
      where: { id: { in: ids } },
      data: { comissaoPercentual },
    });
  }
}
