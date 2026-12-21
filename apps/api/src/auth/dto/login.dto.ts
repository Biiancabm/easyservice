import { IsNotEmpty } from 'class-validator';
import { EmailNormalizado } from '../../common/decorators/email-normalizado.decorator';

export class LoginDto {
  @EmailNormalizado()
  email: string;

  @IsNotEmpty()
  senha: string;
}
