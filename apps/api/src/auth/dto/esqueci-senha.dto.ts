import { EmailNormalizado } from '../../common/decorators/email-normalizado.decorator';

export class EsqueciSenhaDto {
  @EmailNormalizado()
  email: string;
}
