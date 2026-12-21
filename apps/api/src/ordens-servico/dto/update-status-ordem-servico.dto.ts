import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { StatusOS } from '@prisma/client';

export class UpdateStatusOrdemServicoDto {
  @IsEnum(StatusOS)
  status: StatusOS;

  // Aceita o pedido mesmo com outro passeio no mesmo horário
  @IsOptional()
  @IsBoolean()
  permitirConflito?: boolean;
}
