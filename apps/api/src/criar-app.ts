import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';
import { PASTA_UPLOADS } from './uploads/uploads.config';

// Monta a API já configurada. Usada pelo main.ts (no computador) e pela função da
// Vercel (api/index.js na raiz do repositório), que não chama listen().
export async function criarApp() {
  // Adaptador passado direto: no monorepo o npm deixa @nestjs/core na raiz e
  // @nestjs/platform-express dentro de apps/api, e a Nest sozinha não o encontra de lá.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter());
  // A logo da empresa vai no corpo da requisição como imagem em base64 (já reduzida no navegador)
  app.useBodyParser('json', { limit: '1mb' });
  // O site chama a API pelo mesmo endereço (o Vite repassa /api). CORS só libera os endereços do
  // site listados em FRONTEND_URL (separados por vírgula), não qualquer origem.
  const origens = (process.env.FRONTEND_URL ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({ origin: origens });
  // O IP real vem no X-Forwarded-For. No computador só vale se vier do Vite (mesma máquina);
  // na Vercel o próprio servidor dela regrava esse cabeçalho com o IP de quem acessou.
  // Sem isso, o limite de tentativas contaria todo mundo como um só endereço.
  app.set('trust proxy', process.env.VERCEL ? true : 'loopback');
  // Fotos enviadas (pets e relatórios). O nome do arquivo é aleatório e impossível de adivinhar.
  // Na Vercel quem serve /uploads é o Vercel Blob (veja vercel.json).
  app.useStaticAssets(PASTA_UPLOADS, { prefix: '/uploads/' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true }),
  );
  app.useGlobalFilters(new PrismaExceptionFilter());
  return app;
}
