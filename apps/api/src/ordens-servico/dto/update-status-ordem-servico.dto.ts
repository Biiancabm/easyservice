import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { StatusOS } from '@prisma/client';

export class UpdateStatusOrdemServicoDto {
  @IsEnum(StatusOS)
  status: StatusOS;

  // Passeio que se repete: aplica também aos próximos da mesma repetição que estão na mesma situação
  @IsOptional()
  @IsBoolean()
  serie?: boolean;

  // Aceita o pedido mesmo com outro passeio no mesmo horário
  @IsOptional()
  @IsBoolean()
  permitirConflito?: boolean;
}
