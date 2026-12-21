import { IsBoolean, IsDateString, IsOptional } from 'class-validator';

export class RemarcarDto {
  @IsDateString()
  dataAgendada: string;

  // Admin e passeador: confirma mesmo com outro passeio no mesmo horário
  @IsOptional()
  @IsBoolean()
  permitirConflito?: boolean;
}

// Resposta a uma nova data proposta pelo outro lado. Quem propôs desiste com aceitar: false
export class ResponderRemarcacaoDto {
  @IsBoolean()
  aceitar: boolean;

  @IsOptional()
  @IsBoolean()
  permitirConflito?: boolean;
}
