-- Contato do cliente e prazo para ele cancelar sozinho
ALTER TABLE "User" ADD COLUMN "endereco" TEXT,
ADD COLUMN "instrucoesAcesso" TEXT;
ALTER TABLE "Empresa" ADD COLUMN "prazoCancelamentoHoras" INTEGER NOT NULL DEFAULT 24;

-- Repetição e proposta de nova data
ALTER TABLE "OrdemServico" ADD COLUMN "serieId" TEXT,
ADD COLUMN "novaData" TIMESTAMP(3),
ADD COLUMN "novaDataPor" "PapelVinculo";
CREATE INDEX "OrdemServico_serieId_idx" ON "OrdemServico"("serieId");

-- Vários pets por passeio (A = Assistido, B = OrdemServico)
CREATE TABLE "_PetsDoPasseio" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_PetsDoPasseio_AB_pkey" PRIMARY KEY ("A","B")
);
CREATE INDEX "_PetsDoPasseio_B_index" ON "_PetsDoPasseio"("B");
ALTER TABLE "_PetsDoPasseio" ADD CONSTRAINT "_PetsDoPasseio_A_fkey" FOREIGN KEY ("A") REFERENCES "Assistido"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_PetsDoPasseio" ADD CONSTRAINT "_PetsDoPasseio_B_fkey" FOREIGN KEY ("B") REFERENCES "OrdemServico"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Copia o pet de cada passeio já existente e só depois remove a coluna antiga
INSERT INTO "_PetsDoPasseio" ("A", "B")
SELECT "assistidoId", "id" FROM "OrdemServico" WHERE "assistidoId" IS NOT NULL;

ALTER TABLE "OrdemServico" DROP CONSTRAINT "OrdemServico_assistidoId_fkey";
ALTER TABLE "OrdemServico" DROP COLUMN "assistidoId";
