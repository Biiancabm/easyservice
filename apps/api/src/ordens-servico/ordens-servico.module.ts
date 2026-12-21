import { Module } from '@nestjs/common';
import { OrdensServicoController } from './ordens-servico.controller';
import { OrdensServicoService } from './ordens-servico.service';
import { RepeticoesService } from './repeticoes.service';

@Module({
  controllers: [OrdensServicoController],
  providers: [OrdensServicoService, RepeticoesService],
})
export class OrdensServicoModule {}
