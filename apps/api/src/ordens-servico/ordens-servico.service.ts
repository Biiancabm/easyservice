import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PapelVinculo, Prisma, Servico, StatusOS, StatusVinculo, Vinculo } from '@prisma/client';
import { VINCULO_SEGURO } from '../common/selects';
import { PrismaService } from '../prisma/prisma.service';
import { gravarComissao } from './comissao';
import { CreateOrdemServicoDto } from './dto/create-ordem-servico.dto';
import { CreateRelatorioDto } from './dto/create-relatorio.dto';
import { RegistrarPagamentoDto } from './dto/registrar-pagamento.dto';
import { TrocarExecutorDto } from './dto/trocar-executor.dto';
import { UpdateStatusOrdemServicoDto } from './dto/update-status-ordem-servico.dto';

const INCLUDE_PADRAO = {
  vinculoCliente: VINCULO_SEGURO,
  assistido: true,
  itens: {
    include: {
      servico: { include: { camposRelatorio: { orderBy: { ordem: 'asc' as const } } } },
      vinculoExecutor: VINCULO_SEGURO,
      relatorio: { include: { valores: true } },
    },
  },
};

type OrdemCompleta = Prisma.OrdemServicoGetPayload<{ include: typeof INCLUDE_PADRAO }>;

// Passeios que ainda ocupam a agenda (os pedidos sem resposta também seguram o horário)
const STATUS_ABERTOS: StatusOS[] = [
  StatusOS.PENDENTE_CLIENTE,
  StatusOS.PENDENTE_EXECUTOR,
  StatusOS.AGENDADO,
  StatusOS.EXECUTANDO,
];

// Situações sem valor a receber: ficam fora das contas do financeiro
const STATUS_SEM_VALOR: StatusOS[] = [
  StatusOS.CANCELADO,
  StatusOS.RECUSADO,
  StatusOS.PENDENTE_CLIENTE,
  StatusOS.PENDENTE_EXECUTOR,
];

const MINUTO = 60_000;
const SEMANA = 7 * 24 * 60 * MINUTO;

// A comissão de cada item só vai para o administrador e para o próprio passeador
function apresentar(ordem: OrdemCompleta, vinculo: Vinculo) {
  return {
    ...ordem,
    itens: ordem.itens.map(({ comissaoPercentual, ...item }) =>
      vinculo.papel === PapelVinculo.ADMIN || item.vinculoExecutorId === vinculo.id
        ? { ...item, comissaoPercentual }
        : item,
    ),
  };
}

interface PasseioNaAgenda {
  vinculoExecutorId: string;
  inicio: Date;
  minutos: number;
  vinculoClienteId: string;
  assistidoId: string | null;
  ignorarOrdemId?: string;
}

// Quanto tempo o passeador fica ocupado: a soma dos serviços dele nesse passeio
function minutosDoExecutor(
  itens: { vinculoExecutorId: string; servico: { duracaoMinutos: number } }[],
  vinculoExecutorId: string,
) {
  return itens
    .filter((i) => i.vinculoExecutorId === vinculoExecutorId)
    .reduce((total, i) => total + i.servico.duracaoMinutos, 0);
}

@Injectable()
export class OrdensServicoService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    empresaId: string,
    criadoPorId: string,
    vinculoCriador: Vinculo,
    dto: CreateOrdemServicoDto,
  ) {
    // O cliente sempre pede para si mesmo
    const vinculoClienteId =
      vinculoCriador.papel === PapelVinculo.CLIENTE ? vinculoCriador.id : dto.vinculoClienteId;
    if (!vinculoClienteId) {
      throw new BadRequestException('Escolha o cliente');
    }

    const vinculoCliente = await this.prisma.vinculo.findUnique({
      where: { id: vinculoClienteId },
    });
    if (
      !vinculoCliente ||
      vinculoCliente.empresaId !== empresaId ||
      vinculoCliente.papel !== PapelVinculo.CLIENTE ||
      vinculoCliente.status !== StatusVinculo.ATIVO
    ) {
      throw new BadRequestException('Cliente inválido para essa empresa');
    }

    // Funcionário só agenda para os próprios clientes, e sempre como quem vai executar
    if (vinculoCriador.papel === PapelVinculo.EXECUTOR) {
      if (vinculoCliente.vinculoResponsavelId !== vinculoCriador.id) {
        throw new ForbiddenException(
          'Você só pode agendar para os clientes pelos quais é responsável',
        );
      }
      if (dto.itens.some((item) => item.vinculoExecutorId !== vinculoCriador.id)) {
        throw new ForbiddenException(
          'Você só pode agendar atendimentos para você mesmo',
        );
      }
    }

    // Cliente pede ao passeador responsável por ele
    if (vinculoCriador.papel === PapelVinculo.CLIENTE) {
      if (!vinculoCliente.vinculoResponsavelId) {
        throw new BadRequestException(
          'Você ainda não tem um passeador responsável. Fale com a empresa.',
        );
      }
      if (
        dto.itens.some(
          (item) => item.vinculoExecutorId !== vinculoCliente.vinculoResponsavelId,
        )
      ) {
        throw new ForbiddenException('Você só pode pedir ao seu passeador responsável');
      }
    }

    // Quem não criou o pedido precisa aceitar: o passeador aceita o pedido do cliente,
    // o cliente aceita o que o passeador agendou. O que o admin agenda já vale.
    const statusInicial = {
      [PapelVinculo.ADMIN]: StatusOS.AGENDADO,
      [PapelVinculo.EXECUTOR]: StatusOS.PENDENTE_CLIENTE,
      [PapelVinculo.CLIENTE]: StatusOS.PENDENTE_EXECUTOR,
    }[vinculoCriador.papel];

    if (dto.assistidoId) {
      const assistido = await this.prisma.assistido.findUnique({
        where: { id: dto.assistidoId },
      });
      if (
        !assistido ||
        !assistido.ativo ||
        assistido.empresaId !== empresaId ||
        assistido.vinculoClienteId !== vinculoCliente.id
      ) {
        throw new BadRequestException('Esse cadastro não pertence a esse cliente');
      }
    }

    if (new Date(dto.dataAgendada) < new Date()) {
      throw new BadRequestException('A data agendada não pode estar no passado');
    }

    const itensPreparados = await Promise.all(
      dto.itens.map((item) => this.prepararItem(empresaId, vinculoCliente.id, item)),
    );

    const valorTotal = itensPreparados.reduce(
      (total, item) => total + item.valor,
      0,
    );

    const inicio = new Date(dto.dataAgendada);
    const minutosPorExecutor = new Map<string, number>();
    for (const item of itensPreparados) {
      const minutos = minutosPorExecutor.get(item.vinculoExecutorId) ?? 0;
      minutosPorExecutor.set(item.vinculoExecutorId, minutos + item.duracaoMinutos);
    }
    for (const [vinculoExecutorId, minutos] of minutosPorExecutor) {
      await this.garantirHorarioLivre(vinculoCriador, dto.permitirConflito, {
        vinculoExecutorId,
        inicio,
        minutos,
        vinculoClienteId,
        assistidoId: dto.assistidoId ?? null,
      });
    }

    const ordemServico = await this.prisma.ordemServico.create({
      data: {
        empresaId,
        vinculoClienteId,
        status: statusInicial,
        assistidoId: dto.assistidoId,
        dataAgendada: inicio,
        observacoes: dto.observacoes,
        valorTotal,
        criadoPorId,
        itens: {
          create: itensPreparados.map((item) => ({
            servicoId: item.servicoId,
            vinculoExecutorId: item.vinculoExecutorId,
            valor: item.valor,
          })),
        },
      },
      include: INCLUDE_PADRAO,
    });
    return apresentar(ordemServico, vinculoCriador);
  }

  async findAllDaEmpresa(empresaId: string, vinculo: Vinculo) {
    const where = this.buildWhereVisibilidade(empresaId, vinculo);
    const ordens = await this.prisma.ordemServico.findMany({
      where,
      include: INCLUDE_PADRAO,
      orderBy: { dataAgendada: 'desc' },
    });
    return ordens.map((ordem) => apresentar(ordem, vinculo));
  }

  async findOne(empresaId: string, ordemServicoId: string, vinculo: Vinculo) {
    const ordemServico = await this.prisma.ordemServico.findUnique({
      where: { id: ordemServicoId },
      include: INCLUDE_PADRAO,
    });

    if (!ordemServico || ordemServico.empresaId !== empresaId) {
      throw new NotFoundException('Ordem de serviço não encontrada');
    }

    this.garantirVisibilidade(ordemServico, vinculo);
    return apresentar(ordemServico, vinculo);
  }

  async updateStatus(
    empresaId: string,
    ordemServicoId: string,
    vinculo: Vinculo,
    dto: UpdateStatusOrdemServicoDto,
  ) {
    const ordemServico = await this.prisma.ordemServico.findUnique({
      where: { id: ordemServicoId },
      include: INCLUDE_PADRAO,
    });
    if (!ordemServico || ordemServico.empresaId !== empresaId) {
      throw new NotFoundException('Ordem de serviço não encontrada');
    }

    this.garantirTransicaoPermitida(ordemServico, vinculo, dto.status);

    const aceitando =
      dto.status === StatusOS.AGENDADO &&
      (ordemServico.status === StatusOS.PENDENTE_CLIENTE ||
        ordemServico.status === StatusOS.PENDENTE_EXECUTOR);
    if (aceitando && ordemServico.dataAgendada < new Date()) {
      throw new BadRequestException(
        'O horário desse pedido já passou. Recuse e combine uma nova data.',
      );
    }


    // Cancelar um passeio pago faria o dinheiro sumir das contas sem ninguém perceber
    if (ordemServico.pagoEm && STATUS_SEM_VALOR.includes(dto.status)) {
      throw new ConflictException(
        vinculo.papel === PapelVinculo.ADMIN
          ? 'Esse passeio já foi pago. Desfaça o recebimento antes de cancelar.'
          : 'Esse passeio já foi pago. Fale com a empresa para cancelar.',
      );
    }

    // Quem aceita o pedido do cliente confere a própria agenda. No caminho contrário não
    // precisa: o passeador já conferiu quando agendou.
    if (aceitando && ordemServico.status === StatusOS.PENDENTE_EXECUTOR) {
      const executores = new Set(ordemServico.itens.map((i) => i.vinculoExecutorId));
      for (const vinculoExecutorId of executores) {
        await this.garantirHorarioLivre(vinculo, dto.permitirConflito, {
          vinculoExecutorId,
          inicio: ordemServico.dataAgendada,
          minutos: minutosDoExecutor(ordemServico.itens, vinculoExecutorId),
          vinculoClienteId: ordemServico.vinculoClienteId,
          assistidoId: ordemServico.assistidoId,
          ignorarOrdemId: ordemServico.id,
        });
      }
    }

    const atualizada = await this.prisma.$transaction(async (tx) => {
      if (dto.status === StatusOS.FINALIZADO) {
        await gravarComissao(tx, { ordemServicoId });
      }
      return tx.ordemServico.update({
        where: { id: ordemServicoId },
        data: { status: dto.status },
        include: INCLUDE_PADRAO,
      });
    });
    return apresentar(atualizada, vinculo);
  }

  // Admin passa um serviço para outro passeador (ex.: antes de remover alguém da equipe).
  // O valor continua o mesmo: foi o combinado com o cliente.
  async trocarExecutor(
    empresaId: string,
    ordemServicoId: string,
    itemId: string,
    vinculo: Vinculo,
    dto: TrocarExecutorDto,
  ) {
    const ordemServico = await this.prisma.ordemServico.findUnique({
      where: { id: ordemServicoId },
      include: INCLUDE_PADRAO,
    });
    if (!ordemServico || ordemServico.empresaId !== empresaId) {
      throw new NotFoundException('Ordem de serviço não encontrada');
    }
    const item = ordemServico.itens.find((i) => i.id === itemId);
    if (!item) {
      throw new NotFoundException('Item da ordem de serviço não encontrado');
    }
    if (!STATUS_ABERTOS.includes(ordemServico.status) || item.relatorio) {
      throw new BadRequestException('Só dá para trocar o passeador de um passeio que ainda não foi feito');
    }
    if (item.vinculoExecutorId === dto.vinculoExecutorId) {
      throw new BadRequestException('Esse passeador já é o responsável por esse passeio');
    }

    await this.buscarAssociacao(empresaId, item.servico, dto.vinculoExecutorId);
    await this.garantirHorarioLivre(vinculo, dto.permitirConflito, {
      vinculoExecutorId: dto.vinculoExecutorId,
      inicio: ordemServico.dataAgendada,
      minutos: item.servico.duracaoMinutos,
      vinculoClienteId: ordemServico.vinculoClienteId,
      assistidoId: ordemServico.assistidoId,
      ignorarOrdemId: ordemServico.id,
    });

    await this.prisma.ordemServicoItem.update({
      where: { id: itemId },
      data: { vinculoExecutorId: dto.vinculoExecutorId },
    });
    return this.findOne(empresaId, ordemServicoId, vinculo);
  }

  async registrarPagamento(
    empresaId: string,
    ordemServicoId: string,
    dto: RegistrarPagamentoDto,
  ) {
    const ordemServico = await this.prisma.ordemServico.findUnique({
      where: { id: ordemServicoId },
    });
    if (!ordemServico || ordemServico.empresaId !== empresaId) {
      throw new NotFoundException('Ordem de serviço não encontrada');
    }

    if (!dto.pago) {
      return this.prisma.ordemServico.update({
        where: { id: ordemServicoId },
        data: { pagoEm: null, formaPagamento: null },
        include: INCLUDE_PADRAO,
      });
    }

    if (STATUS_SEM_VALOR.includes(ordemServico.status)) {
      throw new BadRequestException(
        'Só um atendimento confirmado tem valor a receber',
      );
    }

    const pagoEm = dto.pagoEm ? new Date(dto.pagoEm) : new Date();
    // Uma pequena folga para diferenças de fuso entre o navegador e o servidor
    if (pagoEm.getTime() > Date.now() + 86_400_000) {
      throw new BadRequestException('A data do recebimento não pode ser no futuro');
    }

    return this.prisma.ordemServico.update({
      where: { id: ordemServicoId },
      data: { pagoEm, formaPagamento: dto.formaPagamento ?? null },
      include: INCLUDE_PADRAO,
    });
  }

  async criarRelatorio(
    empresaId: string,
    ordemServicoId: string,
    itemId: string,
    vinculo: Vinculo,
    dto: CreateRelatorioDto,
  ) {
    const ordemServico = await this.prisma.ordemServico.findUnique({
      where: { id: ordemServicoId },
      include: INCLUDE_PADRAO,
    });
    if (!ordemServico || ordemServico.empresaId !== empresaId) {
      throw new NotFoundException('Ordem de serviço não encontrada');
    }

    const item = ordemServico.itens.find((i) => i.id === itemId);
    if (!item) {
      throw new NotFoundException('Item da ordem de serviço não encontrado');
    }

    if (
      vinculo.papel !== PapelVinculo.ADMIN &&
      item.vinculoExecutorId !== vinculo.id
    ) {
      throw new ForbiddenException(
        'Só o executor designado pode preencher esse relatório',
      );
    }

    // Pode registrar com o atendimento em andamento, ou depois do horário marcado
    // quando o profissional fez o serviço mas não apertou "iniciar" ("já concluído")
    const emAndamento = ordemServico.status === StatusOS.EXECUTANDO;
    const jaConcluidoSemIniciar =
      ordemServico.status === StatusOS.AGENDADO &&
      ordemServico.dataAgendada <= new Date();
    if (!emAndamento && !jaConcluidoSemIniciar) {
      throw new BadRequestException(
        'O relatório só pode ser registrado com o atendimento em andamento ou depois do horário marcado',
      );
    }

    if (new Date(dto.horaFim) <= new Date(dto.horaInicio)) {
      throw new BadRequestException('O horário de fim precisa ser depois do início');
    }

    if (item.relatorio) {
      throw new BadRequestException('Esse item já tem um relatório registrado');
    }

    const camposDoServico = item.servico.camposRelatorio;
    const valoresPorCampo = new Map((dto.valores ?? []).map((v) => [v.campoId, v.valor]));

    for (const campo of camposDoServico) {
      if (campo.obrigatorio && !valoresPorCampo.get(campo.id)?.trim()) {
        throw new BadRequestException(`O campo "${campo.rotulo}" é obrigatório`);
      }
    }

    const idsCamposValidos = new Set(camposDoServico.map((c) => c.id));
    for (const campoId of valoresPorCampo.keys()) {
      if (!idsCamposValidos.has(campoId)) {
        throw new BadRequestException('Campo de relatório inválido para esse serviço');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.relatorio.create({
        data: {
          ordemServicoItemId: itemId,
          horaInicio: new Date(dto.horaInicio),
          horaFim: new Date(dto.horaFim),
          observacoes: dto.observacoes,
          fotos: dto.fotos ?? [],
          valores: {
            create: Array.from(valoresPorCampo.entries()).map(([campoId, valor]) => ({
              campoId,
              valor,
            })),
          },
        },
      });
      await gravarComissao(tx, { id: itemId });

      const semRelatorio = await tx.ordemServicoItem.count({
        where: { ordemServicoId, relatorio: null },
      });
      if (semRelatorio === 0) {
        await tx.ordemServico.update({
          where: { id: ordemServicoId },
          data: { status: StatusOS.FINALIZADO },
        });
      }
    });

    return this.findOne(empresaId, ordemServicoId, vinculo);
  }

  private async prepararItem(
    empresaId: string,
    vinculoClienteId: string,
    item: { servicoId: string; vinculoExecutorId: string },
  ) {
    const servico = await this.prisma.servico.findUnique({
      where: { id: item.servicoId },
    });
    if (!servico || servico.empresaId !== empresaId || !servico.ativo || !servico.aprovado) {
      throw new BadRequestException(
        `Serviço ${item.servicoId} inválido para essa empresa`,
      );
    }

    const associacao = await this.buscarAssociacao(empresaId, servico, item.vinculoExecutorId);

    const precoCliente = await this.prisma.precoCliente.findUnique({
      where: { vinculoClienteId_servicoId: { vinculoClienteId, servicoId: servico.id } },
    });

    // Vale o preço combinado com o cliente; sem ele, o preço próprio do passeador
    // (aprovado pelo admin); sem os dois, o do catálogo
    return {
      servicoId: item.servicoId,
      vinculoExecutorId: item.vinculoExecutorId,
      valor: Number(precoCliente?.valor ?? associacao.valor ?? servico.valor),
      duracaoMinutos: servico.duracaoMinutos,
    };
  }

  // Confere se o passeador está ativo na empresa e faz esse serviço
  private async buscarAssociacao(empresaId: string, servico: Servico, vinculoExecutorId: string) {
    const vinculoExecutor = await this.prisma.vinculo.findUnique({
      where: { id: vinculoExecutorId },
    });
    if (
      !vinculoExecutor ||
      vinculoExecutor.empresaId !== empresaId ||
      vinculoExecutor.papel !== PapelVinculo.EXECUTOR ||
      vinculoExecutor.status !== StatusVinculo.ATIVO
    ) {
      throw new BadRequestException(
        `Executor ${vinculoExecutorId} inválido para essa empresa`,
      );
    }

    const associacao = await this.prisma.executorServico.findUnique({
      where: {
        vinculoExecutorId_servicoId: {
          vinculoExecutorId,
          servicoId: servico.id,
        },
      },
    });
    if (!associacao) {
      throw new BadRequestException(
        `Esse executor não está habilitado para o serviço ${servico.nome}`,
      );
    }
    return associacao;
  }

  // Dois passeios do mesmo passeador no mesmo horário: o cliente precisa escolher outro;
  // o admin e o passeador são avisados e podem confirmar (passeio em grupo existe).
  private async garantirHorarioLivre(
    quemPede: Vinculo,
    permitirConflito: boolean | undefined,
    passeio: PasseioNaAgenda,
  ) {
    const ehCliente = quemPede.papel === PapelVinculo.CLIENTE;
    if (permitirConflito && !ehCliente) return;

    const conflitos = await this.buscarConflitos(passeio);
    if (!conflitos.length) return;

    // O cliente não fica sabendo quem são os outros clientes
    if (ehCliente) {
      throw new ConflictException({
        message: 'Esse horário não está disponível. Escolha outro.',
        codigo: 'CONFLITO_HORARIO',
      });
    }
    const passeador = conflitos[0].itens.find(
      (i) => i.vinculoExecutorId === passeio.vinculoExecutorId,
    )!.vinculoExecutor.user.nome;
    throw new ConflictException({
      message: `${passeador} já tem passeio marcado nesse horário.`,
      codigo: 'CONFLITO_HORARIO',
      conflitos: conflitos.map((o) => ({
        ordemServicoId: o.id,
        dataAgendada: o.dataAgendada,
        cliente: o.vinculoCliente.user.nome,
        assistido: o.assistido?.nome ?? null,
      })),
    });
  }

  private async buscarConflitos(passeio: PasseioNaAgenda) {
    const inicio = passeio.inicio.getTime();
    const fim = inicio + passeio.minutos * MINUTO;
    const candidatas = await this.prisma.ordemServico.findMany({
      where: {
        id: { not: passeio.ignorarOrdemId },
        status: { in: STATUS_ABERTOS },
        dataAgendada: { gt: new Date(inicio - SEMANA), lt: new Date(fim) },
        itens: { some: { vinculoExecutorId: passeio.vinculoExecutorId } },
      },
      include: INCLUDE_PADRAO,
      orderBy: { dataAgendada: 'asc' },
    });

    return candidatas.filter((outra) => {
      // Dois pets do mesmo cliente passeiam juntos: não é conflito
      const outroPetDoMesmoCliente =
        outra.vinculoClienteId === passeio.vinculoClienteId &&
        outra.assistidoId !== passeio.assistidoId;
      if (outroPetDoMesmoCliente) return false;
      const minutos = minutosDoExecutor(outra.itens, passeio.vinculoExecutorId);
      return outra.dataAgendada.getTime() + minutos * MINUTO > inicio;
    });
  }

  private buildWhereVisibilidade(empresaId: string, vinculo: Vinculo) {
    if (vinculo.papel === PapelVinculo.ADMIN) {
      return { empresaId };
    }
    if (vinculo.papel === PapelVinculo.CLIENTE) {
      return { empresaId, vinculoClienteId: vinculo.id };
    }
    return {
      empresaId,
      itens: { some: { vinculoExecutorId: vinculo.id } },
    };
  }

  private garantirVisibilidade(
    ordemServico: { vinculoClienteId: string; itens: { vinculoExecutorId: string }[] },
    vinculo: Vinculo,
  ) {
    if (vinculo.papel === PapelVinculo.ADMIN) return;
    if (
      vinculo.papel === PapelVinculo.CLIENTE &&
      ordemServico.vinculoClienteId === vinculo.id
    ) {
      return;
    }
    if (
      vinculo.papel === PapelVinculo.EXECUTOR &&
      ordemServico.itens.some((item) => item.vinculoExecutorId === vinculo.id)
    ) {
      return;
    }
    throw new ForbiddenException('Você não tem acesso a essa ordem de serviço');
  }

  private garantirTransicaoPermitida(
    ordemServico: {
      status: StatusOS;
      vinculoClienteId: string;
      itens: { vinculoExecutorId: string }[];
    },
    vinculo: Vinculo,
    novoStatus: StatusOS,
  ) {
    if (vinculo.papel === PapelVinculo.ADMIN) return;

    const envolvido =
      vinculo.papel === PapelVinculo.CLIENTE
        ? ordemServico.vinculoClienteId === vinculo.id
        : vinculo.papel === PapelVinculo.EXECUTOR &&
          ordemServico.itens.some((item) => item.vinculoExecutorId === vinculo.id);

    const permitidas = TRANSICOES[vinculo.papel]?.[ordemServico.status] ?? [];
    if (envolvido && permitidas.includes(novoStatus)) return;

    throw new ForbiddenException('Você não pode fazer essa mudança agora');
  }
}

// O que cliente e passeador podem fazer a partir de cada status (o admin pode tudo).
// Quem não criou o pedido é quem aceita ou recusa; quem criou pode desistir.
const TRANSICOES: Partial<Record<PapelVinculo, Partial<Record<StatusOS, StatusOS[]>>>> = {
  [PapelVinculo.CLIENTE]: {
    [StatusOS.PENDENTE_CLIENTE]: [StatusOS.AGENDADO, StatusOS.RECUSADO],
    [StatusOS.PENDENTE_EXECUTOR]: [StatusOS.CANCELADO],
    [StatusOS.AGENDADO]: [StatusOS.CANCELADO],
  },
  [PapelVinculo.EXECUTOR]: {
    [StatusOS.PENDENTE_EXECUTOR]: [StatusOS.AGENDADO, StatusOS.RECUSADO],
    [StatusOS.PENDENTE_CLIENTE]: [StatusOS.CANCELADO],
    [StatusOS.AGENDADO]: [StatusOS.EXECUTANDO, StatusOS.CANCELADO],
    [StatusOS.EXECUTANDO]: [StatusOS.CANCELADO],
  },
};
