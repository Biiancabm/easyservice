import { ModeloRemuneracao } from '@prisma/client';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, Max, Min } from 'class-validator';
import { Telefone } from '../../common/decorators/telefone.decorator';
import { IsLogo } from './logo.validator';

export class UpdateEmpresaDto {
  @IsOptional()
  @IsNotEmpty()
  nome?: string;

  @IsOptional()
  @IsEnum(ModeloRemuneracao)
  modeloRemuneracao?: ModeloRemuneracao;

  @IsOptional()
  documento?: string;

  @Telefone()
  telefone?: string;

  // Até quantas horas antes o cliente pode cancelar sozinho (0 = sem prazo)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(168)
  prazoCancelamentoHoras?: number;

  @IsLogo()
  logoUrl?: string | null;
}
