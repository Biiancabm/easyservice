import { IsNotEmpty, MinLength } from 'class-validator';
import { EmailNormalizado } from '../../common/decorators/email-normalizado.decorator';
import { SemEspacos } from '../../common/decorators/sem-espacos.decorator';
import { Telefone } from '../../common/decorators/telefone.decorator';

export class RegisterDto {
  @SemEspacos()
  @IsNotEmpty()
  nome: string;

  @EmailNormalizado()
  email: string;

  @MinLength(6)
  senha: string;

  @Telefone()
  telefone?: string;
}
