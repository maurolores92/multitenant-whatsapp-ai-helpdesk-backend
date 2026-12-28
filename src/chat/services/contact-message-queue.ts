import { Injectable } from '@nestjs/common';

/**
 * Procesa de a uno los mensajes de cada contacto. WhatsApp puede entregar dos a la vez (ej. "Hola" y una foto):
 * en paralelo intentarían crear dos veces el mismo contacto o abrir dos conversaciones.
 */
@Injectable()
export class ContactMessageQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(tenantId: string, phone: string, task: () => Promise<T>): Promise<T> {
    const key = `${tenantId}:${phone.replace(/\D/g, '')}`;
    const result = (this.tails.get(key) ?? Promise.resolve()).then(task);

    // La cola sigue aunque un mensaje falle; el error le llega a quien lo encoló
    const tail = result
      .catch(() => undefined)
      .finally(() => {
        if (this.tails.get(key) === tail) this.tails.delete(key);
      });
    this.tails.set(key, tail);

    return result;
  }
}
