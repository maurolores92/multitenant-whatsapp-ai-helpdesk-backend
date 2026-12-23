import { BadRequestException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingOutreachConfigService } from './accounting-outreach-config.service';
import { UpdateOutreachConfigDto } from './dto/update-outreach-config.dto';

const DTO: UpdateOutreachConfigDto = {
  isEnabled: true,
  firstSendDay: 1,
  sendDays: 1,
  sendTimes: ['17:00', '09:00'],
  messages: {
    initial: {
      templateName: 'contadores_inicial',
      languageCode: 'es_AR',
      body: 'Hola {{1}}',
    },
    insistences: [
      {
        templateName: 'contadores_insistencia',
        languageCode: 'es_AR',
        body: 'Recordatorio',
      },
    ],
    final: { body: 'Gracias' },
  },
};

describe('AccountingOutreachConfigService', () => {
  const build = (area: AgentArea) => {
    const prisma = {
      whatsAppAgent: {
        findFirst: jest.fn().mockResolvedValue({ id: 'agent-1', area }),
      },
      accountingOutreachConfig: {
        upsert: jest.fn().mockResolvedValue({ id: 'cfg-1' }),
      },
    };
    const metaCloudApi = { listMessageTemplates: jest.fn() };
    const service = new AccountingOutreachConfigService(
      prisma as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
      metaCloudApi as unknown as MetaCloudApiService,
    );
    return { prisma, service, metaCloudApi };
  };

  it('debe guardar la configuración completa del módulo Contadores', async () => {
    const { prisma, service } = build(AgentArea.ACCOUNTING);

    await service.updateConfig('tenant-1', 'agent-1', DTO);

    expect(prisma.accountingOutreachConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { agentId: 'agent-1' } }),
    );
  });

  it('no debe activar los envíos si falta una plantilla o la respuesta automática', async () => {
    const { prisma, service } = build(AgentArea.ACCOUNTING);
    const incomplete = {
      ...DTO,
      messages: {
        ...DTO.messages,
        initial: { ...DTO.messages.initial, templateName: '' },
      },
    };

    const act = service.updateConfig('tenant-1', 'agent-1', incomplete);

    await expect(act).rejects.toThrow(
      'la plantilla de Meta del mensaje inicial',
    );
    expect(prisma.accountingOutreachConfig.upsert).not.toHaveBeenCalled();
  });

  it('debe permitir guardar un borrador incompleto con los envíos desactivados', async () => {
    const { prisma, service } = build(AgentArea.ACCOUNTING);
    const draft = {
      ...DTO,
      isEnabled: false,
      messages: { ...DTO.messages, insistences: [], final: { body: '' } },
    };

    await service.updateConfig('tenant-1', 'agent-1', draft);

    expect(prisma.accountingOutreachConfig.upsert).toHaveBeenCalled();
  });

  it('debe guardar los horarios ordenados y solo las insistencias que se alcanzan a enviar', async () => {
    const { prisma, service } = build(AgentArea.ACCOUNTING);
    const extraLevel = {
      ...DTO.messages.insistences[0],
      templateName: 'sobra',
    };
    const dto = {
      ...DTO,
      messages: {
        ...DTO.messages,
        insistences: [...DTO.messages.insistences, extraLevel],
      },
    };

    await service.updateConfig('tenant-1', 'agent-1', dto);

    const [[upsertArgs]] = prisma.accountingOutreachConfig.upsert.mock
      .calls as [
      [
        {
          update: { sendTimes: string[]; messages: { insistences: unknown[] } };
        },
      ],
    ];
    expect(upsertArgs.update.sendTimes).toEqual(['09:00', '17:00']);
    expect(upsertArgs.update.messages.insistences).toHaveLength(1);
  });

  it('debe rechazar horarios repetidos o una campaña que pasa del día 28', async () => {
    const { prisma, service } = build(AgentArea.ACCOUNTING);
    const repeated = { ...DTO, sendTimes: ['09:00', '09:00'] };
    const tooLong = { ...DTO, firstSendDay: 27, sendDays: 4 };

    const repeatedAct = service.updateConfig('tenant-1', 'agent-1', repeated);
    const tooLongAct = service.updateConfig('tenant-1', 'agent-1', tooLong);

    await expect(repeatedAct).rejects.toThrow('repetidos');
    await expect(tooLongAct).rejects.toThrow('terminaría el día 30');
    expect(prisma.accountingOutreachConfig.upsert).not.toHaveBeenCalled();
  });

  it('no debe activar los envíos si falta la plantilla de algún nivel de insistencia', async () => {
    const { service } = build(AgentArea.ACCOUNTING);
    const missingLevel = { ...DTO, sendDays: 3 };

    const act = service.updateConfig('tenant-1', 'agent-1', missingLevel);

    await expect(act).rejects.toThrow('insistencia nivel 2');
  });

  it('debe rechazar la configuración en un módulo que no es Contadores', async () => {
    const { service } = build(AgentArea.TECHNICAL_SERVICE);

    const act = service.updateConfig('tenant-1', 'agent-1', DTO);

    await expect(act).rejects.toThrow(BadRequestException);
  });

  it('debe listar solo las plantillas aprobadas de la línea de Contadores', async () => {
    const { service, metaCloudApi } = build(AgentArea.ACCOUNTING);
    metaCloudApi.listMessageTemplates.mockResolvedValue([
      {
        name: 'aviso',
        language: 'es_AR',
        status: 'APPROVED',
        components: [{ type: 'BODY', text: 'Hola {{1}}' }],
      },
      {
        name: 'borrador',
        language: 'es_AR',
        status: 'PENDING',
        components: [],
      },
    ]);

    const result = await service.listTemplates('tenant-1', 'agent-1');

    expect(metaCloudApi.listMessageTemplates).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      agentId: 'agent-1',
    });
    expect(result.map((t) => t.name)).toEqual(['aviso']);
  });

  it('no debe consultar a Meta para un módulo que no es Contadores', async () => {
    const { service, metaCloudApi } = build(AgentArea.TECHNICAL_SERVICE);

    const act = service.listTemplates('tenant-1', 'agent-1');

    await expect(act).rejects.toThrow(BadRequestException);
    expect(metaCloudApi.listMessageTemplates).not.toHaveBeenCalled();
  });
});
