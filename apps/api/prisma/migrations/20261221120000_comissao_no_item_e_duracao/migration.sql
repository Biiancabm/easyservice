-- AlterTable
ALTER TABLE "OrdemServicoItem" ADD COLUMN     "comissaoPercentual" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "Servico" ADD COLUMN     "duracaoMinutos" INTEGER NOT NULL DEFAULT 60;

-- Passeios já concluídos ficam com a comissão que o passeador tem hoje
UPDATE "OrdemServicoItem" AS item
SET "comissaoPercentual" = v."comissaoPercentual"
FROM "Vinculo" AS v, "OrdemServico" AS os
WHERE v."id" = item."vinculoExecutorId"
  AND os."id" = item."ordemServicoId"
  AND (
    os."status" IN ('FINALIZADO', 'RECEBIDO')
    OR EXISTS (SELECT 1 FROM "Relatorio" r WHERE r."ordemServicoItemId" = item."id")
  );

-- O serviço sugerido de 30 minutos
UPDATE "Servico" SET "duracaoMinutos" = 30 WHERE "nome" = 'Passeio de 30 minutos';
