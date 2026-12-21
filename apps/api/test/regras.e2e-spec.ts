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
const emDias = (dias: number, hora: number, minuto = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  d.setHours(hora, minuto, 0, 0);
  return d.toISOString();
};
const amanha = (hora: number, minuto = 0) => emDias(1, hora, minuto);
const daquiA = (horas: number) => new Date(Date.now() + horas * HORA).toISOString();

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
    const empresa = await prisma.empresa.create({ data: { nome: 'Patas', criadoPorId: dono.id, prazoCancelamentoHoras: 0 } });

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
      pets: string | string[],
      dataAgendada: string,
      extra = {},
    ) =>
      chamar(quem.token, 'post', `${base}/ordens-servico`, {
        vinculoClienteId: cliente.vinculoId,
        assistidoIds: [pets].flat(),
        dataAgendada,
        itens: [{ servicoId: servico.id, vinculoExecutorId: pedro.vinculoId }],
        ...extra,
      });
    const mudarStatus = (quem: { token: string }, id: string, status: StatusOS, extra = {}) =>
      chamar(quem.token, 'patch', `${base}/ordens-servico/${id}/status`, { status, ...extra });

    const remarcar = (quem: { token: string }, id: string, dataAgendada: string, extra = {}) =>
      chamar(quem.token, 'patch', `${base}/ordens-servico/${id}/data`, { dataAgendada, ...extra });
    const responderData = (quem: { token: string }, id: string, aceitar: boolean, extra = {}) =>
      chamar(quem.token, 'patch', `${base}/ordens-servico/${id}/data/resposta`, { aceitar, ...extra });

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

    return { empresa, base, admin, pedro, rita, joao, ana, servico, mel, thor, bob, novoPet, agendar, mudarStatus, remarcar, responderData, concluir };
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

  // --- Vários pets ---

  describe('vários pets no mesmo passeio', () => {
    it('cobra o preço por pet, também com preço combinado', async () => {
      const e = await novaEmpresa();
      const doisPets = [e.mel.id, e.thor.id];
      const { body: os } = await e.agendar(e.admin, e.joao, doisPets, amanha(8)).expect(201);
      expect(os.assistidos.map((a: { nome: string }) => a.nome)).toEqual(['Mel', 'Thor']);
      expect([os.itens[0].valor, os.valorTotal]).toEqual(['200', '200']);

      await chamar(e.admin.token, 'put', `${e.base}/clientes/${e.joao.vinculoId}/precos`, {
        precos: [{ servicoId: e.servico.id, valor: 33.33 }],
      }).expect(200);
      const luna = await e.novoPet(e.joao, 'Luna');
      const item = { servicoId: e.servico.id, vinculoExecutorId: e.pedro.vinculoId };
      const { body: comTres } = await e
        .agendar(e.joao, e.joao, [...doisPets, luna.id], amanha(12), { itens: [item, item] })
        .expect(201);
      expect([comTres.itens[0].valor, comTres.valorTotal]).toEqual(['99.99', '199.98']);
    });

    it('recusa pet de outro cliente, desativado ou repetido', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.admin, e.joao, [e.mel.id, e.bob.id], amanha(8)).expect(400);
      await e.agendar(e.admin, e.joao, [e.mel.id, e.mel.id], amanha(8)).expect(400);
      await prisma.assistido.update({ where: { id: e.thor.id }, data: { ativo: false } });
      await e.agendar(e.admin, e.joao, [e.mel.id, e.thor.id], amanha(8)).expect(400);
      expect(await prisma.ordemServico.count({ where: { empresaId: e.empresa.id } })).toBe(0);
    });

    it('é conflito se um dos pets já tem passeio no horário; outros pets do mesmo cliente não', async () => {
      const e = await novaEmpresa();
      const luna = await e.novoPet(e.joao, 'Luna');
      await e.agendar(e.admin, e.joao, [e.mel.id, e.thor.id], amanha(8)).expect(201);
      const aviso = await e.agendar(e.admin, e.joao, [e.thor.id, luna.id], amanha(8)).expect(409);
      expect(aviso.body.conflitos[0].assistido).toBe('Mel, Thor');
      await e.agendar(e.admin, e.joao, luna.id, amanha(8)).expect(201);
    });
  });

  // --- Repetição ---

  describe('passeio que se repete', () => {
    type Empresa = Awaited<ReturnType<typeof novaEmpresa>>;
    type Ordem = { id: string; status: StatusOS; serieId: string };
    const datas = [2, 4, 6, 8].map((d) => emDias(d, 8));

    // Quatro datas; devolve os passeios em ordem
    async function novaSerie(e: Empresa, quem: { token: string }) {
      const { body } = await e
        .agendar(quem, e.joao, e.mel.id, datas[0], { repeticoes: datas.slice(1) })
        .expect(201);
      const ordens: Ordem[] = await prisma.ordemServico.findMany({
        where: { serieId: body.serieId },
        orderBy: { dataAgendada: 'asc' },
      });
      return { primeira: body, ids: ordens.map((o) => o.id), ordens };
    }
    const situacoes = async (ids: string[]) => {
      const ordens = await prisma.ordemServico.findMany({ where: { id: { in: ids } }, orderBy: { dataAgendada: 'asc' } });
      return ordens.map((o) => o.status);
    };
    const quantos = (e: Empresa) => prisma.ordemServico.count({ where: { empresaId: e.empresa.id } });

    it('cria todas as datas juntas e conta as que vêm depois', async () => {
      const e = await novaEmpresa();
      const { primeira, ids, ordens } = await novaSerie(e, e.joao);
      expect(primeira.quantidade).toBe(4);
      expect(primeira.id).toBe(ids[0]);
      expect(primeira.serieId).toBeTruthy();
      expect(ordens.map((o) => o.status)).toEqual(Array(4).fill('PENDENTE_EXECUTOR'));
      const itens = await prisma.ordemServicoItem.count({ where: { ordemServicoId: { in: ids } } });
      expect(itens).toBe(4);
      const { body } = await chamar(e.pedro.token, 'get', `${e.base}/ordens-servico/${ids[1]}`).expect(200);
      expect(body.seguintes).toBe(2);

      const avulso = await e.agendar(e.admin, e.ana, e.bob.id, emDias(2, 15)).expect(201);
      expect([avulso.body.serieId, avulso.body.quantidade]).toEqual([null, 1]);
    });

    it('com uma data ocupada não cria nenhuma; o cliente só fica sabendo qual é a data', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.admin, e.ana, e.bob.id, datas[2]).expect(201);
      const pedir = (quem: { token: string }, extra = {}) =>
        e.agendar(quem, e.joao, e.mel.id, datas[0], { repeticoes: datas.slice(1), ...extra });

      const cliente = await pedir(e.joao, { permitirConflito: true }).expect(409);
      expect(cliente.body.horarios).toEqual([datas[2]]);
      expect(cliente.text).not.toMatch(/Ana|Bob|conflitos/);
      const admin = await pedir(e.admin).expect(409);
      expect(admin.body.conflitos).toEqual([expect.objectContaining({ cliente: 'Ana', assistido: 'Bob' })]);
      expect(await quantos(e)).toBe(1);

      await pedir(e.admin, { permitirConflito: true }).expect(201);
      expect(await quantos(e)).toBe(5);
    });

    it('recusa datas repetidas, no passado ou mais de 60', async () => {
      const e = await novaEmpresa();
      const tentar = (repeticoes: string[]) => e.agendar(e.admin, e.joao, e.mel.id, datas[0], { repeticoes });
      await tentar([datas[0]]).expect(400);
      await tentar([datas[1], datas[1]]).expect(400);
      await tentar([emDias(-1, 8)]).expect(400);
      await tentar(['ontem']).expect(400);
      const muitas = Array.from({ length: 60 }, (_, i) => emDias(i + 3, 8));
      await tentar(muitas).expect(400);
      expect(await quantos(e)).toBe(0);
      const { body } = await tentar(muitas.slice(1)).expect(201);
      expect(body.quantidade).toBe(60);
    });

    it('aceitar, recusar e cancelar valem para este e os próximos na mesma situação', async () => {
      const e = await novaEmpresa();
      const pedido = await novaSerie(e, e.joao);
      await e.mudarStatus(e.pedro, pedido.ids[2], 'RECUSADO').expect(200);
      await e.mudarStatus(e.joao, pedido.ids[1], 'AGENDADO', { serie: true }).expect(403); // quem pediu não aceita
      await e.mudarStatus(e.pedro, pedido.ids[1], 'AGENDADO', { serie: true }).expect(200);
      expect(await situacoes(pedido.ids)).toEqual(['PENDENTE_EXECUTOR', 'AGENDADO', 'RECUSADO', 'AGENDADO']);
      await e.mudarStatus(e.joao, pedido.ids[1], 'CANCELADO', { serie: true }).expect(200);
      expect(await situacoes(pedido.ids)).toEqual(['PENDENTE_EXECUTOR', 'CANCELADO', 'RECUSADO', 'CANCELADO']);
      await e.mudarStatus(e.pedro, pedido.ids[0], 'RECUSADO').expect(200);

      const agendado = await novaSerie(e, e.pedro);
      await e.mudarStatus(e.joao, agendado.ids[0], 'RECUSADO', { serie: true }).expect(200);
      expect(await situacoes(agendado.ids)).toEqual(Array(4).fill('RECUSADO'));
    });

    it('ao aceitar tudo, avisa se uma das datas ficou ocupada', async () => {
      const e = await novaEmpresa();
      const { ids } = await novaSerie(e, e.joao);
      await e.agendar(e.admin, e.ana, e.bob.id, datas[3], { permitirConflito: true }).expect(201);
      const aviso = await e.mudarStatus(e.pedro, ids[0], 'AGENDADO', { serie: true }).expect(409);
      expect(aviso.body.horarios).toEqual([datas[3]]);
      expect(await situacoes(ids)).toEqual(Array(4).fill('PENDENTE_EXECUTOR'));
      await e.mudarStatus(e.pedro, ids[0], 'AGENDADO', { serie: true, permitirConflito: true }).expect(200);
      expect(await situacoes(ids)).toEqual(Array(4).fill('AGENDADO'));
    });

    it('não inicia em série nem vale para passeio avulso', async () => {
      const e = await novaEmpresa();
      const { ids } = await novaSerie(e, e.admin);
      await e.mudarStatus(e.pedro, ids[0], 'EXECUTANDO', { serie: true }).expect(400);
      await e.mudarStatus(e.admin, ids[0], 'FINALIZADO', { serie: true }).expect(400);
      const { body: avulso } = await e.agendar(e.admin, e.ana, e.bob.id, emDias(2, 15)).expect(201);
      await e.mudarStatus(e.admin, avulso.id, 'CANCELADO', { serie: true }).expect(400);
      expect(await situacoes([...ids, avulso.id])).toEqual(Array(5).fill('AGENDADO'));
    });

    it('um passeio pago entre os próximos impede cancelar a repetição', async () => {
      const e = await novaEmpresa();
      const { ids } = await novaSerie(e, e.admin);
      await chamar(e.admin.token, 'patch', `${e.base}/ordens-servico/${ids[2]}/pagamento`, { pago: true }).expect(200);
      await e.mudarStatus(e.admin, ids[0], 'CANCELADO', { serie: true }).expect(409);
      expect(await situacoes(ids)).toEqual(Array(4).fill('AGENDADO'));
      await e.mudarStatus(e.admin, ids[3], 'CANCELADO', { serie: true }).expect(200);
    });

    it('o passeador não mexe no que passou para outro', async () => {
      const e = await novaEmpresa();
      const { ids } = await novaSerie(e, e.joao);
      const item = await prisma.ordemServicoItem.findFirstOrThrow({ where: { ordemServicoId: ids[1] } });
      await chamar(e.admin.token, 'patch', `${e.base}/ordens-servico/${ids[1]}/itens/${item.id}/executor`, {
        vinculoExecutorId: e.rita.vinculoId,
      }).expect(200);
      await e.mudarStatus(e.pedro, ids[0], 'AGENDADO', { serie: true }).expect(200);
      expect(await situacoes(ids)).toEqual(['AGENDADO', 'PENDENTE_EXECUTOR', 'AGENDADO', 'AGENDADO']);
    });
  });

  // --- Repetição sem data para acabar ---

  describe('repetição sem data para acabar', () => {
    type Empresa = Awaited<ReturnType<typeof novaEmpresa>>;
    const DIA = 24 * HORA;
    const mais = (iso: string, dias: number) => new Date(new Date(iso).getTime() + dias * DIA).toISOString();
    const inicio = emDias(2, 8);

    async function semFim(e: Empresa, quem: { token: string }, extra = {}, pets: string | string[] = e.mel.id) {
      const { body } = await e.agendar(quem, e.joao, pets, inicio, { semFimACadaSemanas: 1, ...extra }).expect(201);
      return body as { id: string; serieId: string; quantidade: number };
    }
    const passeios = (serieId: string) =>
      prisma.ordemServico.findMany({
        where: { serieId },
        orderBy: { dataAgendada: 'asc' },
        include: { itens: true, assistidos: true },
      });
    const datas = async (serieId: string) => (await passeios(serieId)).map((o) => o.dataAgendada.toISOString());
    const repeticao = (id: string) => prisma.repeticao.findUnique({ where: { id }, include: { itens: true } });
    const abrirAgenda = (e: Empresa) => chamar(e.joao.token, 'get', `${e.base}/ordens-servico`).expect(200);
    // Como se o tempo tivesse passado: volta a repetição e deixa só o começo dela marcado
    async function voltarNoTempo(serieId: string, manter: number) {
      const todos = await passeios(serieId);
      const apagar = todos.slice(manter).map((o) => o.id);
      await prisma.ordemServicoItem.deleteMany({ where: { ordemServicoId: { in: apagar } } });
      await prisma.ordemServico.deleteMany({ where: { id: { in: apagar } } });
      await prisma.repeticao.update({ where: { id: serieId }, data: { proximas: [todos[manter].dataAgendada] } });
    }

    it('toda semana ou a cada 15 dias, já marca as próximas 8 semanas', async () => {
      const e = await novaEmpresa();
      const semanal = await semFim(e, e.admin);
      expect(await datas(semanal.serieId)).toEqual([0, 7, 14, 21, 28, 35, 42, 49, 56].map((d) => mais(inicio, d)));
      const { body } = await chamar(e.joao.token, 'get', `${e.base}/ordens-servico/${semanal.id}`).expect(200);
      expect([body.seguintes, body.semFimACadaSemanas]).toEqual([8, 1]);

      const outroDia = mais(inicio, 9);
      const { body: quinzenal } = await e
        .agendar(e.admin, e.ana, e.bob.id, mais(inicio, 1), { semFimACadaSemanas: 2, repeticoes: [outroDia] })
        .expect(201);
      expect(await datas(quinzenal.serieId)).toEqual([1, 9, 15, 23, 29, 37, 43, 51, 57].map((d) => mais(inicio, d)));
    });

    it('só aceita as datas do primeiro ciclo e os intervalos de 1 ou 2 semanas', async () => {
      const e = await novaEmpresa();
      const tentar = (extra: object) => e.agendar(e.admin, e.joao, e.mel.id, inicio, extra);
      await tentar({ semFimACadaSemanas: 1, repeticoes: [mais(inicio, 7)] }).expect(400);
      await tentar({ semFimACadaSemanas: 3 }).expect(400);
      await tentar({ semFimACadaSemanas: 0 }).expect(400);
      expect(await prisma.repeticao.count({ where: { empresaId: e.empresa.id } })).toBe(0);
    });

    it('abrir a agenda cria os próximos uma vez só, com o preço de hoje', async () => {
      const e = await novaEmpresa();
      const { serieId } = await semFim(e, e.admin, {}, [e.mel.id, e.thor.id]);
      const todas = await datas(serieId);
      await voltarNoTempo(serieId, 5);
      await prisma.servico.update({ where: { id: e.servico.id }, data: { valor: 120 } });

      await Promise.all([abrirAgenda(e), abrirAgenda(e), abrirAgenda(e)]);
      await abrirAgenda(e);
      const criados = await passeios(serieId);
      // A última das 9 fica além das 8 semanas contadas de hoje
      expect(criados.map((o) => o.dataAgendada.toISOString())).toEqual(todas.slice(0, 8));
      expect(criados.map((o) => Number(o.valorTotal))).toEqual([200, 200, 200, 200, 200, 240, 240, 240]);
      expect(criados.at(-1)).toMatchObject({ status: 'AGENDADO', assistidos: [{ nome: 'Mel' }, { nome: 'Thor' }] });
    });

    it('não cria passeios no passado se ninguém abriu o app por um tempo', async () => {
      const e = await novaEmpresa();
      const { serieId } = await semFim(e, e.admin);
      await voltarNoTempo(serieId, 1);
      await prisma.repeticao.update({ where: { id: serieId }, data: { proximas: [new Date(mais(inicio, -28))] } });
      await prisma.ordemServico.updateMany({ where: { serieId }, data: { dataAgendada: new Date(mais(inicio, -35)) } });
      await abrirAgenda(e);
      const [antigo, ...novos] = await datas(serieId);
      expect(antigo).toBe(mais(inicio, -35));
      expect(novos).toEqual([0, 7, 14, 21, 28, 35, 42, 49].map((d) => mais(inicio, d)));
    });

    it('só continua depois que o outro lado aceita', async () => {
      const e = await novaEmpresa();
      const pedido = await semFim(e, e.joao);
      await voltarNoTempo(pedido.serieId, 3);
      await abrirAgenda(e);
      expect(await datas(pedido.serieId)).toHaveLength(3);
      await e.mudarStatus(e.pedro, pedido.id, 'AGENDADO', { serie: true }).expect(200);
      await abrirAgenda(e);
      expect((await passeios(pedido.serieId)).map((o) => o.status)).toEqual(Array(8).fill('AGENDADO'));
    });

    it('aceitar um por um também confirma; recusar todos encerra', async () => {
      const e = await novaEmpresa();
      const pedido = await semFim(e, e.joao, { semFimACadaSemanas: 2 });
      const ids = (await passeios(pedido.serieId)).map((o) => o.id);
      for (const id of ids.slice(1)) await e.mudarStatus(e.pedro, id, 'AGENDADO').expect(200);
      expect((await repeticao(pedido.serieId))?.confirmada).toBe(false);
      await e.mudarStatus(e.pedro, ids[0], 'RECUSADO').expect(200);
      expect((await repeticao(pedido.serieId))?.confirmada).toBe(true);

      const outra = await novaEmpresa();
      const recusado = await semFim(outra, outra.joao, { semFimACadaSemanas: 2 });
      for (const { id } of await passeios(recusado.serieId)) await outra.mudarStatus(outra.pedro, id, 'RECUSADO').expect(200);
      expect(await repeticao(recusado.serieId)).toBeNull();
    });

    it('cancelar um não para a repetição; cancelar com os próximos, sim', async () => {
      const e = await novaEmpresa();
      const { serieId } = await semFim(e, e.admin);
      const ids = (await passeios(serieId)).map((o) => o.id);
      await e.mudarStatus(e.joao, ids[1], 'CANCELADO').expect(200);
      expect(await repeticao(serieId)).not.toBeNull();
      // Mesmo no último marcado, sem nenhum depois dele, dá para parar
      await e.mudarStatus(e.joao, ids.at(-1)!, 'CANCELADO', { serie: true }).expect(200);
      expect(await repeticao(serieId)).toBeNull();
      await abrirAgenda(e);
      expect((await passeios(serieId)).filter((o) => o.status === 'AGENDADO')).toHaveLength(7);
    });

    it('o passeador também para a repetição, menos nos dias que passaram para outro', async () => {
      const e = await novaEmpresa();
      const { serieId } = await semFim(e, e.admin);
      const [primeiro, segundo, terceiro] = await passeios(serieId);
      await chamar(e.admin.token, 'patch', `${e.base}/ordens-servico/${terceiro.id}/itens/${terceiro.itens[0].id}/executor`, {
        vinculoExecutorId: e.rita.vinculoId,
      }).expect(200);
      const { body } = await chamar(e.pedro.token, 'get', `${e.base}/ordens-servico/${segundo.id}`).expect(200);
      expect(body.semFimACadaSemanas).toBe(1);

      await e.mudarStatus(e.pedro, segundo.id, 'CANCELADO', { serie: true }).expect(200);
      expect(await repeticao(serieId)).toBeNull();
      await abrirAgenda(e);
      const abertos = (await passeios(serieId)).filter((o) => o.status === 'AGENDADO');
      expect(abertos.map((o) => o.id)).toEqual([primeiro.id, terceiro.id]);
    });

    it('acaba quando o pet é removido; com outro pet, segue só com ele', async () => {
      const e = await novaEmpresa();
      const so = await semFim(e, e.admin, {}, e.mel.id);
      const { body: dois } = await e
        .agendar(e.admin, e.joao, [e.mel.id, e.thor.id], mais(inicio, 1), { semFimACadaSemanas: 1 })
        .expect(201);
      await voltarNoTempo(so.serieId, 2);
      await voltarNoTempo(dois.serieId, 2);
      await chamar(e.joao.token, 'delete', `${e.base}/assistidos/${e.mel.id}`).expect(200);
      await abrirAgenda(e);
      expect(await repeticao(so.serieId)).toBeNull();
      expect(await datas(so.serieId)).toHaveLength(2);
      const ultimo = (await passeios(dois.serieId)).at(-1)!;
      expect([ultimo.assistidos.map((a) => a.nome), Number(ultimo.valorTotal)]).toEqual([['Thor'], 100]);
    });

    it('segura o horário também depois das 8 semanas', async () => {
      const e = await novaEmpresa();
      await semFim(e, e.admin, { semFimACadaSemanas: 2 });
      const longe = (dias: number, minutos = 0) => new Date(new Date(mais(inicio, dias)).getTime() + minutos * 60_000).toISOString();
      const pedir = (data: string) => e.agendar(e.ana, e.ana, e.bob.id, data);
      await pedir(longe(140)).expect(409);
      await pedir(longe(140, 59)).expect(409);
      await pedir(longe(140, -59)).expect(409);
      await pedir(longe(140, 60)).expect(201);
      await pedir(longe(140, -60)).expect(201);
      await pedir(longe(147)).expect(201); // semana sim, semana não
    });

    it('trocar o passeador nos próximos libera a remoção do antigo', async () => {
      const e = await novaEmpresa();
      const { serieId } = await semFim(e, e.admin);
      const [primeiro, segundo] = await passeios(serieId);
      const trocar = (os: typeof primeiro, extra = {}) =>
        chamar(e.admin.token, 'patch', `${e.base}/ordens-servico/${os.id}/itens/${os.itens[0].id}/executor`, {
          vinculoExecutorId: e.rita.vinculoId,
          ...extra,
        }).expect(200);
      const quemFaz = async () => (await passeios(serieId)).map((o) => o.itens[0].vinculoExecutorId);

      await trocar(primeiro); // só cobre um dia
      expect(new Set((await quemFaz()).slice(1))).toEqual(new Set([e.pedro.vinculoId]));
      const deRita = await chamar(e.rita.token, 'get', `${e.base}/ordens-servico/${primeiro.id}`).expect(200);
      expect(deRita.body.semFimACadaSemanas).toBeNull();
      await e.mudarStatus(e.rita, primeiro.id, 'CANCELADO', { serie: true }).expect(200);
      expect(await repeticao(serieId)).not.toBeNull();

      await trocar(segundo, { serie: true });
      expect(new Set(await quemFaz())).toEqual(new Set([e.rita.vinculoId]));
      expect((await repeticao(serieId))?.itens.map((i) => i.vinculoExecutorId)).toEqual([e.rita.vinculoId]);
      await chamar(e.admin.token, 'delete', `${e.base}/membros/${e.pedro.vinculoId}`).expect(200);
    });

    it('não remove o passeador que ainda está na repetição', async () => {
      const e = await novaEmpresa();
      const { serieId } = await semFim(e, e.admin);
      const ids = (await passeios(serieId)).map((o) => o.id);
      await prisma.ordemServicoItem.updateMany({
        where: { ordemServicoId: { in: ids } },
        data: { vinculoExecutorId: e.rita.vinculoId },
      });
      const { body } = await chamar(e.admin.token, 'delete', `${e.base}/membros/${e.pedro.vinculoId}`).expect(409);
      expect(body.message).toMatch(/repetem de Joao/);
    });
  });

  // --- Remarcar ---

  describe('remarcar', () => {
    const [atual, nova] = [emDias(3, 8), emDias(5, 14)];

    it('o admin muda na hora', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, atual).expect(201);
      const { body } = await e.remarcar(e.admin, os.id, nova).expect(200);
      expect(body).toMatchObject({ dataAgendada: nova, novaData: null, novaDataPor: null, status: 'AGENDADO' });
      await e.remarcar(e.admin, os.id, nova).expect(400); // já está nesse horário
      await e.remarcar(e.admin, os.id, emDias(-1, 8)).expect(400);
    });

    it('no passeio confirmado, um propõe e só o outro aceita', async () => {
      const e = await novaEmpresa();
      for (const [quem, outro, papel] of [
        [e.joao, e.pedro, 'CLIENTE'],
        [e.pedro, e.joao, 'EXECUTOR'],
      ] as const) {
        const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, atual).expect(201);
        for (const intruso of [e.ana, e.rita]) {
          await e.remarcar(intruso, os.id, nova).expect(403);
        }
        const { body: proposta } = await e.remarcar(quem, os.id, nova).expect(200);
        expect(proposta).toMatchObject({ dataAgendada: atual, novaData: nova, novaDataPor: papel, status: 'AGENDADO' });

        await e.responderData(quem, os.id, true).expect(403);
        for (const intruso of [e.ana, e.rita]) {
          await e.responderData(intruso, os.id, true).expect(403);
        }
        const { body: aceito } = await e.responderData(outro, os.id, true).expect(200);
        expect(aceito).toMatchObject({ dataAgendada: nova, novaData: null, novaDataPor: null });
        await e.responderData(outro, os.id, true).expect(400); // não há mais proposta
        await e.mudarStatus(e.admin, os.id, 'CANCELADO').expect(200);
      }
    });

    it('recusar ou desistir mantém a data; mudar o status apaga a proposta', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, atual).expect(201);
      for (const quem of [e.pedro, e.joao]) {
        await e.remarcar(e.joao, os.id, nova).expect(200);
        const { body } = await e.responderData(quem, os.id, false).expect(200);
        expect(body).toMatchObject({ dataAgendada: atual, novaData: null, status: 'AGENDADO' });
      }
      await e.remarcar(e.joao, os.id, nova).expect(200);
      const { body } = await e.mudarStatus(e.pedro, os.id, 'EXECUTANDO').expect(200);
      expect(body).toMatchObject({ dataAgendada: atual, novaData: null, novaDataPor: null });
    });

    it('no pedido sem resposta, quem pediu corrige a data e quem responde pode sugerir outra', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.joao, e.joao, e.mel.id, atual).expect(201);
      const corrigido = await e.remarcar(e.joao, os.id, nova).expect(200);
      expect(corrigido.body).toMatchObject({ dataAgendada: nova, novaData: null, status: 'PENDENTE_EXECUTOR' });
      const sugerido = await e.remarcar(e.pedro, os.id, emDias(6, 9)).expect(200);
      expect(sugerido.body).toMatchObject({ dataAgendada: emDias(6, 9), novaData: null, status: 'PENDENTE_CLIENTE' });
      await e.mudarStatus(e.pedro, os.id, 'AGENDADO').expect(403);
      await e.mudarStatus(e.joao, os.id, 'AGENDADO').expect(200);
    });

    it('a data proposta segura o horário, e a atual também', async () => {
      const e = await novaEmpresa();
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, atual).expect(201);
      await e.remarcar(e.joao, os.id, nova).expect(200);
      await e.agendar(e.ana, e.ana, e.bob.id, nova).expect(409);
      await e.agendar(e.ana, e.ana, e.bob.id, atual).expect(409);
      await e.responderData(e.pedro, os.id, true).expect(200);
      await e.agendar(e.ana, e.ana, e.bob.id, atual).expect(201);
    });

    it('horário ocupado bloqueia o cliente e avisa o passeador, ao propor e ao aceitar', async () => {
      const e = await novaEmpresa();
      await e.agendar(e.admin, e.ana, e.bob.id, nova).expect(201);
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, atual).expect(201);
      const recusa = await e.remarcar(e.joao, os.id, nova, { permitirConflito: true }).expect(409);
      expect(recusa.text).not.toMatch(/Ana|Bob|conflitos/);
      await e.remarcar(e.pedro, os.id, nova).expect(409);
      await e.remarcar(e.pedro, os.id, nova, { permitirConflito: true }).expect(200);
      await e.responderData(e.joao, os.id, true).expect(200); // o passeador já tinha confirmado

      const livre = emDias(7, 10);
      await e.remarcar(e.joao, os.id, livre).expect(200);
      await e.agendar(e.admin, e.ana, e.bob.id, livre, { permitirConflito: true }).expect(201);
      await e.responderData(e.pedro, os.id, true).expect(409);
      await e.responderData(e.pedro, os.id, true, { permitirConflito: true }).expect(200);
    });

    it('não remarca passeio em andamento, concluído ou de outra empresa', async () => {
      const [e, outra] = [await novaEmpresa(), await novaEmpresa()];
      const feito = await e.concluir(8);
      const { body: os } = await e.agendar(e.admin, e.joao, e.mel.id, amanha(12)).expect(201);
      await chamar(outra.admin.token, 'patch', `${outra.base}/ordens-servico/${os.id}/data`, { dataAgendada: nova }).expect(404);
      await chamar(outra.admin.token, 'patch', `${outra.base}/ordens-servico/${os.id}/data/resposta`, { aceitar: true }).expect(404);
      await e.mudarStatus(e.pedro, os.id, 'EXECUTANDO').expect(200);
      for (const id of [feito, os.id]) {
        for (const quem of [e.admin, e.pedro, e.joao]) await e.remarcar(quem, id, nova).expect(400);
      }
    });
  });

  // --- Prazo para cancelar ---

  describe('prazo para o cliente cancelar', () => {
    const comPrazo = async (horas: number) => {
      const e = await novaEmpresa();
      await chamar(e.admin.token, 'patch', e.base, { prazoCancelamentoHoras: horas }).expect(200);
      return e;
    };

    it('dentro do prazo só a empresa cancela; antes dele, o cliente também', async () => {
      const e = await comPrazo(24);
      const { body: perto } = await e.agendar(e.admin, e.joao, e.mel.id, daquiA(23)).expect(201);
      const { body: longe } = await e.agendar(e.admin, e.joao, e.mel.id, daquiA(25)).expect(201);
      const recusa = await e.mudarStatus(e.joao, perto.id, 'CANCELADO').expect(409);
      expect(recusa.body.message).toContain('24 horas');
      expect(recusa.body.message).toContain('Fale com a empresa');
      await e.mudarStatus(e.joao, longe.id, 'CANCELADO').expect(200);
      await e.mudarStatus(e.admin, perto.id, 'CANCELADO').expect(200);
    });

    it('não vale para desistir de um pedido, e com prazo zero nunca bloqueia', async () => {
      const e = await comPrazo(24);
      const { body: pedido } = await e.agendar(e.joao, e.joao, e.mel.id, daquiA(2)).expect(201);
      await e.mudarStatus(e.joao, pedido.id, 'CANCELADO').expect(200);

      const livre = await comPrazo(0);
      const { body: os } = await livre.agendar(livre.admin, livre.joao, livre.mel.id, daquiA(1)).expect(201);
      await livre.mudarStatus(livre.joao, os.id, 'CANCELADO').expect(200);
    });

    it('começa em 24 horas e só o admin muda, com valor válido', async () => {
      const e = await novaEmpresa();
      const { body: nova } = await chamar((await novoUsuario('Bia')).token, 'post', '/empresas', { nome: 'Nova' }).expect(201);
      expect(nova.prazoCancelamentoHoras).toBe(24);
      for (const valor of [-1, 1.5, 169]) {
        await chamar(e.admin.token, 'patch', e.base, { prazoCancelamentoHoras: valor }).expect(400);
      }
      await chamar(e.joao.token, 'patch', e.base, { prazoCancelamentoHoras: 0 }).expect(403);
    });
  });

  // --- Contato ---

  describe('telefone e endereço', () => {
    const contato = { telefone: '(11) 91234-5678', endereco: 'Rua das Flores, 10', instrucoesAcesso: 'Chave na portaria' };

    it('do cliente vão só para o admin e para o passeador, enquanto o passeio está aberto', async () => {
      const e = await novaEmpresa();
      await chamar(e.joao.token, 'patch', '/auth/me', contato).expect(200);
      await chamar(e.pedro.token, 'patch', '/auth/me', { telefone: '(21) 98888-7777' }).expect(200);
      const criado = await e.agendar(e.admin, e.joao, e.mel.id, amanha(12)).expect(201);
      const detalhe = (quem: { token: string }, id: string) =>
        chamar(quem.token, 'get', `${e.base}/ordens-servico/${id}`);

      for (const quem of [e.admin, e.pedro]) {
        expect((await detalhe(quem, criado.body.id).expect(200)).body.contato).toEqual(contato);
      }
      await detalhe(e.rita, criado.body.id).expect(403);
      const doCliente = await detalhe(e.joao, criado.body.id).expect(200);
      expect(doCliente.body.contato).toBeNull();

      const feito = await e.concluir(8);
      expect((await detalhe(e.pedro, feito).expect(200)).body.contato).toBeNull();
      expect((await detalhe(e.admin, feito).expect(200)).body.contato).toEqual(contato);

      const listas = await Promise.all(
        [e.admin, e.pedro, e.joao].map((q) => chamar(q.token, 'get', `${e.base}/ordens-servico`).expect(200)),
      );
      const pets = await chamar(e.pedro.token, 'get', `${e.base}/assistidos`).expect(200);
      const empresas = await chamar(e.joao.token, 'get', '/empresas').expect(200);
      for (const resposta of [criado, doCliente, ...listas, pets, empresas]) {
        expect(resposta.text).not.toMatch(/91234|98888|Flores|portaria/);
      }
    });

    it('aparecem na lista de clientes só para quem atende e para o admin', async () => {
      const e = await novaEmpresa();
      await chamar(e.joao.token, 'patch', '/auth/me', contato).expect(200);
      for (const quem of [e.admin, e.pedro]) {
        expect((await chamar(quem.token, 'get', `${e.base}/clientes`).expect(200)).text).toContain('Flores');
      }
      expect((await chamar(e.rita.token, 'get', `${e.base}/clientes`).expect(200)).body).toEqual([]);
      await chamar(e.ana.token, 'get', `${e.base}/clientes`).expect(403);
    });

    it('a pessoa salva, apaga e não consegue pôr telefone inválido', async () => {
      const ana = await novoUsuario('Ana');
      const salvar = (dados: object) => chamar(ana.token, 'patch', '/auth/me', dados);
      const eu = async () => (await chamar(ana.token, 'get', '/auth/me').expect(200)).body;

      await salvar({ ...contato, nome: 'Ana Souza' }).expect(200);
      expect(await eu()).toMatchObject({ nome: 'Ana Souza', email: ana.email, ...contato });
      for (const telefone of ['123', '1234567', 'ligue 11 91234-5678', '(11) 91234-5678 / 99999-8888']) {
        await salvar({ telefone }).expect(400);
      }
      for (const nome of ['', '   ']) await salvar({ nome }).expect(400);
      await salvar({ endereco: 'x'.repeat(201) }).expect(400);
      await salvar({ telefone: '' }).expect(200);
      const depois = await eu();
      expect(depois).toMatchObject({ telefone: null, endereco: contato.endereco });
      expect(depois.senhaHash).toBeUndefined();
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
