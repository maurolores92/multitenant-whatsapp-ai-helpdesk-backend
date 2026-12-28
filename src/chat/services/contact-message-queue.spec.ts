import { ContactMessageQueue } from './contact-message-queue';

describe('ContactMessageQueue', () => {
  const buildTask = (log: string[], name: string) => async () => {
    log.push(`inicia ${name}`);
    await new Promise((resolve) => setImmediate(resolve));
    log.push(`termina ${name}`);
  };

  it('debe procesar de a uno los mensajes del mismo contacto', async () => {
    const queue = new ContactMessageQueue();
    const log: string[] = [];

    await Promise.all([
      queue.run('t1', '+54 9 2266', buildTask(log, 'A')),
      queue.run('t1', '5492266', buildTask(log, 'B')),
    ]);

    expect(log).toEqual(['inicia A', 'termina A', 'inicia B', 'termina B']);
  });

  it('no debe hacer esperar a otros contactos', async () => {
    const queue = new ContactMessageQueue();
    const log: string[] = [];

    await Promise.all([
      queue.run('t1', '111', buildTask(log, 'A')),
      queue.run('t1', '222', buildTask(log, 'B')),
    ]);

    expect(log.slice(0, 2)).toEqual(['inicia A', 'inicia B']);
  });

  it('debe informar el error de un mensaje y seguir con el siguiente', async () => {
    const queue = new ContactMessageQueue();

    const [failed, next] = await Promise.allSettled([
      queue.run('t1', '111', () => Promise.reject(new Error('base caída'))),
      queue.run('t1', '111', () => Promise.resolve('guardado')),
    ]);

    expect(failed.status).toBe('rejected');
    expect(next).toEqual({ status: 'fulfilled', value: 'guardado' });
  });
});
