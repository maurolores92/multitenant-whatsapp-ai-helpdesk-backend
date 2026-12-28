import { PrismaService } from '../prisma/prisma.service';
import {
  buildNonVipConversationFilter,
  loadNonVipConversationFilter,
} from './vip-conversation.filter';

describe('filtro de conversaciones sin Clientes VIP', () => {
  it('deja afuera las conversaciones de los teléfonos VIP', () => {
    expect(buildNonVipConversationFilter(new Set(['+5492266000001']))).toEqual({
      NOT: { customer: { phone: { in: ['+5492266000001'] } } },
    });
  });

  it('sin VIP no filtra nada', () => {
    expect(buildNonVipConversationFilter(new Set())).toEqual({});
  });

  it('solo considera los VIP activos de la empresa', async () => {
    const findMany = jest.fn().mockResolvedValue([{ phone: '+5492266000001' }]);
    const prisma = { vipContact: { findMany } } as unknown as PrismaService;

    await loadNonVipConversationFilter(prisma, 'tenant-1');

    expect(findMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', isActive: true },
      select: { phone: true },
    });
  });
});
