import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ChatAction, ChatUser, requireChatAreas } from '../chat-access.helper';

/**
 * Módulos cuyos chats puede usar el usuario autenticado para la acción indicada.
 * Rechaza la petición (403) si no tiene la acción habilitada en ningún módulo.
 * Ej: Contadores se habilita con "Chats de Contadores"; Soporte Técnico con el permiso de cada acción.
 */
export const ChatAreas = createParamDecorator(
  (action: ChatAction, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest<{ user?: ChatUser }>();
    return requireChatAreas(request.user ?? { role: '' }, action);
  },
);
