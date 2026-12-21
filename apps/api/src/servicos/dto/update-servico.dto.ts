import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class UpdateServicoDto {
  @IsOptional()
  @IsString()
  nome?: string;

  @IsOptional()
  @IsString()
  descricao?: string;

  @IsOptional()
  @IsNumber()
  @IsPositive()
  valor?: number;

  // Quanto tempo ocupa a agenda do passeador (até 24 horas)
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  duracaoMinutos?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  fotos?: string[];

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;
}
