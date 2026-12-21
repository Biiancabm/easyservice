import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PapelVinculo, Vinculo } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DefinirPrecosClienteDto } from './dto/precos-cliente.dto';

// Preço combinado com um cliente em um serviço (ex.: mais baixo por ele ter vários pets).
// Vale no lugar do preço do passeador e do preço da empresa.
@Injectable()
export class PrecosClienteService {
  constructor(private readonly prisma: PrismaService) {}

  // Veem: o admin, o próprio cliente e o passeador responsável por ele
  async listar(empresaId: string, vinculoClienteId: string, quemPede: Vinculo) {
    const cliente = await this.buscarCliente(empresaId, vinculoClienteId);
    const podeVer =
      quemPede.papel === PapelVinculo.ADMIN ||
      cliente.id === quemPede.id ||
      cliente.vinculoResponsavelId === quemPede.id;
    if (!podeVer) {
      throw new ForbiddenException('Você não tem acesso aos preços desse cliente');
    }
    return this.prisma.precoCliente.findMany({
      where: { vinculoClienteId },
      select: { servicoId: true, valor: true },
    });
  }

  async definir(
    empresaId: string,
    vinculoClienteId: string,
    quemPede: Vinculo,
    dto: DefinirPrecosClienteDto,
  ) {
    await this.buscarCliente(empresaId, vinculoClienteId);

    const ids = [...new Set(dto.precos.map((p) => p.servicoId))];
    const validos = await this.prisma.servico.count({
      where: { id: { in: ids }, empresaId, aprovado: true },
    });
    if (ids.length !== dto.precos.length || validos !== ids.length) {
      throw new BadRequestException('Algum dos serviços não é válido');
    }

    await this.prisma.$transaction(
      dto.precos.map(({ servicoId, valor }) =>
        valor === null
          ? this.prisma.precoCliente.deleteMany({ where: { vinculoClienteId, servicoId } })
          : this.prisma.precoCliente.upsert({
              where: { vinculoClienteId_servicoId: { vinculoClienteId, servicoId } },
              create: { vinculoClienteId, servicoId, valor },
              update: { valor },
            }),
      ),
    );
    return this.listar(empresaId, vinculoClienteId, quemPede);
  }

  private async buscarCliente(empresaId: string, vinculoClienteId: string) {
    const cliente = await this.prisma.vinculo.findUnique({ where: { id: vinculoClienteId } });
    if (!cliente || cliente.empresaId !== empresaId || cliente.papel !== PapelVinculo.CLIENTE) {
      throw new NotFoundException('Cliente não encontrado');
    }
    return cliente;
  }
}
