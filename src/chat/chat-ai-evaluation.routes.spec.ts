import { GUARDS_METADATA } from '@nestjs/common/constants';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { ChatController } from './chat.controller';

jest.mock('./chat.service', () => ({ ChatService: class {} }));
jest.mock('../ai/services/chat-ai-evaluation.service', () => ({
  ChatAiEvaluationService: class {},
}));

const guardsOf = (handler: keyof ChatController) => {
  const descriptor = Object.getOwnPropertyDescriptor(
    ChatController.prototype,
    handler,
  );
  return Reflect.getMetadata(
    GUARDS_METADATA,
    descriptor?.value as object,
  ) as unknown[];
};

describe('Evaluar chat con IA: solo superadministrador', () => {
  it.each(['evaluateWithAi', 'confirmAiEvaluation'] as const)(
    '%s exige SuperAdminGuard',
    (handler) => {
      expect(guardsOf(handler)).toContain(SuperAdminGuard);
    },
  );
});
