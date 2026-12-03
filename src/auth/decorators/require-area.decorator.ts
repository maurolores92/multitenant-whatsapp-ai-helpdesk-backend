import { SetMetadata } from '@nestjs/common';
import { AgentArea } from '@prisma/client';

export const AREA_KEY = 'requiredArea';

/** Restringe el endpoint a usuarios con acceso al módulo indicado. Usar junto a AreaGuard. */
export const RequireArea = (area: AgentArea) => SetMetadata(AREA_KEY, area);
