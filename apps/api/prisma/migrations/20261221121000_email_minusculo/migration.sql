-- Email sempre em minúsculas e sem espaços, como a API passa a salvar e buscar.
-- Se duas contas só diferirem por maiúsculas, o índice único faz esta migration falhar
-- (de propósito: é preciso decidir qual conta fica). Para conferir antes:
--   SELECT lower(trim("email")), count(*) FROM "User" GROUP BY 1 HAVING count(*) > 1;
UPDATE "User" SET "email" = lower(trim("email")) WHERE "email" <> lower(trim("email"));
UPDATE "Convite" SET "emailConvidado" = lower(trim("emailConvidado"))
WHERE "emailConvidado" <> lower(trim("emailConvidado"));
