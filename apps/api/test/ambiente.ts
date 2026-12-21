// Ambiente dos testes: um banco só deles, no mesmo Postgres do docker-compose.
// Nunca o banco de trabalho: o nome precisa terminar em _test.
const url =
  process.env.TEST_DATABASE_URL ?? 'postgresql://universal:universal@localhost:5432/universal_test?schema=public';
if (!new URL(url).pathname.endsWith('_test')) {
  throw new Error('Os testes só rodam em um banco com nome terminado em _test');
}
process.env.DATABASE_URL = url;
process.env.JWT_SECRET = 'segredo-dos-testes';
process.env.SMTP_HOST = ''; // nenhum email sai dos testes
