import { Module } from '@nestjs/common';
import { PrecosClienteController } from './precos-cliente.controller';
import { PrecosClienteService } from './precos-cliente.service';
import { ServicosController } from './servicos.controller';
import { ServicosService } from './servicos.service';

@Module({
  controllers: [ServicosController, PrecosClienteController],
  providers: [ServicosService, PrecosClienteService],
})
export class ServicosModule {}
