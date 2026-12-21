import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { SemEspacos } from '../../common/decorators/sem-espacos.decorator';
import { Telefone } from '../../common/decorators/telefone.decorator';

export class UpdatePerfilDto {
  @IsOptional()
  @SemEspacos()
  @IsString()
  @IsNotEmpty()
  nome?: string;

  @Telefone()
  telefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'O endereço pode ter até 200 letras' })
  endereco?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'As instruções podem ter até 300 letras' })
  instrucoesAcesso?: string;
}
