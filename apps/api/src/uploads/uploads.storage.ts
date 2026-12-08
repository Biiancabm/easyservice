import { put } from '@vercel/blob';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { PASTA_UPLOADS } from './uploads.config';

// Guarda uma foto com o nome dado. O endereço dela é sempre /uploads/<nome>:
// - na Vercel (BLOB_READ_WRITE_TOKEN definido) vai para o Vercel Blob, em uploads/<nome>,
//   e o vercel.json repassa /uploads/* para o Blob;
// - no computador vai para a pasta apps/api/uploads, servida pela própria API.
export async function guardarFoto(nome: string, conteudo: Buffer, tipo: string) {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    await put(`uploads/${nome}`, conteudo, { access: 'public', contentType: tipo });
    return;
  }
  await mkdir(PASTA_UPLOADS, { recursive: true });
  await writeFile(join(PASTA_UPLOADS, nome), conteudo);
}
