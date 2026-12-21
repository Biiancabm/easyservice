import { Transform } from 'class-transformer';

// Tira os espaços das pontas antes de validar: um nome só com espaços conta como vazio
export function SemEspacos() {
  return Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
}
