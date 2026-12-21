import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { ItemOrdemServicoDto } from './item-ordem-servico.dto';

export class CreateOrdemServicoDto {
  // Admin e passeador escolhem o cliente; o cliente pede sempre para si
  @IsOptional()
  @IsString()
  vinculoClienteId?: string;

  // Os pets desse passeio. O preço de cada serviço é cobrado por pet
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  assistidoIds?: string[];

  @IsDateString()
  dataAgendada: string;

  // Outras datas do mesmo passeio ("toda segunda e quarta"). O navegador calcula, no fuso da pessoa
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(59, { message: 'Dá para agendar até 60 passeios de uma vez. Escolha uma data final mais próxima.' })
  @ArrayUnique()
  @IsDateString({}, { each: true })
  repeticoes?: string[];

  // Sem data para acabar: as datas acima são só as do primeiro ciclo (uma por dia da semana)
  // e a API segue a partir delas. 1 = toda semana, 2 = a cada 15 dias
  @IsOptional()
  @IsIn([1, 2])
  semFimACadaSemanas?: number;

  @IsOptional()
  observacoes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ItemOrdemServicoDto)
  itens: ItemOrdemServicoDto[];

  // Admin e passeador: confirma mesmo com outro passeio no mesmo horário (ex.: passeio em grupo)
  @IsOptional()
  @IsBoolean()
  permitirConflito?: boolean;
}
