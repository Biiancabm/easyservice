import { IsNotEmpty, IsOptional, MinLength } from 'class-validator';
import { EmailNormalizado } from '../../common/decorators/email-normalizado.decorator';

export class RegisterDto {
  @IsNotEmpty()
  nome: string;

  @EmailNormalizado()
  email: string;

  @MinLength(6)
  senha: string;

  @IsOptional()
  telefone?: string;
}
