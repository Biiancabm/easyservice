import { applyDecorators } from '@nestjs/common';
import { IsOptional, Matches, ValidateIf } from 'class-validator';

// Opcional; vazio apaga. Aceita como a pessoa costuma escrever: (11) 91234-5678, +55 11...
export function Telefone() {
  return applyDecorators(
    IsOptional(),
    ValidateIf((_dto, valor) => valor !== ''),
    Matches(/^(?=(?:\D*\d){10,13}\D*$)[\d\s()+.-]{10,25}$/, {
      message: 'Digite o telefone com DDD, como (11) 91234-5678',
    }),
  );
}
