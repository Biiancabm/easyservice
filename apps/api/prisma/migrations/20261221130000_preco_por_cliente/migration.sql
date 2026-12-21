-- CreateTable
CREATE TABLE "PrecoCliente" (
    "id" TEXT NOT NULL,
    "vinculoClienteId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,
    "valor" DECIMAL(10,2) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrecoCliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PrecoCliente_vinculoClienteId_servicoId_key" ON "PrecoCliente"("vinculoClienteId", "servicoId");

-- AddForeignKey
ALTER TABLE "PrecoCliente" ADD CONSTRAINT "PrecoCliente_vinculoClienteId_fkey" FOREIGN KEY ("vinculoClienteId") REFERENCES "Vinculo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrecoCliente" ADD CONSTRAINT "PrecoCliente_servicoId_fkey" FOREIGN KEY ("servicoId") REFERENCES "Servico"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

