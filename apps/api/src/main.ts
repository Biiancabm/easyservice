import { criarApp } from './criar-app';

async function bootstrap() {
  const app = await criarApp();
  await app.listen(3000, '0.0.0.0');
}
bootstrap();
