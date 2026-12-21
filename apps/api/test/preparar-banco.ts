import { execSync } from 'child_process';
import './ambiente';

// Cria o banco de testes, se ainda não existir, e aplica as migrations
export default function prepararBanco() {
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
}
