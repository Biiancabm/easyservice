import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { PapelVinculo, Vinculo } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentVinculo } from '../common/decorators/current-vinculo.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { EmpresaRoleGuard } from '../common/guards/empresa-role.guard';
import { DefinirPrecosClienteDto } from './dto/precos-cliente.dto';
import { PrecosClienteService } from './precos-cliente.service';

@Controller('empresas/:empresaId/clientes/:vinculoClienteId/precos')
@UseGuards(JwtAuthGuard, EmpresaRoleGuard)
export class PrecosClienteController {
  constructor(private readonly precosClienteService: PrecosClienteService) {}

  @Get()
  listar(
    @Param('empresaId') empresaId: string,
    @Param('vinculoClienteId') vinculoClienteId: string,
    @CurrentVinculo() vinculo: Vinculo,
  ) {
    return this.precosClienteService.listar(empresaId, vinculoClienteId, vinculo);
  }

  @Put()
  @Roles(PapelVinculo.ADMIN)
  definir(
    @Param('empresaId') empresaId: string,
    @Param('vinculoClienteId') vinculoClienteId: string,
    @CurrentVinculo() vinculo: Vinculo,
    @Body() dto: DefinirPrecosClienteDto,
  ) {
    return this.precosClienteService.definir(empresaId, vinculoClienteId, vinculo, dto);
  }
}
