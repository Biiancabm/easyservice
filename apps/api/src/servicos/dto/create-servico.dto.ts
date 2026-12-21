import {
  IsArray,
  IsNotEmpty,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateServicoDto {
  @IsNotEmpty()
  nome: string;

  @IsOptional()
  @IsString()
  descricao?: string;

  @IsNumber()
  @IsPositive()
  valor: number;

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
}
