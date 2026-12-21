import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

class PrecoDoServicoDto {
  @IsString()
  @IsNotEmpty()
  servicoId: string;

  // null volta ao preço normal
  @ValidateIf((dto: PrecoDoServicoDto) => dto.valor !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  valor: number | null;
}

// Só os serviços enviados mudam; os outros ficam como estão
export class DefinirPrecosClienteDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PrecoDoServicoDto)
  precos: PrecoDoServicoDto[];
}
