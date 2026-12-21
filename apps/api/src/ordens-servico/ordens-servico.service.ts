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
import { randomUUID } from 'crypto';
import { gravarComissao } from './comissao';
import { dataNoPeriodo, expandir, semanas, SEMANAS_NA_AGENDA } from './repeticao';
import { RepeticoesService } from './repeticoes.service';
import { CreateOrdemServicoDto } from './dto/create-ordem-servico.dto';
import { CreateRelatorioDto } from './dto/create-relatorio.dto';
import { RegistrarPagamentoDto } from './dto/registrar-pagamento.dto';
import { RemarcarDto, ResponderRemarcacaoDto } from './dto/remarcar.dto';
import { TrocarExecutorDto } from './dto/trocar-executor.dto';
import { UpdateStatusOrdemServicoDto } from './dto/update-status-ordem-servico.dto';

const INCLUDE_PADRAO = {
  vinculoCliente: VINCULO_SEGURO,
  assistidos: { orderBy: { nome: 'asc' as const } },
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

// Respostas que podem valer para toda a repetição de uma vez
const STATUS_EM_SERIE: StatusOS[] = [StatusOS.AGENDADO, StatusOS.RECUSADO, StatusOS.CANCELADO];

// Ainda não começou: dá para mudar a data
const STATUS_REMARCAVEIS: StatusOS[] = [
  StatusOS.PENDENTE_CLIENTE,
  StatusOS.PENDENTE_EXECUTOR,
  StatusOS.AGENDADO,
];

const SEM_PROPOSTA = { novaData: null, novaDataPor: null };

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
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
  assistidoIds: string[];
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly repeticoes: RepeticoesService,
  ) {}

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

    const assistidoIds = dto.assistidoIds ?? [];
    const validos = await this.prisma.assistido.count({
      where: { id: { in: assistidoIds }, ativo: true, empresaId, vinculoClienteId: vinculoCliente.id },
    });
    if (validos !== assistidoIds.length) {
      throw new BadRequestException('Algum dos pets não pertence a esse cliente');
    }

    const cicloInicial = [dto.dataAgendada, ...(dto.repeticoes ?? [])]
      .map((d) => new Date(d))
      .sort((a, b) => a.getTime() - b.getTime());
    if (cicloInicial[0] < new Date()) {
      throw new BadRequestException('A data agendada não pode estar no passado');
    }
    if (cicloInicial.some((d, i) => i > 0 && d.getTime() === cicloInicial[i - 1].getTime())) {
      throw new BadRequestException('Há datas repetidas nesse agendamento');
    }

    // Sem data para acabar: já marca as próximas semanas e guarda de onde continuar
    const intervaloSemanas = dto.semFimACadaSemanas;
    let datas = cicloInicial;
    let proximas: Date[] = [];
    if (intervaloSemanas) {
      const inicio = cicloInicial[0].getTime();
      if (cicloInicial.some((d) => d.getTime() >= inicio + semanas(intervaloSemanas))) {
        throw new BadRequestException('As datas passam do primeiro ciclo da repetição');
      }
      const ate = new Date(Math.max(inicio, Date.now()) + semanas(SEMANAS_NA_AGENDA));
      ({ datas, proximas } = expandir(cicloInicial, intervaloSemanas, ate));
    }

    // O preço é por pet: dois pets no mesmo passeio valem duas vezes o serviço
    const quantidade = Math.max(1, assistidoIds.length);
    const itensPreparados = await Promise.all(
      dto.itens.map((item) => this.prepararItem(empresaId, vinculoCliente.id, item, quantidade)),
    );

    const valorTotal = itensPreparados.reduce(
      (total, item) => total + item.valor,
      0,
    );

    const minutosPorExecutor = new Map<string, number>();
    for (const item of itensPreparados) {
      const minutos = minutosPorExecutor.get(item.vinculoExecutorId) ?? 0;
      minutosPorExecutor.set(item.vinculoExecutorId, minutos + item.duracaoMinutos);
    }
    await this.garantirHorariosLivres(
      vinculoCriador,
      dto.permitirConflito,
      datas.flatMap((inicio) =>
        [...minutosPorExecutor].map(([vinculoExecutorId, minutos]) => ({
          vinculoExecutorId,
          inicio,
          minutos,
          vinculoClienteId,
          assistidoIds,
        })),
      ),
    );

    // Na repetição, ou entram todos ou nenhum
    const serieId = datas.length > 1 ? randomUUID() : null;
    const criarRepeticao =
      serieId && intervaloSemanas
        ? [
            this.prisma.repeticao.create({
              data: {
                id: serieId,
                empresaId,
                vinculoClienteId,
                criadoPorId,
                intervaloSemanas,
                proximas,
                confirmada: statusInicial === StatusOS.AGENDADO,
                observacoes: dto.observacoes,
                assistidos: { connect: assistidoIds.map((id) => ({ id })) },
                itens: {
                  create: itensPreparados.map(({ servicoId, vinculoExecutorId }) => ({ servicoId, vinculoExecutorId })),
                },
              },
            }),
          ]
        : [];
    const [primeira] = await this.prisma.$transaction([
      ...datas.map((dataAgendada) =>
        this.prisma.ordemServico.create({
          data: {
            empresaId,
            vinculoClienteId,
            status: statusInicial,
            assistidos: { connect: assistidoIds.map((id) => ({ id })) },
            dataAgendada,
            serieId,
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
        }),
      ),
      ...criarRepeticao,
    ]);
    return { ...apresentar(primeira as OrdemCompleta, vinculoCriador), quantidade: datas.length };
  }

  async findAllDaEmpresa(empresaId: string, vinculo: Vinculo) {
    await this.repeticoes.renovar(empresaId);
    const where = this.buildWhereVisibilidade(empresaId, vinculo);
    const ordens = await this.prisma.ordemServico.findMany({
      where,
      include: INCLUDE_PADRAO,
      orderBy: { dataAgendada: 'desc' },
    });
    return ordens.map((ordem) => apresentar(ordem, vinculo));
  }

  async findOne(empresaId: string, ordemServicoId: string, vinculo: Vinculo) {
    const ordemServico = await this.buscar(empresaId, ordemServicoId);
    this.garantirVisibilidade(ordemServico, vinculo);
    const [contato, seguintes, semFim] = await Promise.all([
      this.buscarContato(ordemServico, vinculo),
      this.contarSeguintes(ordemServico, vinculo),
      this.buscarSemFim(ordemServico, vinculo),
    ]);
    return {
      ...apresentar(ordemServico, vinculo),
      contato,
      seguintes,
      semFimACadaSemanas: semFim?.intervaloSemanas ?? null,
    };
  }

  private async buscar(empresaId: string, ordemServicoId: string) {
    const ordemServico = await this.prisma.ordemServico.findUnique({
      where: { id: ordemServicoId },
      include: INCLUDE_PADRAO,
    });
    if (!ordemServico || ordemServico.empresaId !== empresaId) {
      throw new NotFoundException('Ordem de serviço não encontrada');
    }
    return ordemServico;
  }

  // Telefone e endereço do cliente: o admin sempre vê; o passeador, só enquanto o passeio está aberto
  private async buscarContato(ordemServico: OrdemCompleta, vinculo: Vinculo) {
    const podeVer =
      vinculo.papel === PapelVinculo.ADMIN ||
      (vinculo.papel === PapelVinculo.EXECUTOR && STATUS_ABERTOS.includes(ordemServico.status));
    if (!podeVer) return null;
    return this.prisma.user.findUnique({
      where: { id: ordemServico.vinculoCliente.userId },
      select: { telefone: true, endereco: true, instrucoesAcesso: true },
    });
  }

  // Os próximos da mesma repetição, na mesma situação deste (o passeador só mexe nos dele)
  private whereSeguintes(ordemServico: OrdemCompleta, vinculo: Vinculo): Prisma.OrdemServicoWhereInput {
    return {
      ...this.buildWhereVisibilidade(ordemServico.empresaId, vinculo),
      serieId: ordemServico.serieId,
      status: ordemServico.status,
      dataAgendada: { gt: ordemServico.dataAgendada },
    };
  }

  private async contarSeguintes(ordemServico: OrdemCompleta, vinculo: Vinculo) {
    if (!ordemServico.serieId || !STATUS_REMARCAVEIS.includes(ordemServico.status)) return 0;
    return this.prisma.ordemServico.count({ where: this.whereSeguintes(ordemServico, vinculo) });
  }

  // A repetição sem data para acabar desse passeio, se a pessoa pode mexer nela.
  // Um passeador que só cobre um dia não decide pela repetição inteira.
  private async buscarSemFim(ordemServico: OrdemCompleta, vinculo: Vinculo) {
    if (!ordemServico.serieId || !STATUS_REMARCAVEIS.includes(ordemServico.status)) return null;
    return this.prisma.repeticao.findFirst({
      where: {
        id: ordemServico.serieId,
        ...(vinculo.papel === PapelVinculo.EXECUTOR
          ? { itens: { some: { vinculoExecutorId: vinculo.id } } }
          : {}),
      },
    });
  }

  async updateStatus(
    empresaId: string,
    ordemServicoId: string,
    vinculo: Vinculo,
    dto: UpdateStatusOrdemServicoDto,
  ) {
    const ordemServico = await this.buscar(empresaId, ordemServicoId);
    this.garantirTransicaoPermitida(ordemServico, vinculo, dto.status);

    const ordens = [ordemServico];
    if (dto.serie) {
      if (
        !ordemServico.serieId ||
        !STATUS_REMARCAVEIS.includes(ordemServico.status) ||
        !STATUS_EM_SERIE.includes(dto.status)
      ) {
        throw new BadRequestException('Essa mudança não pode ser feita em toda a repetição');
      }
      ordens.push(
        ...(await this.prisma.ordemServico.findMany({
          where: this.whereSeguintes(ordemServico, vinculo),
          include: INCLUDE_PADRAO,
          orderBy: { dataAgendada: 'asc' },
        })),
      );
    }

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
    if (STATUS_SEM_VALOR.includes(dto.status) && ordens.some((o) => o.pagoEm)) {
      const oque = ordens.length > 1 ? 'Um desses passeios já foi pago.' : 'Esse passeio já foi pago.';
      throw new ConflictException(
        vinculo.papel === PapelVinculo.ADMIN
          ? `${oque} Desfaça o recebimento antes de cancelar.`
          : `${oque} Fale com a empresa para cancelar.`,
      );
    }

    // Os seguintes da repetição são mais tarde: se este está no prazo, eles também estão
    if (
      vinculo.papel === PapelVinculo.CLIENTE &&
      ordemServico.status === StatusOS.AGENDADO &&
      dto.status === StatusOS.CANCELADO
    ) {
      await this.garantirPrazoDeCancelamento(empresaId, ordemServico.dataAgendada);
    }

    // Quem aceita o pedido do cliente confere a própria agenda. No caminho contrário não
    // precisa: o passeador já conferiu quando agendou.
    if (aceitando && ordemServico.status === StatusOS.PENDENTE_EXECUTOR) {
      await this.garantirHorariosLivres(
        vinculo,
        dto.permitirConflito,
        ordens.flatMap((o) => this.naAgenda(o, o.dataAgendada)),
      );
    }

    const encerrando = dto.status === StatusOS.RECUSADO || dto.status === StatusOS.CANCELADO;
    const semFim = dto.serie ? await this.buscarSemFim(ordemServico, vinculo) : null;

    await this.prisma.$transaction(async (tx) => {
      // Para a repetição antes de cancelar: assim não nasce passeio novo no meio do caminho
      if (semFim && encerrando) {
        await tx.repeticao.deleteMany({ where: { id: semFim.id } });
      }
      if (dto.status === StatusOS.FINALIZADO) {
        await gravarComissao(tx, { ordemServicoId });
      }
      await tx.ordemServico.updateMany({
        where: semFim
          ? { OR: [{ id: ordemServicoId }, this.whereSeguintes(ordemServico, vinculo)] }
          : { id: { in: ordens.map((o) => o.id) } },
        data: { status: dto.status, ...SEM_PROPOSTA },
      });
      if (ordemServico.serieId && (aceitando || encerrando)) {
        await this.acompanharRepeticao(tx, ordemServico.serieId, !!semFim && aceitando);
      }
    });
    return this.findOne(empresaId, ordemServicoId, vinculo);
  }

  // Repetição sem fim: sem nenhum passeio aberto ela acaba; sem nenhum esperando resposta, está confirmada
  private async acompanharRepeticao(tx: Prisma.TransactionClient, serieId: string, aceitouTodos: boolean) {
    const abertos = await tx.ordemServico.findMany({
      where: { serieId, status: { in: STATUS_ABERTOS } },
      select: { status: true },
    });
    if (!abertos.length) {
      await tx.repeticao.deleteMany({ where: { id: serieId } });
      return;
    }
    const esperando = abertos.some(
      (o) => o.status === StatusOS.PENDENTE_CLIENTE || o.status === StatusOS.PENDENTE_EXECUTOR,
    );
    if (aceitouTodos || !esperando) {
      await tx.repeticao.updateMany({ where: { id: serieId }, data: { confirmada: true } });
    }
  }

  private async garantirPrazoDeCancelamento(empresaId: string, dataAgendada: Date) {
    const { prazoCancelamentoHoras: prazo } = await this.prisma.empresa.findUniqueOrThrow({
      where: { id: empresaId },
    });
    if (prazo && dataAgendada.getTime() - Date.now() < prazo * HORA) {
      throw new ConflictException(
        `Dá para cancelar pelo app até ${prazo} ${prazo === 1 ? 'hora' : 'horas'} antes. Fale com a empresa.`,
      );
    }
  }

  // Muda o dia ou o horário. O admin muda na hora. Entre cliente e passeador:
  // - quem fez um pedido ainda sem resposta só corrige a data;
  // - quem devia responder um pedido pode sugerir outra data, e aí o outro lado é quem aceita;
  // - em um passeio já confirmado, a nova data fica como proposta e a atual vale até o outro aceitar.
  async remarcar(empresaId: string, ordemServicoId: string, vinculo: Vinculo, dto: RemarcarDto) {
    const ordemServico = await this.buscar(empresaId, ordemServicoId);
    this.garantirVisibilidade(ordemServico, vinculo);
    if (!STATUS_REMARCAVEIS.includes(ordemServico.status) || ordemServico.itens.some((i) => i.relatorio)) {
      throw new BadRequestException('Só dá para remarcar um passeio que ainda não começou');
    }
    const novaData = new Date(dto.dataAgendada);
    if (novaData < new Date()) {
      throw new BadRequestException('A nova data não pode estar no passado');
    }
    if (novaData.getTime() === ordemServico.dataAgendada.getTime()) {
      throw new BadRequestException('O passeio já está marcado para esse dia e horário');
    }
    await this.garantirHorariosLivres(vinculo, dto.permitirConflito, this.naAgenda(ordemServico, novaData));

    const { papel } = vinculo;
    let data: Prisma.OrdemServicoUpdateInput;
    if (papel === PapelVinculo.ADMIN) {
      data = { dataAgendada: novaData, ...SEM_PROPOSTA };
    } else if (ordemServico.status === StatusOS.AGENDADO) {
      data = { novaData, novaDataPor: papel };
    } else {
      data = {
        dataAgendada: novaData,
        status: papel === PapelVinculo.CLIENTE ? StatusOS.PENDENTE_EXECUTOR : StatusOS.PENDENTE_CLIENTE,
      };
    }
    await this.prisma.ordemServico.update({ where: { id: ordemServicoId }, data });
    return this.findOne(empresaId, ordemServicoId, vinculo);
  }

  async responderRemarcacao(
    empresaId: string,
    ordemServicoId: string,
    vinculo: Vinculo,
    dto: ResponderRemarcacaoDto,
  ) {
    const ordemServico = await this.buscar(empresaId, ordemServicoId);
    this.garantirVisibilidade(ordemServico, vinculo);
    const { novaData, novaDataPor } = ordemServico;
    if (!novaData) {
      throw new BadRequestException('Não há uma nova data esperando resposta');
    }
    if (dto.aceitar) {
      if (novaDataPor === vinculo.papel) {
        throw new ForbiddenException('Quem propôs a nova data não pode aceitá-la');
      }
      if (novaData < new Date()) {
        throw new BadRequestException('A nova data já passou. Recuse e combine outra.');
      }
      // O cliente aceita o que o passeador propôs: ele já conferiu a agenda ao propor
      if (vinculo.papel !== PapelVinculo.CLIENTE) {
        await this.garantirHorariosLivres(vinculo, dto.permitirConflito, this.naAgenda(ordemServico, novaData));
      }
    }
    await this.prisma.ordemServico.update({
      where: { id: ordemServicoId },
      data: dto.aceitar ? { dataAgendada: novaData, ...SEM_PROPOSTA } : SEM_PROPOSTA,
    });
    return this.findOne(empresaId, ordemServicoId, vinculo);
  }

  // O que esse passeio ocuparia na agenda de cada passeador, começando em "inicio"
  private naAgenda(ordemServico: OrdemCompleta, inicio: Date): PasseioNaAgenda[] {
    return [...new Set(ordemServico.itens.map((i) => i.vinculoExecutorId))].map((vinculoExecutorId) => ({
      vinculoExecutorId,
      inicio,
      minutos: minutosDoExecutor(ordemServico.itens, vinculoExecutorId),
      vinculoClienteId: ordemServico.vinculoClienteId,
      assistidoIds: ordemServico.assistidos.map((a) => a.id),
      ignorarOrdemId: ordemServico.id,
    }));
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
    const ordemServico = await this.buscar(empresaId, ordemServicoId);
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

    // Os próximos da repetição em que o mesmo passeador faz esse serviço
    const { serieId } = ordemServico;
    const mesmoItem = { servicoId: item.servicoId, vinculoExecutorId: item.vinculoExecutorId, relatorio: null };
    const seguintes =
      dto.serie && serieId
        ? await this.prisma.ordemServico.findMany({
            where: {
              serieId,
              status: { in: STATUS_REMARCAVEIS },
              dataAgendada: { gt: ordemServico.dataAgendada },
              itens: { some: mesmoItem },
            },
            include: INCLUDE_PADRAO,
          })
        : [];
    await this.garantirHorariosLivres(
      vinculo,
      dto.permitirConflito,
      [ordemServico, ...seguintes].map((o) => ({
        vinculoExecutorId: dto.vinculoExecutorId,
        inicio: o.dataAgendada,
        minutos: item.servico.duracaoMinutos,
        vinculoClienteId: o.vinculoClienteId,
        assistidoIds: o.assistidos.map((a) => a.id),
        ignorarOrdemId: o.id,
      })),
    );

    const { vinculoExecutorId } = dto;
    await this.prisma.$transaction(async (tx) => {
      await tx.ordemServicoItem.update({ where: { id: itemId }, data: { vinculoExecutorId } });
      if (!dto.serie || !serieId) return;
      await tx.ordemServicoItem.updateMany({
        where: { ...mesmoItem, ordemServicoId: { in: seguintes.map((o) => o.id) } },
        data: { vinculoExecutorId },
      });
      // Nos que ainda vão ser criados: se esse dia já era de um substituto, troca quem faz o serviço
      const { servicoId } = item;
      const { count } = await tx.repeticaoItem.updateMany({
        where: { repeticaoId: serieId, servicoId, vinculoExecutorId: item.vinculoExecutorId },
        data: { vinculoExecutorId },
      });
      if (!count) {
        await tx.repeticaoItem.updateMany({ where: { repeticaoId: serieId, servicoId }, data: { vinculoExecutorId } });
      }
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
    const ordemServico = await this.buscar(empresaId, ordemServicoId);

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
    quantidade: number,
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
    const preco = precoCliente?.valor ?? associacao.valor ?? servico.valor;
    return {
      servicoId: item.servicoId,
      vinculoExecutorId: item.vinculoExecutorId,
      valor: preco.mul(quantidade).toNumber(),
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
  private async garantirHorariosLivres(
    quemPede: Vinculo,
    permitirConflito: boolean | undefined,
    passeios: PasseioNaAgenda[],
  ) {
    const ehCliente = quemPede.papel === PapelVinculo.CLIENTE;
    if (permitirConflito && !ehCliente) return;

    const conflitos = await this.buscarConflitos(passeios);
    if (!conflitos.length) return;

    // Quais das datas pedidas não dão (importa na repetição)
    const horarios = [...new Set(conflitos.map((c) => c.passeio.inicio.toISOString()))];

    // O cliente não fica sabendo quem são os outros clientes
    if (ehCliente) {
      throw new ConflictException({
        message:
          horarios.length > 1
            ? 'Alguns desses horários não estão disponíveis.'
            : 'Esse horário não está disponível. Escolha outro.',
        codigo: 'CONFLITO_HORARIO',
        horarios,
      });
    }
    const passeador = conflitos[0].ordem.itens.find(
      (i) => i.vinculoExecutorId === conflitos[0].passeio.vinculoExecutorId,
    )!.vinculoExecutor.user.nome;
    throw new ConflictException({
      message:
        horarios.length > 1
          ? `${passeador} já tem passeio marcado em ${horarios.length} desses horários.`
          : `${passeador} já tem passeio marcado nesse horário.`,
      codigo: 'CONFLITO_HORARIO',
      horarios,
      conflitos: conflitos.map(({ ordem, ocupado }) => ({
        dataAgendada: ocupado,
        cliente: ordem.vinculoCliente.user.nome,
        assistido: ordem.assistidos.map((a) => a.nome).join(', ') || null,
      })),
    });
  }

  // Uma consulta só para todas as datas; a comparação de horários é feita aqui
  private async buscarConflitos(passeios: PasseioNaAgenda[]) {
    const inicios = passeios.map((p) => p.inicio.getTime());
    const fins = passeios.map((p) => p.inicio.getTime() + p.minutos * MINUTO);
    const periodo = { gt: new Date(Math.min(...inicios) - SEMANA), lt: new Date(Math.max(...fins)) };
    const candidatas = await this.prisma.ordemServico.findMany({
      where: {
        id: { notIn: passeios.flatMap((p) => p.ignorarOrdemId ?? []) },
        status: { in: STATUS_ABERTOS },
        // Uma nova data proposta também segura o horário
        OR: [{ dataAgendada: periodo }, { novaData: periodo }],
        itens: { some: { vinculoExecutorId: { in: passeios.map((p) => p.vinculoExecutorId) } } },
      },
      include: INCLUDE_PADRAO,
      orderBy: { dataAgendada: 'asc' },
    });

    // As repetições sem fim seguram também as datas que ainda não viraram passeio
    const repeticoes = await this.prisma.repeticao.findMany({
      where: { itens: { some: { vinculoExecutorId: { in: passeios.map((p) => p.vinculoExecutorId) } } } },
      include: {
        vinculoCliente: VINCULO_SEGURO,
        assistidos: { orderBy: { nome: 'asc' } },
        itens: { include: { servico: true, vinculoExecutor: VINCULO_SEGURO } },
      },
    });

    return passeios.flatMap((passeio) => {
      const inicio = passeio.inicio.getTime();
      const fim = inicio + passeio.minutos * MINUTO;
      return [...candidatas, ...repeticoes].flatMap((ordem) => {
        const duracao = minutosDoExecutor(ordem.itens, passeio.vinculoExecutorId) * MINUTO;
        if (!duracao) return [];
        // Outros pets do mesmo cliente passeiam juntos: não é conflito
        const pets = ordem.assistidos.map((a) => a.id);
        const semPets = !pets.length && !passeio.assistidoIds.length;
        const mesmoPet = semPets || pets.some((id) => passeio.assistidoIds.includes(id));
        if (ordem.vinculoClienteId === passeio.vinculoClienteId && !mesmoPet) return [];

        const ocupado =
          'proximas' in ordem
            ? dataNoPeriodo(ordem, inicio, fim, duracao)
            : [ordem.dataAgendada, ordem.novaData].find(
                (d) => d && d.getTime() < fim && d.getTime() + duracao > inicio,
              );
        return ocupado ? [{ passeio, ordem, ocupado }] : [];
      });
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
