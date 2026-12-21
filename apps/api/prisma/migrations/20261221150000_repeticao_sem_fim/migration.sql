-- CreateTable
CREATE TABLE "Repeticao" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "vinculoClienteId" TEXT NOT NULL,
    "criadoPorId" TEXT NOT NULL,
    "intervaloSemanas" INTEGER NOT NULL,
    "proximas" TIMESTAMP(3)[],
    "confirmada" BOOLEAN NOT NULL DEFAULT false,
    "observacoes" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Repeticao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepeticaoItem" (
    "id" TEXT NOT NULL,
    "repeticaoId" TEXT NOT NULL,
    "servicoId" TEXT NOT NULL,
    "vinculoExecutorId" TEXT NOT NULL,

    CONSTRAINT "RepeticaoItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_PetsDaRepeticao" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_PetsDaRepeticao_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "Repeticao_empresaId_idx" ON "Repeticao"("empresaId");

-- CreateIndex
CREATE INDEX "_PetsDaRepeticao_B_index" ON "_PetsDaRepeticao"("B");

-- AddForeignKey
ALTER TABLE "Repeticao" ADD CONSTRAINT "Repeticao_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Repeticao" ADD CONSTRAINT "Repeticao_vinculoClienteId_fkey" FOREIGN KEY ("vinculoClienteId") REFERENCES "Vinculo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Repeticao" ADD CONSTRAINT "Repeticao_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepeticaoItem" ADD CONSTRAINT "RepeticaoItem_repeticaoId_fkey" FOREIGN KEY ("repeticaoId") REFERENCES "Repeticao"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepeticaoItem" ADD CONSTRAINT "RepeticaoItem_servicoId_fkey" FOREIGN KEY ("servicoId") REFERENCES "Servico"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepeticaoItem" ADD CONSTRAINT "RepeticaoItem_vinculoExecutorId_fkey" FOREIGN KEY ("vinculoExecutorId") REFERENCES "Vinculo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_PetsDaRepeticao" ADD CONSTRAINT "_PetsDaRepeticao_A_fkey" FOREIGN KEY ("A") REFERENCES "Assistido"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_PetsDaRepeticao" ADD CONSTRAINT "_PetsDaRepeticao_B_fkey" FOREIGN KEY ("B") REFERENCES "Repeticao"("id") ON DELETE CASCADE ON UPDATE CASCADE;

