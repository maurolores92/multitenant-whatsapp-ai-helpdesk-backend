import { ForbiddenException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PERMISSIONS } from './constants/permissions.constant';
import { requireChatAreas, resolveChatAreas } from './chat-access.helper';

const BOTH_AREAS = [AgentArea.TECHNICAL_SERVICE, AgentArea.ACCOUNTING];

describe('resolveChatAreas', () => {
  it('debe mostrar solo los chats de Contadores a quien tiene ese permiso y no los de Soporte', () => {
    const user = {
      role: 'OPERATOR',
      areas: BOTH_AREAS,
      permissions: [PERMISSIONS.ACCESS_ACCOUNTING_CHATS],
    };

    const readAreas = resolveChatAreas(user, PERMISSIONS.READ_CHATS);
    const sendAreas = resolveChatAreas(user, PERMISSIONS.SEND_CHAT_MESSAGE);

    expect(readAreas).toEqual([AgentArea.ACCOUNTING]);
    expect(sendAreas).toEqual([AgentArea.ACCOUNTING]);
  });

  it('debe mantener los permisos por acción en Soporte Técnico sin abrir Contadores', () => {
    const user = {
      role: 'OPERATOR',
      areas: BOTH_AREAS,
      permissions: [PERMISSIONS.READ_CHATS],
    };

    const readAreas = resolveChatAreas(user, PERMISSIONS.READ_CHATS);
    const sendAreas = resolveChatAreas(user, PERMISSIONS.SEND_CHAT_MESSAGE);

    expect(readAreas).toEqual([AgentArea.TECHNICAL_SERVICE]);
    expect(sendAreas).toEqual([]);
  });

  it('no debe abrir chats de un módulo que el operador no tiene asignado aunque tenga el permiso', () => {
    const user = {
      role: 'OPERATOR',
      areas: [AgentArea.TECHNICAL_SERVICE],
      permissions: [
        PERMISSIONS.READ_CHATS,
        PERMISSIONS.ACCESS_ACCOUNTING_CHATS,
      ],
    };

    const result = resolveChatAreas(user, PERMISSIONS.READ_CHATS);

    expect(result).toEqual([AgentArea.TECHNICAL_SERVICE]);
  });

  it('debe rechazar la petición si no tiene la acción en ningún módulo', () => {
    const user = { role: 'OPERATOR', areas: BOTH_AREAS, permissions: [] };

    const act = () => requireChatAreas(user, PERMISSIONS.READ_CHATS);

    expect(act).toThrow(ForbiddenException);
  });
});

describe('chats de Cobranzas', () => {
  it('se abren con su único permiso y solo si el operador tiene el módulo', () => {
    const user = {
      role: 'OPERATOR',
      areas: [AgentArea.TECHNICAL_SERVICE, AgentArea.COLLECTIONS],
      permissions: [PERMISSIONS.ACCESS_COLLECTIONS_CHATS],
    };

    expect(resolveChatAreas(user, PERMISSIONS.READ_CHATS)).toEqual([
      AgentArea.COLLECTIONS,
    ]);
    expect(resolveChatAreas(user, PERMISSIONS.SEND_CHAT_MESSAGE)).toEqual([
      AgentArea.COLLECTIONS,
    ]);
    expect(
      resolveChatAreas(
        { ...user, areas: [AgentArea.TECHNICAL_SERVICE] },
        PERMISSIONS.READ_CHATS,
      ),
    ).toEqual([]);
  });
});
