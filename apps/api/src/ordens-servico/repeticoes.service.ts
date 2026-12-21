import { Injectable, Logger } from '@nestjs/common';
import { StatusOS, StatusVinculo } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { expandir, semanas, SEMANAS_NA_AGENDA } from './repeticao';

@Injectable()
export class RepeticoesService {
  private readonly logger = new Logger(RepeticoesService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Mantém as próximas semanas marcadas nas repetições sem data para acabar.
  // Roda quando alguém da empresa abre a agenda, então não precisa de tarefa agendada no servidor.
  async renovar(empresaId: string) {
    const ate = new Date(Date.now() + semanas(SEMANAS_NA_AGENDA));
    const confirmadas = await this.prisma.repeticao.findMany({ where: { empresaId, confirmada: true } });
    for (const { id, proximas } of confirmadas) {
      if (!proximas.some((d) => d <= ate)) continue;
      try {
        await this.renovarUma(id, ate);
      } catch (erro) {
        // A agenda abre mesmo assim; a próxima abertura tenta de novo
        this.logger.error(`Não foi possível renovar a repetição ${id}`, erro);
      }
    }
  }

  private async renovarUma(id: string, ate: Date) {
    const repeticao = await this.prisma.repeticao.findUnique({
      where: { id },
      include: {
        vinculoCliente: true,
        assistidos: true,
        itens: {
          include: {
            vinculoExecutor: true,
            servico: { include: { executores: true, precosPorCliente: true } },
          },
        },
      },
    });
    if (!repeticao) return;

    const { vinculoClienteId } = repeticao;
    const pets = repeticao.assistidos.filter((a) => a.ativo);
    const alguemSaiu = [repeticao.vinculoCliente, ...repeticao.itens.map((i) => i.vinculoExecutor)].some(
      (v) => v.status !== StatusVinculo.ATIVO,
    );
    // Sem o cliente, o passeador ou nenhum dos pets, a repetição acaba
    if (alguemSaiu || (repeticao.assistidos.length && !pets.length)) {
      await this.prisma.repeticao.deleteMany({ where: { id } });
      return;
    }

    // O preço é o de hoje: o que mudou desde o começo vale para os passeios novos
    const itens = repeticao.itens.map(({ servicoId, vinculoExecutorId, servico }) => {
      const preco =
        servico.precosPorCliente.find((p) => p.vinculoClienteId === vinculoClienteId)?.valor ??
        servico.executores.find((e) => e.vinculoExecutorId === vinculoExecutorId)?.valor ??
        servico.valor;
      return { servicoId, vinculoExecutorId, valor: preco.mul(Math.max(1, pets.length)).toNumber() };
    });

    const { datas, proximas } = expandir(repeticao.proximas, repeticao.intervaloSemanas, ate);
    const agora = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Duas pessoas abrindo a agenda juntas: só a primeira cria os passeios
      const { count } = await tx.repeticao.updateMany({
        where: { id, proximas: { equals: repeticao.proximas } },
        data: { proximas },
      });
      if (!count) return;
      for (const dataAgendada of datas.filter((d) => d > agora)) {
        await tx.ordemServico.create({
          data: {
            empresaId: repeticao.empresaId,
            vinculoClienteId,
            status: StatusOS.AGENDADO,
            dataAgendada,
            serieId: id,
            observacoes: repeticao.observacoes,
            criadoPorId: repeticao.criadoPorId,
            valorTotal: itens.reduce((total, item) => total + item.valor, 0),
            assistidos: { connect: pets.map((p) => ({ id: p.id })) },
            itens: { create: itens },
          },
        });
      }
    });
  }
}
