import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { PapelVinculo, Vinculo } from '@prisma/client';
import { CurrentUser, CurrentUserPayload } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentVinculo } from '../common/decorators/current-vinculo.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { EmpresaRoleGuard } from '../common/guards/empresa-role.guard';
import { CreateOrdemServicoDto } from './dto/create-ordem-servico.dto';
import { CreateRelatorioDto } from './dto/create-relatorio.dto';
import { RegistrarPagamentoDto } from './dto/registrar-pagamento.dto';
import { RemarcarDto, ResponderRemarcacaoDto } from './dto/remarcar.dto';
import { TrocarExecutorDto } from './dto/trocar-executor.dto';
import { UpdateStatusOrdemServicoDto } from './dto/update-status-ordem-servico.dto';
import { OrdensServicoService } from './ordens-servico.service';

@Controller('empresas/:empresaId/ordens-servico')
@UseGuards(JwtAuthGuard, EmpresaRoleGuard)
export class OrdensServicoController {
  constructor(private readonly ordensServicoService: OrdensServicoService) {}

  // Admin agenda direto; passeador e cliente criam um pedido que o outro lado aceita
  @Post()
  create(
    @Param('empresaId') empresaId: string,
    @CurrentUser() user: CurrentUserPayload,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: CreateOrdemServicoDto,
  ) {
    return this.ordensServicoService.create(empresaId, user.id, vinculo, dto);
  }

  @Get()
  findAll(
    @Param('empresaId') empresaId: string,
    @CurrentVinculo() vinculo: Vinculo,
  ) {
    return this.ordensServicoService.findAllDaEmpresa(empresaId, vinculo);
  }

  @Get(':ordemServicoId')
  findOne(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @CurrentVinculo() vinculo: Vinculo,
  ) {
    return this.ordensServicoService.findOne(empresaId, ordemServicoId, vinculo);
  }

  @Patch(':ordemServicoId/status')
  updateStatus(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: UpdateStatusOrdemServicoDto,
  ) {
    return this.ordensServicoService.updateStatus(
      empresaId,
      ordemServicoId,
      vinculo,
      dto,
    );
  }

  // Admin muda na hora; cliente e passeador propõem e o outro lado aceita
  @Patch(':ordemServicoId/data')
  remarcar(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: RemarcarDto,
  ) {
    return this.ordensServicoService.remarcar(empresaId, ordemServicoId, vinculo, dto);
  }

  @Patch(':ordemServicoId/data/resposta')
  responderRemarcacao(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: ResponderRemarcacaoDto,
  ) {
    return this.ordensServicoService.responderRemarcacao(empresaId, ordemServicoId, vinculo, dto);
  }

  // Financeiro: só o administrador marca o valor como recebido
  @Patch(':ordemServicoId/pagamento')
  @Roles(PapelVinculo.ADMIN)
  registrarPagamento(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @Body() dto: RegistrarPagamentoDto,
  ) {
    return this.ordensServicoService.registrarPagamento(empresaId, ordemServicoId, dto);
  }

  @Patch(':ordemServicoId/itens/:itemId/executor')
  @Roles(PapelVinculo.ADMIN)
  trocarExecutor(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @Param('itemId') itemId: string,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: TrocarExecutorDto,
  ) {
    return this.ordensServicoService.trocarExecutor(
      empresaId,
      ordemServicoId,
      itemId,
      vinculo,
      dto,
    );
  }

  @Post(':ordemServicoId/itens/:itemId/relatorio')
  criarRelatorio(
    @Param('empresaId') empresaId: string,
    @Param('ordemServicoId') ordemServicoId: string,
    @Param('itemId') itemId: string,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: CreateRelatorioDto,
  ) {
    return this.ordensServicoService.criarRelatorio(
      empresaId,
      ordemServicoId,
      itemId,
      vinculo,
      dto,
    );
  }
}
