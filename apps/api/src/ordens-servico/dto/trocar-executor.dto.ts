import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

// Admin passa um serviço do passeio para outro passeador
export class TrocarExecutorDto {
  @IsString()
  @IsNotEmpty()
  vinculoExecutorId: string;

  // Confirma a troca mesmo com outro passeio no mesmo horário
  @IsOptional()
  @IsBoolean()
  permitirConflito?: boolean;
}
