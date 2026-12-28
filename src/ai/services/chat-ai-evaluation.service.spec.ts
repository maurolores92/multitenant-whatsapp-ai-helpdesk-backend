import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  AgentArea,
  ServiceType,
  TicketPriority,
  TicketReason,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { EscalationPayloadData } from '../ai-escalation.types';
import { AiTicketEscalationService } from './ai-ticket-escalation.service';
import {
  ChatAiEvaluationService,
  EVALUATION_INSTRUCTION,
} from './chat-ai-evaluation.service';
import { TechnicalDiagnosticService } from './technical-diagnostic.service';

jest.mock('./technical-diagnostic.service', () => ({
  TechnicalDiagnosticService: class {},
}));
jest.mock('./ai-ticket-escalation.service', () => ({
  AiTicketEscalationService: class {},
}));
jest.mock('../ai-profile.loader', () => ({
  loadAiProfile: jest.fn().mockResolvedValue({ ai: { id: 'tenant-1' } }),
}));
jest.mock('../escalation.planner', () => ({
  planEscalation: jest.fn().mockResolvedValue({
    category: 'SUPPLIES',
    reason: 'TONER_SUPPLIES',
    openTicket: null,
  }),
}));

const TONER_REQUEST: EscalationPayloadData = {
  ticketAction: 'CREATE',
  reason: 'Reponer tóner del equipo ID 2195',
  ticketReason: TicketReason.TONER_SUPPLIES,
  serviceType: ServiceType.ONSITE_PHYSICAL,
  priority: TicketPriority.MEDIUM,
  diagnosticSummary: 'El cliente pide reponer el tóner: usa el de repuesto',
  equipmentId: 'equipment-1',
};

const conversation = {
  id: 'conv-1',
  agentId: 'agent-1',
  customerId: 'contact-1',
};

const build = (
  diagnosis: { replyText: string; escalationData?: EscalationPayloadData },
  area: AgentArea = AgentArea.TECHNICAL_SERVICE,
) => {
  const prisma = {
    whatsAppAgent: {
      findFirst: jest.fn().mockResolvedValue({ id: 'agent-1', area }),
    },
    tenant: { findUnique: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
    customer: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 'contact-1', name: 'Pocho' }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    message: {
      // Del más nuevo al más viejo, como los pide el servicio
      findMany: jest.fn().mockResolvedValue([
        { senderType: 'BOT', content: 'Gracias a vos, saludos.' },
        { senderType: 'CUSTOMER', content: 'MUCHAS GRACIAS' },
        { senderType: 'CUSTOMER', content: 'Reponer el tóner del ID 2195' },
      ]),
    },
    equipment: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ name: 'Ricoh MP 301 (ID 2195)' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    erpMachineSnapshot: { findMany: jest.fn().mockResolvedValue([]) },
    problemType: { findFirst: jest.fn().mockResolvedValue(null) },
    ticket: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const diagnostic = { diagnose: jest.fn().mockResolvedValue(diagnosis) };
  const escalation = {
    escalate: jest.fn().mockResolvedValue({
      id: 'ticket-abcd',
      category: 'SUPPLIES',
    }),
  };
  const audit = { log: jest.fn() };
  const service = new ChatAiEvaluationService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    diagnostic as unknown as TechnicalDiagnosticService,
    escalation as unknown as AiTicketEscalationService,
  );
  return { service, prisma, diagnostic, escalation };
};

const evaluate = (service: ChatAiEvaluationService, userId = 'user-1') =>
  service.evaluate({ tenantId: 'tenant-1', userId, conversation });

describe('ChatAiEvaluationService', () => {
  it('propone el ticket que faltó sin crearlo ni enviar nada', async () => {
    const { service, diagnostic, escalation } = build({
      replyText: 'Gracias a vos',
      escalationData: TONER_REQUEST,
    });

    const preview = await evaluate(service);

    expect(diagnostic.diagnose).toHaveBeenCalledWith(
      expect.objectContaining({
        latestMessage: 'MUCHAS GRACIAS',
        extraContext: EVALUATION_INSTRUCTION,
        wholeChat: true,
      }),
    );
    expect(preview.action).toBe('CREATE');
    expect(preview.evaluationId).toEqual(expect.any(String));
    expect(preview.ticket).toEqual(
      expect.objectContaining({
        reason: TONER_REQUEST.reason,
        equipment: 'Ricoh MP 301 (ID 2195)',
      }),
    );
    expect(escalation.escalate).not.toHaveBeenCalled();
  });

  it('sin ticket que crear devuelve la explicación de la IA', async () => {
    const { service } = build({ replyText: 'Solo fue un saludo.' });

    const preview = await evaluate(service);

    expect(preview).toEqual(
      expect.objectContaining({
        action: 'NONE',
        evaluationId: null,
        explanation: 'Solo fue un saludo.',
      }),
    );
  });

  it('al confirmar crea el ticket a nombre del operador, una sola vez', async () => {
    const { service, escalation } = build({
      replyText: '',
      escalationData: TONER_REQUEST,
    });
    const { evaluationId } = await evaluate(service);
    const confirm = () =>
      service.confirm({
        tenantId: 'tenant-1',
        userId: 'user-1',
        conversationId: 'conv-1',
        evaluationId: evaluationId as string,
      });

    await expect(confirm()).resolves.toEqual(
      expect.objectContaining({ ticketId: 'ticket-abcd', code: 'ABCD' }),
    );
    expect(escalation.escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        data: TONER_REQUEST,
        requestedByUserId: 'user-1',
      }),
    );
    await expect(confirm()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('otro usuario no puede confirmar la evaluación', async () => {
    const { service, escalation } = build({
      replyText: '',
      escalationData: TONER_REQUEST,
    });
    const { evaluationId } = await evaluate(service);

    await expect(
      service.confirm({
        tenantId: 'tenant-1',
        userId: 'user-2',
        conversationId: 'conv-1',
        evaluationId: evaluationId as string,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(escalation.escalate).not.toHaveBeenCalled();
  });

  it('solo evalúa chats de Soporte Técnico', async () => {
    const { service, diagnostic } = build(
      { replyText: '' },
      AgentArea.ACCOUNTING,
    );

    await expect(evaluate(service)).rejects.toBeInstanceOf(BadRequestException);
    expect(diagnostic.diagnose).not.toHaveBeenCalled();
  });
});
