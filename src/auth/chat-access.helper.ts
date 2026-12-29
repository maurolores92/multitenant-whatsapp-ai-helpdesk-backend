import { ForbiddenException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PERMISSIONS, PermissionCode } from './constants/permissions.constant';
import { resolveUserAreas } from './area-access.helper';

/** Acción sobre los chats: cada una tiene su permiso en Soporte Técnico. */
export type ChatAction =
  | typeof PERMISSIONS.READ_CHATS
  | typeof PERMISSIONS.SEND_CHAT_MESSAGE
  | typeof PERMISSIONS.ASSIGN_CONVERSATION
  | typeof PERMISSIONS.RESOLVE_CONVERSATION;

export interface ChatUser {
  role: string;
  areas?: AgentArea[] | null;
  permissions?: string[] | null;
}

/** Módulos con un único permiso para ver y responder sus chats. */
const SINGLE_CHAT_PERMISSION: Partial<Record<AgentArea, PermissionCode>> = {
  [AgentArea.ACCOUNTING]: PERMISSIONS.ACCESS_ACCOUNTING_CHATS,
  [AgentArea.COLLECTIONS]: PERMISSIONS.ACCESS_COLLECTIONS_CHATS,
};

/**
 * Permiso que habilita una acción de chat en un módulo:
 * - Contadores y Cobranzas: un único permiso para ver y responder sus chats.
 * - Soporte Técnico (y registros sin área): el permiso específico de cada acción, como siempre.
 */
const requiredChatPermission = (
  area: AgentArea,
  action: ChatAction,
): PermissionCode => SINGLE_CHAT_PERMISSION[area] ?? action;

/** Módulos cuyos chats puede usar el usuario para una acción (dentro de sus áreas asignadas). */
export const resolveChatAreas = (
  user: ChatUser,
  action: ChatAction,
): AgentArea[] => {
  const permissions = user.permissions ?? [];
  return resolveUserAreas({ role: user.role, areas: user.areas }).filter(
    (area) =>
      user.role === 'SUPER_ADMIN' ||
      permissions.includes(requiredChatPermission(area, action)),
  );
};

/** Igual que resolveChatAreas, pero rechaza la petición si no tiene ningún módulo habilitado. */
export const requireChatAreas = (
  user: ChatUser,
  action: ChatAction,
): AgentArea[] => {
  const areas = resolveChatAreas(user, action);
  if (areas.length === 0) {
    throw new ForbiddenException(
      'No tenés permiso para esta acción en los chats de tus módulos',
    );
  }
  return areas;
};
