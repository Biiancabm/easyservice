import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail } from 'class-validator';

// Email sem espaços e em minúsculas: "Ana@Gmail.com" e "ana@gmail.com" são a mesma conta
export function EmailNormalizado() {
  return applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)),
    IsEmail(),
  );
}
