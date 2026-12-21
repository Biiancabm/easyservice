import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { PapelVinculo, StatusOS } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { criarApp } from '../src/criar-app';
import { PrismaService } from '../src/prisma/prisma.service';

type Metodo = 'get' | 'post' | 'put' | 'patch' | 'delete';

const HORA = 3_600_000;
// Sempre no futuro, em um dia "redondo" para os horários não dependerem de quando o teste roda
const amanha = (hora: number, minuto = 0) => {
  const d = new Date(Date.now() + 24 * HORA);
  d.setHours(hora, minuto, 0, 0);
  return d.toISOString();
};

describe('Regras do easyService', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  beforeAll(async () => {
    Logger.overrideLogger(['error', 'warn']);
    app = await criarApp();
    await app.init();
    prisma = app.get(PrismaService);
    jwt = new JwtService({ secret: process.env.JWT_SECRET });
  });

  afterAll(async () => {
    await app.close();
  });

  // --- Ajudantes ---

  async function novoUsuario(nome: string) {
    const user = await prisma.user.create({
      data: { nome, email: `${nome.toLowerCase()}-${randomUUID()}@teste.com`, senhaHash: 'x' },
    });
    return { ...user, token: jwt.sign({ sub: user.id, email: user.email }) };
  }

  const chamar = (token: string, metodo: Metodo, caminho: string, corpo?: object) =>
    request(app.getHttpServer())[metodo](caminho).set('Authorization', `Bearer ${token}`).send(corpo);

  // Uma empresa nova para cada teste, com dono, dois passeadores, dois clientes e um serviço de 1 hora
  async function novaEmpresa(comissao: number | null = 40) {
    const dono = await novoUsuario('Dona');
    const empresa = await prisma.empresa.create({ data: { nome: 'Patas', criadoPorId: dono.id } });

    async function membro(nome: string, papel: PapelVinculo, dados = {}, usuario?: typeof dono) {
      const user = usuario ?? (await novoUsuario(nome));
      const vinculo = await prisma.vinculo.create({
        data: { userId: user.id, empresaId: empresa.id, papel, ...dados },
      });
      return { ...user, vinculoId: vinculo.id };
    }

    const admin = await membro('Dona', 'ADMIN', {}, dono);
    const pedro = await membro('Pedro', 'EXECUTOR', { comissaoPercentual: comissao, salarioMensal: 1500 });
    const rita = await membro('Rita', 'EXECUTOR', { comissaoPercentual: 30 });
    const joao = await membro('Joao', 'CLIENTE', { vinculoResponsavelId: pedro.vinculoId });
    const ana = await membro('Ana', 'CLIENTE', { vinculoResponsavelId: pedro.vinculoId });
    const servico = await prisma.servico.create({
      data: {
        empresaId: empresa.id,
        nome: 'Passeio de 1 hora',
        valor: 100,
        duracaoMinutos: 60,
        executores: {
          create: [{ vinculoExecutorId: pedro.vinculoId }, { vinculoExecutorId: rita.vinculoId }],
        },
      },
    });
    const novoPet = (cliente: { vinculoId: string }, nome: string) =>
      prisma.assistido.create({ data: { empresaId: empresa.id, vinculoClienteId: cliente.vinculoId, nome } });
    const mel = await novoPet(joao, 'Mel');
    const thor = await novoPet(joao, 'Thor');
    const bob = await novoPet(ana, 'Bob');

    const base = `/empresas/${empresa.id}`;
    const agendar = (
      quem: { token: string },
      cliente: { vinculoId: string },
      assistidoId: string,
      dataAgendada: string,
      extra = {},
    ) =>
      chamar(quem.token, 'post', `${base}/ordens-servico`, {
        vinculoClienteId: cliente.vinculoId,
        assistidoId,
        dataAgendada,
        itens: [{ servicoId: servico.id, vinculoExecutorId: pedro.vinculoId }],
        ...extra,
      });
    const mudarStatus = (quem: { token: string }, id: string, status: StatusOS, extra = {}) =>
      chamar(quem.token, 'patch', `${base}/ordens-servico/${id}/status`, { status, ...extra });

    // Agenda, inicia e entrega o relatório: um passeio concluído pelo Pedro
    async function concluir(hora: number) {
      const { body: os } = await agendar(admin, joao, mel.id, amanha(hora)).expect(201);
      await mudarStatus(pedro, os.id, 'EXECUTANDO').expect(200);
      await chamar(pedro.token, 'post', `${base}/ordens-servico/${os.id}/itens/${os.itens[0].id}/relatorio`, {
        horaInicio: '2026-01-10T08:00:00Z',
        horaFim: '2026-01-10T09:00:00Z',
      }).expect(201);
      return os.id as string;
    }

    return { empresa, base, admin, pedro, rita, joao, ana, servico, mel, thor, bob, agendar, mudarStatus, concluir };
  }

  const comissaoGravada = async (ordemServicoId: string) => {
    const item = await prisma.ordemServicoItem.findFirstOrThrow({ where: { ordemServicoId } });
    return item.comissaoPercentual === null ? null : Number(item.comissaoPercentual);
  };

  // --- Privacidade ---

  describe('comissão e salário', () => {
    it('não vão para o cliente em nenhuma resposta de passeio', async () => {
      const e = await novaEmpresa();
      const id = await e.concluir(8);
      const pedido = await e.agendar(e.joao, e.joao, e.mel.id, amanha(15)).expect(201);
      const lista = await chamar(e.joao.token, 'get', `${e.base}/ordens-servico`).expect(200);
      const detalhe = await chamar(e.joao.token, 'get', `${e.base}/ordens-servico/${id}`).expect(200);
      const cancelado = await e.mudarStatus(e.joao, pedido.body.id, 'CANCELADO').expect(200);
      const pets = await chamar(e.joao.token, 'get', `${e.base}/assistidos`).expect(200);

      expect(lista.body).toHaveLength(2);
      for (const resposta of [pedido, lista, detalhe, cancelado, pets]) {
        expect(resposta.text).not.toMatch(/comissaoPercentual|salarioMensal/);
      }
    });

    it('o passeador vê a própria comissão, mas não a do colega no mesmo passeio', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e
        .agendar(e.admin, e.joao, e.mel.id, amanha(8), {
          itens: [e.pedro, e.rita].map((p) => ({ servicoId: e.servico.id, vinculoExecutorId: p.vinculoId })),
        })
        .expect(201);
      await e.mudarStatus(e.admin, os.id, 'FINALIZADO').expect(200);

      const comissoes = async (token: string) => {
        const { body } = await chamar(token, 'get', `${e.base}/ordens-servico/${os.id}`).expect(200);
        const de = (id: string) =>
          body.itens.find((i: { vinculoExecutorId: string }) => i.vinculoExecutorId === id).comissaoPercentual;
        return [de(e.pedro.vinculoId), de(e.rita.vinculoId)];
      };
      expect(await comissoes(e.admin.token)).toEqual(['40', '30']);
      expect(await comissoes(e.pedro.token)).toEqual(['40', undefined]);
    });
  });

  // --- Preço por cliente ---

  describe('preço combinado com o cliente', () => {
    type Empresa = Awaited<ReturnType<typeof novaEmpresa>>;
    const rota = (e: Empresa, c: { vinculoId: string }) => `${e.base}/clientes/${c.vinculoId}/precos`;
    const definir = (e: Empresa, valor: number | null) =>
      chamar(e.admin.token, 'put', rota(e, e.joao), { precos: [{ servicoId: e.servico.id, valor }] });

    it('vale acima do preço do passeador, só para aquele cliente, e não muda o que já foi agendado', async () => {
      const e = await novaEmpresa();
      await prisma.executorServico.updateMany({ where: { vinculoExecutorId: e.pedro.vinculoId }, data: { valor: 120 } });
      const antes = await e.agendar(e.admin, e.joao, e.mel.id, amanha(7)).expect(201);
      await definir(e, 80.5).expect(200);

      const valor = async (quem: { token: string }, cliente: { vinculoId: string }, pet: string, hora: number) =>
        (await e.agendar(quem, cliente, pet, amanha(hora)).expect(201)).body.valorTotal;
      expect(await valor(e.admin, e.joao, e.mel.id, 9)).toBe('80.5');
      expect(await valor(e.pedro, e.joao, e.mel.id, 11)).toBe('80.5');
      expect(await valor(e.joao, e.joao, e.mel.id, 13)).toBe('80.5');
      expect(await valor(e.admin, e.ana, e.bob.id, 15)).toBe('120');
      const { body: antigo } = await chamar(e.admin.token, 'get', `${e.base}/ordens-servico/${antes.body.id}`);
      expect(antigo.valorTotal).toBe('120');

      await definir(e, null).expect(200);
      expect(await valor(e.admin, e.joao, e.mel.id, 17)).toBe('120');
    });

    it('só o admin define; veem o próprio cliente e o passeador dele', async () => {
      const e = await novaEmpresa();
      await definir(e, 80).expect(200);
      for (const quem of [e.admin, e.joao, e.pedro]) {
        const { body } = await chamar(quem.token, 'get', rota(e, e.joao)).expect(200);
        expect(body).toEqual([{ servicoId: e.servico.id, valor: '80' }]);
      }
      for (const quem of [e.ana, e.rita]) await chamar(quem.token, 'get', rota(e, e.joao)).expect(403);
      for (const quem of [e.joao, e.pedro]) {
        await chamar(quem.token, 'put', rota(e, e.joao), { precos: [{ servicoId: e.servico.id, valor: 1 }] }).expect(403);
      }
    });

    it('recusa valor inválido e serviço ou cliente de outra empresa', async () => {
      const [a, b] = [await novaEmpresa(), await novaEmpresa()];
      for (const valor of [0, -5, 10.555, undefined]) {
        await chamar(a.admin.token, 'put', rota(a, a.joao), { precos: [{ servicoId: a.servico.id, valor }] }).expect(400);
      }
      await chamar(a.admin.token, 'put', rota(a, a.joao), { precos: [{ servicoId: b.servico.id, valor: 10 }] }).expect(400);
      await chamar(b.admin.token, 'put', `${b.base}/clientes/${a.joao.vinculoId}/precos`, { precos: [] }).expect(404);
      await chamar(a.admin.token, 'put', rota(a, a.pedro), { precos: [] }).expect(404); // não é cliente
    });
  });

  // --- Convites ---

  describe('convite', () => {
    it('vale para uma pessoa só e some da lista depois de usado', async () => {
      const e = await novaEmpresa();
      const { body: convite } = await chamar(e.admin.token, 'post', `${e.base}/convites`, { papel: 'CLIENTE' }).expect(201);
      const [maria, intruso] = [await novoUsuario('Maria'), await novoUsuario('Intruso')];

      await chamar(maria.token, 'post', `/convites/${convite.token}/aceitar`).expect(201);
      await chamar(intruso.token, 'post', `/convites/${convite.token}/aceitar`).expect(403);
      await request(app.getHttpServer()).get(`/convites/${convite.token}`).expect(403);
      const { body: ativos } = await chamar(e.admin.token, 'get', `${e.base}/convites`).expect(200);
      expect(ativos).toEqual([]);
    });

    it('duas pessoas ao mesmo tempo: só uma entra', async () => {
      const e = await novaEmpresa();
      const { body: convite } = await chamar(e.admin.token, 'post', `${e.base}/convites`, { papel: 'CLIENTE' }).expect(201);
      const pessoas = [await novoUsuario('Um'), await novoUsuario('Dois')];
      const respostas = await Promise.all(
        pessoas.map((p) => chamar(p.token, 'post', `/convites/${convite.token}/aceitar`)),
      );
      expect(respostas.map((r) => r.status).sort()).toEqual([201, 403]);
    });

    it('quem foi removido não volta com o link antigo', async () => {
      const e = await novaEmpresa();
      const { body: convite } = await chamar(e.admin.token, 'post', `${e.base}/convites`, { papel: 'CLIENTE' }).expect(201);
      const maria = await novoUsuario('Maria');
      const { body: vinculo } = await chamar(maria.token, 'post', `/convites/${convite.token}/aceitar`).expect(201);
      await chamar(e.admin.token, 'delete', `${e.base}/membros/${vinculo.id}`).expect(200);
      await chamar(maria.token, 'post', `/convites/${convite.token}/aceitar`).expect(403);
      await chamar(maria.token, 'get', `${e.base}/ordens-servico`).expect(403);
    });
  });

  // --- Comissão gravada ---

  describe('comissão do passeio concluído', () => {
    const definir = (e: { admin: { token: string }; base: string; pedro: { vinculoId: string } }, valor: number) =>
      chamar(e.admin.token, 'patch', `${e.base}/membros/${e.pedro.vinculoId}/remuneracao`, {
        comissaoPercentual: valor,
      }).expect(200);

    it('não muda quando a comissão do passeador muda; os próximos usam a nova', async () => {
      const e = await novaEmpresa(40);
      const antigo = await e.concluir(8);
      await definir(e, 50);
      const novo = await e.concluir(10);
      expect(await comissaoGravada(antigo)).toBe(40);
      expect(await comissaoGravada(novo)).toBe(50);
    });

    it('sem comissão definida, recebe a primeira que o admin definir', async () => {
      const e = await novaEmpresa(null);
      const id = await e.concluir(8);
      expect(await comissaoGravada(id)).toBeNull();
      await definir(e, 45);
      await definir(e, 60);
      expect(await comissaoGravada(id)).toBe(45);
    });

    it('também é gravada quando o admin finaliza direto', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(8)).expect(201);
      expect(await comissaoGravada(os.id)).toBeNull();
      await e.mudarStatus(e.admin, os.id, 'FINALIZADO').expect(200);
      expect(await comissaoGravada(os.id)).toBe(40);
    });
  });

  // --- Remover e trocar ---

  describe('remover da equipe', () => {
    it('com passeio aberto não deixa; depois de trocar o passeador, deixa', async () => {
      const e = await novaEmpresa();
      const feito = await e.concluir(8);
      // Preço próprio da Rita: a troca não pode mudar o valor combinado com o cliente
      await prisma.executorServico.updateMany({ where: { vinculoExecutorId: e.rita.vinculoId }, data: { valor: 150 } });
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(12)).expect(201);

      const recusa = await chamar(e.admin.token, 'delete', `${e.base}/membros/${e.pedro.vinculoId}`).expect(409);
      expect(recusa.body.message).toContain('1 passeio aberto');

      const rota = `${e.base}/ordens-servico/${os.id}/itens/${os.itens[0].id}/executor`;
      await chamar(e.pedro.token, 'patch', rota, { vinculoExecutorId: e.rita.vinculoId }).expect(403);
      const troca = await chamar(e.admin.token, 'patch', rota, { vinculoExecutorId: e.rita.vinculoId }).expect(200);
      expect(troca.body.itens[0].vinculoExecutorId).toBe(e.rita.vinculoId);
      expect(troca.body.itens[0].valor).toBe('100');

      await chamar(e.admin.token, 'delete', `${e.base}/membros/${e.pedro.vinculoId}`).expect(200);

      // Continua disponível para o financeiro, com o passeio que fez
      const ids = async (busca: string) =>
        (await chamar(e.admin.token, 'get', `${e.base}/membros${busca}`).expect(200)).body.map((m: { id: string }) => m.id);
      expect(await ids('')).not.toContain(e.pedro.vinculoId);
      expect(await ids('?incluirInativos=true')).toContain(e.pedro.vinculoId);
      expect(await comissaoGravada(feito)).toBe(40);

      // E não pode mais ser escolhido para um serviço
      const { body: servicos } = await chamar(e.admin.token, 'get', `${e.base}/servicos`).expect(200);
      expect(servicos[0].executores.map((x: { nome: string }) => x.nome)).toEqual(['Rita']);
    });

    it('cliente com passeio aberto também não sai', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.joao, e.joao, e.mel.id, amanha(8)).expect(201);
      await chamar(e.admin.token, 'delete', `${e.base}/membros/${e.joao.vinculoId}`).expect(409);
      await chamar(e.admin.token, 'delete', `${e.base}/membros/${e.ana.vinculoId}`).expect(200);
    });

    it('não troca o passeador de um passeio já feito, nem por quem não faz o serviço', async () => {
      const e = await novaEmpresa();
      const feito = await e.concluir(8);
      const { body: aberto } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(12)).expect(201);
      await prisma.executorServico.deleteMany({ where: { vinculoExecutorId: e.rita.vinculoId } });
      for (const id of [feito, aberto.id]) {
        const item = await prisma.ordemServicoItem.findFirstOrThrow({ where: { ordemServicoId: id } });
        await chamar(e.admin.token, 'patch', `${e.base}/ordens-servico/${id}/itens/${item.id}/executor`, {
          vinculoExecutorId: e.rita.vinculoId,
        }).expect(400);
      }
    });
  });

  // --- Cancelamento ---

  it('passeio pago só é cancelado depois de desfazer o recebimento', async () => {
    const e = await novaEmpresa();
    const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(8)).expect(201);
    const pagar = (pago: boolean) =>
      chamar(e.admin.token, 'patch', `${e.base}/ordens-servico/${os.id}/pagamento`, { pago }).expect(200);

    await pagar(true);
    const doCliente = await e.mudarStatus(e.joao, os.id, 'CANCELADO').expect(409);
    expect(doCliente.body.message).toContain('Fale com a empresa');
    await e.mudarStatus(e.pedro, os.id, 'CANCELADO').expect(409);
    const doAdmin = await e.mudarStatus(e.admin, os.id, 'CANCELADO').expect(409);
    expect(doAdmin.body.message).toContain('Desfaça o recebimento');

    await pagar(false);
    await e.mudarStatus(e.joao, os.id, 'CANCELADO').expect(200);
  });

  // --- Conflito de horário ---

  describe('dois passeios no mesmo horário', () => {
    it('avisa o admin e o passeador, que podem confirmar', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.admin, e.joao, e.mel.id, amanha(8)).expect(201);
      const aviso = await e.agendar(e.pedro, e.ana, e.bob.id, amanha(8, 30)).expect(409);
      expect(aviso.body.codigo).toBe('CONFLITO_HORARIO');
      expect(aviso.body.conflitos).toEqual([expect.objectContaining({ cliente: 'Joao', assistido: 'Mel' })]);
      await e.agendar(e.pedro, e.ana, e.bob.id, amanha(8, 30), { permitirConflito: true }).expect(201);
    });

    it('bloqueia o cliente, sem contar quem são os outros, mesmo que ele tente confirmar', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.admin, e.joao, e.mel.id, amanha(8)).expect(201);
      const recusa = await e.agendar(e.ana, e.ana, e.bob.id, amanha(8), { permitirConflito: true }).expect(409);
      expect(recusa.text).not.toMatch(/Joao|Mel|conflitos/);
    });

    it('um passeio logo depois do outro não é conflito, nem dois pets do mesmo cliente', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.admin, e.joao, e.mel.id, amanha(8)).expect(201);
      await e.agendar(e.ana, e.ana, e.bob.id, amanha(9)).expect(201);
      await e.agendar(e.ana, e.ana, e.bob.id, amanha(7)).expect(201);
      await e.agendar(e.joao, e.joao, e.thor.id, amanha(8)).expect(201);
      await e.agendar(e.joao, e.joao, e.mel.id, amanha(8)).expect(409); // o mesmo pet, sim
    });

    it('passeio cancelado libera o horário', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(8)).expect(201);
      await e.mudarStatus(e.joao, os.id, 'CANCELADO').expect(200);
      await e.agendar(e.ana, e.ana, e.bob.id, amanha(8)).expect(201);
    });

    it('avisa também ao aceitar um pedido e ao trocar o passeador', async () => {
      const e = await novaEmpresa();
      const { body: pedido } = await e.agendar(e.joao, e.joao, e.mel.id, amanha(8)).expect(201);
      await e.agendar(e.admin, e.ana, e.bob.id, amanha(8), { permitirConflito: true }).expect(201);
      await e.mudarStatus(e.pedro, pedido.id, 'AGENDADO').expect(409);
      await e.mudarStatus(e.pedro, pedido.id, 'AGENDADO', { permitirConflito: true }).expect(200);

      const { body: daRita } = await e
        .agendar(e.admin, e.ana, e.bob.id, amanha(8), {
          itens: [{ servicoId: e.servico.id, vinculoExecutorId: e.rita.vinculoId }],
        })
        .expect(201);
      const rota = `${e.base}/ordens-servico/${daRita.id}/itens/${daRita.itens[0].id}/executor`;
      const corpo = { vinculoExecutorId: e.pedro.vinculoId };
      await chamar(e.admin.token, 'patch', rota, corpo).expect(409);
      await chamar(e.admin.token, 'patch', rota, { ...corpo, permitirConflito: true }).expect(200);
    });
  });

  // --- Email ---

  it('email com maiúsculas e espaços é a mesma conta', async () => {
    const nome = `ana-${randomUUID()}`;
    const post = (rota: string, corpo: object) => request(app.getHttpServer()).post(`/auth/${rota}`).send(corpo);
    const conta = await post('registro', { nome: 'Ana', email: ` ${nome}@Teste.com `, senha: '123456' }).expect(201);
    expect(conta.body.user.email).toBe(`${nome}@teste.com`);
    await post('registro', { nome: 'Ana', email: `${nome.toUpperCase()}@teste.com`, senha: '123456' }).expect(409);
    await post('login', { email: `${nome.toUpperCase()}@TESTE.com`, senha: '123456' }).expect(200);
    await post('login', { email: 'nao-e-email', senha: '123456' }).expect(400);
  });

  // --- Quem pode mudar o quê ---

  describe('mudanças de status', () => {
    it('quem pediu não pode aceitar o próprio pedido; o outro lado pode', async () => {
      const e = await novaEmpresa();
      const { body: pedido } = await e.agendar(e.joao, e.joao, e.mel.id, amanha(8)).expect(201);
      expect(pedido.status).toBe('PENDENTE_EXECUTOR');
      await e.mudarStatus(e.joao, pedido.id, 'AGENDADO').expect(403);
      await e.mudarStatus(e.rita, pedido.id, 'AGENDADO').expect(403); // não é a passeadora dele
      await e.mudarStatus(e.pedro, pedido.id, 'AGENDADO').expect(200);

      const { body: agendado } = await e.agendar(e.pedro, e.joao, e.mel.id, amanha(12)).expect(201);
      expect(agendado.status).toBe('PENDENTE_CLIENTE');
      await e.mudarStatus(e.pedro, agendado.id, 'AGENDADO').expect(403);
      await e.mudarStatus(e.ana, agendado.id, 'AGENDADO').expect(403);
      await e.mudarStatus(e.joao, agendado.id, 'AGENDADO').expect(200);
    });

    it('cliente não inicia nem finaliza, e passeio concluído não volta atrás', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(12)).expect(201);
      await e.mudarStatus(e.joao, os.id, 'EXECUTANDO').expect(403);
      await e.mudarStatus(e.pedro, os.id, 'FINALIZADO').expect(403);
      const feito = await e.concluir(8);
      await e.mudarStatus(e.joao, feito, 'CANCELADO').expect(403);
      await e.mudarStatus(e.pedro, feito, 'CANCELADO').expect(403);
    });
  });

  it('uma empresa não enxerga nem mexe nos dados da outra', async () => {
    const [a, b] = [await novaEmpresa(), await novaEmpresa()];
    const { body: os } = await a.agendar(a.admin, a.joao, a.mel.id, amanha(8)).expect(201);

    // Pela empresa A, quem é da B não entra
    await chamar(b.admin.token, 'get', `${a.base}/ordens-servico`).expect(403);
    await chamar(b.admin.token, 'get', `${a.base}/membros`).expect(403);
    // Pela própria empresa, usando o id de um registro da A
    const rotaB = `${b.base}/ordens-servico/${os.id}`;
    await chamar(b.admin.token, 'get', rotaB).expect(404);
    await chamar(b.admin.token, 'patch', `${rotaB}/status`, { status: 'CANCELADO' }).expect(404);
    await chamar(b.admin.token, 'patch', `${rotaB}/pagamento`, { pago: true }).expect(404);
    await chamar(b.admin.token, 'patch', `${rotaB}/itens/${os.itens[0].id}/executor`, {
      vinculoExecutorId: b.rita.vinculoId,
    }).expect(404);
    await chamar(b.admin.token, 'delete', `${b.base}/membros/${a.ana.vinculoId}`).expect(404);
    await b.agendar(b.admin, a.joao, a.mel.id, amanha(8)).expect(400);
  });
});
