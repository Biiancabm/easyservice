import {
  BadRequestException,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { guardarFoto } from './uploads.storage';

const EXTENSOES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

// Recebe uma foto (pet, relatório do passeio) e devolve o endereço dela.
// O navegador já reduz a imagem antes de enviar.
@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class UploadsController {
  @Post()
  @UseInterceptors(
    FileInterceptor('arquivo', {
      // Fica na memória até ser guardada (o disco da Vercel não guarda arquivos)
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
      fileFilter: (_req, arquivo, cb) => {
        if (EXTENSOES[arquivo.mimetype]) return cb(null, true);
        cb(new BadRequestException('Envie uma imagem JPG, PNG ou WebP'), false);
      },
    }),
  )
  async enviar(@UploadedFile() arquivo?: Express.Multer.File) {
    if (!arquivo) {
      throw new BadRequestException('Nenhuma imagem enviada');
    }
    const nome = `${randomUUID()}${EXTENSOES[arquivo.mimetype]}`;
    await guardarFoto(nome, arquivo.buffer, arquivo.mimetype);
    return { url: `/uploads/${nome}` };
  }
}
