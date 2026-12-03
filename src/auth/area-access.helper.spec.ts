import { BadRequestException } from '@nestjs/common';
import { AgentArea, Role } from '@prisma/client';
import {
  buildAgentAreaFilter,
  canAccessArea,
  normalizeAreasForRole,
  resolveUserAreas,
} from './area-access.helper';

describe('area-access.helper', () => {
  describe('resolveUserAreas', () => {
    it('debe otorgar todas las áreas al administrador aunque no tenga áreas guardadas', () => {
      const admin = { role: Role.ADMIN, areas: [] };

      const areas = resolveUserAreas(admin);

      expect(areas).toEqual(Object.values(AgentArea));
    });

    it('debe limitar al operador a sus áreas asignadas', () => {
      const operator = { role: Role.OPERATOR, areas: [AgentArea.ACCOUNTING] };

      const areas = resolveUserAreas(operator);

      expect(areas).toEqual([AgentArea.ACCOUNTING]);
    });
  });

  describe('canAccessArea', () => {
    it('debe impedir que un operador de Contadores acceda a Soporte Técnico', () => {
      const accountingAreas = [AgentArea.ACCOUNTING];

      const allowed = canAccessArea(
        accountingAreas,
        AgentArea.TECHNICAL_SERVICE,
      );

      expect(allowed).toBe(false);
    });

    it('debe tratar los registros sin agente como de Soporte Técnico', () => {
      const technicalAreas = [AgentArea.TECHNICAL_SERVICE];

      const allowed = canAccessArea(technicalAreas, null);

      expect(allowed).toBe(true);
    });
  });

  describe('buildAgentAreaFilter', () => {
    it('debe incluir registros sin agente solo si el usuario tiene Soporte Técnico', () => {
      const accountingOnly = [AgentArea.ACCOUNTING];

      const filter = buildAgentAreaFilter(accountingOnly);

      expect(filter.OR).toEqual([{ agent: { area: { in: accountingOnly } } }]);
    });

    it('debe agregar los registros históricos sin agente para Soporte Técnico', () => {
      const technicalOnly = [AgentArea.TECHNICAL_SERVICE];

      const filter = buildAgentAreaFilter(technicalOnly);

      expect(filter.OR).toContainEqual({ agentId: null });
    });
  });

  describe('normalizeAreasForRole', () => {
    it('debe guardar áreas vacías para el administrador', () => {
      const requested = [AgentArea.ACCOUNTING];

      const areas = normalizeAreasForRole(Role.ADMIN, requested);

      expect(areas).toEqual([]);
    });

    it('debe lanzar una excepción si el operador no tiene módulos', () => {
      const requested: AgentArea[] = [];

      const act = () => normalizeAreasForRole(Role.OPERATOR, requested);

      expect(act).toThrow(BadRequestException);
    });

    it('debe descartar duplicados y áreas no asignables', () => {
      const requested = [
        AgentArea.TECHNICAL_SERVICE,
        AgentArea.TECHNICAL_SERVICE,
        AgentArea.GENERAL,
      ];

      const areas = normalizeAreasForRole(Role.OPERATOR, requested);

      expect(areas).toEqual([AgentArea.TECHNICAL_SERVICE]);
    });
  });
});
