# easyService — contexto do projeto

> Documento para dar contexto a conversas com o Claude sobre o projeto.
> Última atualização: 21/12/2026. (O projeto se chamava "Universal"; a pasta e o banco ainda usam esse nome.)

## O que é

O **easyService** é um app de gestão para **negócios de pets** (passeador de cães, pet sitter). Funciona no navegador e pode ser **instalado no celular como app** (PWA).

O dono cadastra a empresa, convida os passeadores e os clientes, monta o catálogo de serviços e agenda os passeios. O passeador lê o briefing do pet, faz o passeio e preenche um relatório (checklist e fotos). O cliente acompanha tudo e lê o relatório. O dono acompanha o financeiro, inclusive o que pagar a cada passeador.

Exemplo: na "Patas Felizes", o cliente João cadastra a cachorra **Mel** (briefing: "puxa a guia", "dar água após o passeio"). Ele pede um passeio; o passeador Pedro, responsável por ele, aceita. No dia, Pedro lê o briefing, inicia o passeio e no fim marca *fez xixi, fez cocô, bebeu água*, escreve como foi e anexa fotos. João vê o relatório.

> Até 14/11/2026 a plataforma atendia 7 ramos (construção, limpeza, beleza...). Agora atende **só pets**. A estrutura de textos por ramo (`segmentos.ts`) foi mantida, mas só com o ramo PET.

## Papéis (por empresa)

Uma pessoa tem **uma conta** e pode participar de **várias empresas**, com um papel diferente em cada uma (ligação **Vínculo**).

| Papel | Nome técnico | Na tela | O que faz |
|---|---|---|---|
| Administrador | `ADMIN` | Administrador | Criou a empresa. Gerencia serviços, equipe, convites, aprovações e todos os passeios. Vê o financeiro da empresa |
| Executor | `EXECUTOR` | Passeador | Faz os passeios em que foi designado e preenche o relatório. Agenda para os próprios clientes, pede preços e cria serviços (com aprovação). Vê o próprio financeiro |
| Cliente | `CLIENTE` | Cliente | Cadastra os pets, pede passeios ao passeador responsável, aceita agendamentos e lê os relatórios |

## Funcionalidades prontas

**Conta**
- Cadastro, login (JWT de 1 dia), "esqueci a senha" (link de 1 hora)
- Email sempre em minúsculas: `Ana@x.com` e `ana@x.com` são a mesma conta (`EmailNormalizado`)
- **Meus dados** (menu da conta): nome, telefone, endereço e como entrar. O cliente sem telefone ou endereço vê um aviso no Histórico
- Trocar a senha existe **só na API**: falta a tela
- Limite de 10 tentativas por minuto em login, cadastro, esqueci e redefinir senha

**Empresa**
- Criar empresa com logo e **modelo de pagamento dos passeadores**: comissão (%) ou salário fixo, com explicação e exemplo. Muda depois em "Dados da empresa"
- Serviços sugeridos de pets (passeio 30 min, passeio 1 h, visita pet sitter), com checklist pronto
- Telefone da empresa e **prazo para o cliente cancelar** (padrão de 24 h; 0 = sem prazo), em "Dados da empresa"
- Só cria empresa quem não participa de nenhuma ou já é ADMIN em alguma

**Equipe e convites**
- Convite por link ou email (72 h), **para uma pessoa só**: depois de usado, o link não funciona mais. Convite de passeador já habilita os serviços escolhidos; convite de cliente já define o passeador responsável
- Botão de copiar o link funciona também pelo IP da rede (sem https)
- Cada cliente tem **um** passeador responsável. Na Equipe, o admin define a comissão ou o salário de cada passeador
- Quem tem passeio aberto não pode ser removido: antes, o admin troca o passeador (no detalhe do passeio, mantendo o valor), conclui ou cancela

**Serviços**
- Catálogo: nome, descrição, valor, **duração** (para achar conflitos de horário), quem faz, checklist do relatório (`CHECKBOX`, `TEXTO_CURTO`, `TEXTO_LONGO`, obrigatórios e ordem)
- **Preço próprio do passeador**: ele pede outro valor; vale depois que o admin aprova. O admin pode voltar ao preço da empresa
- **Preço por cliente**: em Equipe > Preços, o admin combina um valor por serviço com um cliente (ex.: mais baixo por ele ter vários pets). Vale acima do preço do passeador e do da empresa, só nos próximos agendamentos. Veem: o admin, o cliente e o passeador responsável
- **Passeador cria serviço**: fica "aguardando aprovação" (não pode ser agendado, só ele e o admin veem) até o admin aprovar ou recusar

**Passeios (ordens de serviço)**
- Status: `PENDENTE_EXECUTOR` (cliente pediu) / `PENDENTE_CLIENTE` (passeador agendou) → `AGENDADO` → `EXECUTANDO` → `FINALIZADO`; também `CANCELADO` e `RECUSADO`. `RECEBIDO` existe no banco mas não é usado
- **Quem cria e quem aceita**: admin agenda já confirmado; passeador agenda para os próprios clientes e o cliente aceita/recusa; cliente pede ao passeador responsável, que aceita/recusa. Quem pediu pode desistir
- **Vários pets no mesmo passeio**: o valor de cada serviço é **por pet** (3 pets × R$ 45 = R$ 135) e fica somado no item. O relatório é um só, para todos
- **Repetição**: toda semana ou a cada 15 dias, nos dias da semana escolhidos, com ou sem data para acabar. Os passeios têm o mesmo `serieId`; aceitar, recusar, cancelar e trocar o passeador podem valer também para os próximos (`serie: true`)
  - **Até uma data**: no máximo 60 passeios por vez. O site calcula as datas (no fuso da pessoa) e manda em `repeticoes`; a API cria todos ou nenhum
  - **Sem data para acabar** (`semFimACadaSemanas`): o combinado fica em `Repeticao`, e a API mantém as próximas 8 semanas marcadas. Os passeios novos são criados quando alguém da empresa abre a agenda (`RepeticoesService.renovar`), com o preço do dia, só depois que o outro lado aceitou. Se ninguém abrir o app por muito tempo, as datas que passaram não são criadas
  - Ela segura o horário do passeador também depois das 8 semanas. Acaba quando o cliente ou o admin cancela "todos os próximos", quando o passeador toca em "Parar repetição" (cancela aquele passeio e os próximos dele; na tela, ele não cancela só um passeio confirmado), quando não sobra nenhum passeio aberto ou quando todos os pets dela são removidos (os passeios já marcados ficam e precisam ser cancelados)
  - O passeador que está em uma repetição só pode ser removido depois que o admin troca o passeador também nos próximos
- **Mudar dia ou horário**, até o passeio começar: o admin muda na hora. Em passeio confirmado, cliente e passeador propõem (`novaData`) e o outro aceita ou mantém a atual. Em pedido ainda sem resposta, a data muda no próprio pedido. Vale só para aquele passeio, não para a repetição
- **Prazo de cancelamento**: depois do prazo da empresa, o cliente não cancela um passeio confirmado pelo app e vê o telefone da empresa. Admin e passeador não têm prazo
- **Contato do cliente** no detalhe do passeio, com ligar, WhatsApp e mapa: o admin sempre vê; o passeador, só enquanto o passeio está aberto. Nunca vai nas listas
- Valor do item = preço combinado com o cliente; sem ele, o preço próprio aprovado do passeador; sem os dois, o do catálogo
- Relatório por item (início/fim, checklist, observações, **fotos enviadas pelo celular**). Com todos os itens com relatório, vira `FINALIZADO`
- "Passeio já concluído": depois do horário, o passeador registra o relatório sem ter apertado "iniciar"
- **Conflito de horário**: se o passeador já tem passeio aberto naquele período, o cliente é bloqueado (sem saber de quem é) e o admin ou passeador recebe um aviso e pode confirmar (`permitirConflito`, para passeio em grupo). Vale ao agendar (em cada data da repetição), aceitar pedido, mudar a data e trocar passeador. Uma data proposta também segura o horário. Dois pets do mesmo cliente no mesmo horário não são conflito
- Passeio já pago não pode ser cancelado: antes, o admin desfaz o recebimento
- **Avisos no menu**: número no menu com o que espera resposta (pedidos e novas datas para o passeador e o cliente, aprovações para o admin; uma repetição conta como um). Atualiza sozinho a cada minuto e aparece no título da aba. Ainda **não há notificação push nem email** desses eventos

**Pets (assistidos)**
- Espécie, raça, porte, idade, **foto enviada** e briefing ("Informações importantes" e "Lembretes")
- Cadastram: o cliente (os próprios) e o admin. Editam: admin, dono e o passeador responsável

**Financeiro do admin**
- Por mês (data do passeio): Recebido, A receber, Previsto. Filtros por **cliente** e por **passeador**
- Marcar como recebido (forma + data), "Em aberto" por cliente, ranking por serviço e por passeador
- **Gráfico de barras dos últimos 6 meses**
- **Pagamento da equipe**: quanto pagar a cada passeador (comissão sobre os passeios concluídos ou salário) e quanto fica para a empresa
- A comissão é **gravada no passeio quando ele é concluído** (`OrdemServicoItem.comissaoPercentual`): mudar a comissão não altera o passado. Quem foi removido continua aparecendo nos meses em que fez passeios
- Comissão e salário nunca vão para o cliente nem para outro passeador (`apresentar` e `VINCULO_SEGURO`)
- **Limite conhecido:** o salário fixo e a troca de comissão para salário ainda usam o valor atual em meses antigos (falta um "fechar o mês")
- Pedidos não aceitos, cancelados e recusados ficam fora das contas

**Financeiro do passeador**
- Quanto ganha no mês (comissão ou salário), quanto ainda pode ganhar com o que está agendado, lista dos passeios, **mesmo gráfico de 6 meses** e ranking por serviço

**App instalável (PWA)**
- Manifesto, ícones, tela cheia, cor da barra do sistema, respeita entalhe e barra de gestos
- Botão "Instalar o app no celular" no menu da conta e aviso na tela inicial (no iPhone mostra o passo a passo do Safari)
- Service worker guarda os arquivos do app (abre rápido e sem internet mostra a última versão). Nunca guarda dados da API nem fotos. Só é registrado no site final (`npm run build`), não no modo de desenvolvimento

## Stack técnica

Monorepo com npm workspaces (`apps/*`):

- **`apps/api`**: NestJS 10 + Prisma 6 + PostgreSQL 16, JWT (passport), class-validator, nodemailer, multer (upload), @nestjs/throttler
- **`apps/web`**: React 19 + Vite + TypeScript + Tailwind CSS 4 + React Router 7 + TanStack Query + axios + lucide-react
- **Banco**: Postgres via `docker-compose.yml` (usuário, senha e banco `universal`, porta 5432)

Como rodar: `docker compose up -d`, depois `npm run dev:api` (porta 3000) e `npm run dev --workspace=web -- --host` (porta 5173, aberto para a rede). O site repassa `/api` e `/uploads` para a API. Rode **uma** instância de cada; dois `nest start --watch` juntos disputam a porta.

Pelo celular na mesma rede: `http://<IP do computador>:5173`. Redes de empresa/faculdade costumam isolar os aparelhos; nesse caso use o roteador do celular. Instalar como app exige **https** (ou localhost), então pelo IP da rede não aparece o botão de instalar.

**Testes** (precisam do banco do Docker ligado): `npm run test:e2e --workspace=api`. Rodam em um banco separado, `universal_test`, e cobrem comissão, convites, remoção, cancelamento e prazo, conflitos, vários pets, repetição (com e sem fim), mudança de data, contato, status e isolamento entre empresas.

**Produção:** Vercel (`vercel.json`), com a API como função (`api/index.js`), fotos no Vercel Blob e banco Neon. As migrations rodam sozinhas no deploy de produção.

### Modelo de dados (Prisma)

- `User` (telefone, `endereco`, `instrucoesAcesso`), `RedefinicaoSenha`
- `Empresa`: nome, documento, telefone, `segmento` (só `PET`), `modeloRemuneracao` (`COMISSAO`/`SALARIO`), `prazoCancelamentoHoras`, logoUrl
- `Vinculo`: user + empresa + papel + status; cliente tem `vinculoResponsavelId`; passeador tem `comissaoPercentual` e `salarioMensal`
- `Convite`: papel, token, email, expiração, responsável (cliente), `servicoIds` (passeador)
- `Servico`: nome, descrição, valor, `duracaoMinutos`, ativo, `aprovado`, `criadoPorVinculoId`
- `ExecutorServico`: quem faz qual serviço, com `valor` próprio aprovado e `valorProposto` aguardando
- `PrecoCliente`: cliente + serviço + valor combinado
- `CampoRelatorio`, `OrdemServico` (status, data, valor, pagoEm, formaPagamento, `assistidos`, `serieId`, `novaData`, `novaDataPor`), `OrdemServicoItem` (valor e `comissaoPercentual` gravados), `Relatorio` (fotos), `RelatorioValor`
- `Repeticao` e `RepeticaoItem`: a repetição sem data para acabar (intervalo, próximas datas, pets, serviços e passeadores)
- `Assistido`: o pet (nome, foto, dados, informações, lembretes)

### Principais rotas da API

- `auth`: registro, login, me, senha, esqueci-senha, redefinir-senha
- `empresas`: criar, minhas (com responsável e remuneração), dados, membros, clientes, responsável, `PATCH membros/:id/remuneracao`, serviços sugeridos
- `empresas/:id/convites` e `convites/:token`
- `empresas/:id/servicos`: CRUD, executores, campos-relatorio, `POST/DELETE :id/meu-preco`, `PATCH/DELETE :id/executores/:vid/preco`, `PATCH :id/aprovacao`, `DELETE :id/pedido`
- `GET/PUT empresas/:id/clientes/:vinculoId/precos`: preços combinados com o cliente
- `empresas/:id/ordens-servico`: criar, listar, detalhe, status, pagamento, relatório, `PATCH :id/data` (mudar a data), `PATCH :id/data/resposta`, `PATCH :id/itens/:itemId/executor` (trocar passeador)
- `empresas/:id/assistidos`
- `POST uploads` (foto, logado, JPG/PNG/WebP até 5 MB) e `GET /uploads/<arquivo>`

Controle de acesso por empresa: `EmpresaRoleGuard` + `@Roles(...)`; cada serviço confere se o registro é da empresa.

## Pendências conhecidas (antes de colocar no ar)

- **Nada usado por pessoas reais ainda**
- **Fotos**: no computador ficam em `apps/api/uploads`; na Vercel, no Vercel Blob. Ainda não há cota por usuário
- **Notificações**: pedidos e aceites só aparecem com o app aberto. Faltam email ou push (e o link do relatório para WhatsApp)
- **SMTP** não configurado: emails só aparecem no console da API
- **Testes automatizados**: as regras da API estão cobertas; falta testar as contas do financeiro que ficam no site (`lib/financeiro.ts` e as páginas)
- **Antes do deploy com a migration `email_minusculo`**: conferir se há contas que só diferem por maiúsculas (a consulta está no arquivo da migration)
- **Em produção** o site precisa ser servido no mesmo endereço da API (proxy de `/api` e `/uploads`), com https
