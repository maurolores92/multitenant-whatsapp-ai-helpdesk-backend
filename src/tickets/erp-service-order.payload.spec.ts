import {
  buildErpServiceOrderRequest,
  ErpOrderTicket,
  parseErpId,
  resolveErpMachineId,
} from './erp-service-order.payload';

const ticket = (overrides: Partial<ErpOrderTicket> = {}): ErpOrderTicket => ({
  id: '0d6f4c2a-aaaa-bbbb-cccc-0000000a1b2c',
  title: 'Equipo no imprime',
  description: 'Atasco en bandeja 2',
  serviceType: 'ONSITE_PHYSICAL',
  priority: 'CRITICAL',
  reportedEquipment: null,
  customer: {
    name: 'Empresa SA',
    phone: '+5492266000002',
    externalCode: '000123',
  },
  equipment: { externalCode: '4512', specifications: null },
  problemType: { externalCode: '7' },
  conversation: { customer: { name: 'Ana', phone: '+5492266000001' } },
  ...overrides,
});

describe('erp-service-order.payload', () => {
  it('solo acepta IDs numéricos del ERP', () => {
    expect(parseErpId('4512')).toBe(4512);
    expect(parseErpId(' 7 ')).toBe(7);
    expect(parseErpId(12)).toBe(12);
    expect(parseErpId('EQ-000123-1')).toBeUndefined();
    expect(parseErpId('0')).toBeUndefined();
    expect(parseErpId('')).toBeUndefined();
    expect(parseErpId(null)).toBeUndefined();
  });

  it('toma el ID de máquina de externalCode o, en equipos viejos, de specifications.erpId', () => {
    expect(
      resolveErpMachineId({ externalCode: '4512', specifications: null }),
    ).toBe(4512);
    expect(
      resolveErpMachineId({
        externalCode: 'EQ-1',
        specifications: { erpId: '88' },
      }),
    ).toBe(88);
    expect(
      resolveErpMachineId({ externalCode: null, specifications: {} }),
    ).toBeUndefined();
    expect(resolveErpMachineId(null)).toBeUndefined();
  });

  it('arma el pedido con cliente, equipo, problema y el contacto del chat', () => {
    expect(buildErpServiceOrderRequest(ticket(), 'Juan Gómez')).toEqual({
      whatsappTicketId: '0d6f4c2a-aaaa-bbbb-cccc-0000000a1b2c',
      ticketCode: 'TCK-1B2C',
      serviceType: 'ONSITE_PHYSICAL',
      priority: 'CRITICAL',
      codClient: '000123',
      machineId: 4512,
      problemId: 7,
      clientName: 'Empresa SA',
      reportedEquipment: undefined,
      contactName: 'Ana',
      contactPhone: '+5492266000001',
      title: 'Equipo no imprime',
      description: 'Atasco en bandeja 2',
      note: undefined,
      operatorName: 'Juan Gómez',
    });
  });

  it('envía la observación que editó el operador (sin espacios sobrantes)', () => {
    expect(
      buildErpServiceOrderRequest(ticket(), 'Juan', '  Llevar rodillos  ').note,
    ).toBe('Llevar rodillos');
    expect(
      buildErpServiceOrderRequest(ticket(), 'Juan', '   ').note,
    ).toBeUndefined();
  });

  it('cliente no registrado (TyM): sin código ni equipo, con el equipo informado', () => {
    const request = buildErpServiceOrderRequest(
      ticket({
        customer: {
          name: 'Cliente WhatsApp',
          phone: '+549111',
          externalCode: null,
        },
        equipment: null,
        problemType: null,
        conversation: null,
        reportedEquipment: 'HP M428',
      }),
      'Juan',
    );
    expect(request.codClient).toBeUndefined();
    expect(request.machineId).toBeUndefined();
    expect(request.problemId).toBeUndefined();
    expect(request.reportedEquipment).toBe('HP M428');
    expect(request.contactPhone).toBe('+549111');
  });

  it('recorta textos largos a lo que acepta el ERP', () => {
    const request = buildErpServiceOrderRequest(
      ticket({ title: 'x'.repeat(400), description: 'y'.repeat(6000) }),
      '',
    );
    expect(request.title).toHaveLength(255);
    expect(request.description).toHaveLength(5000);
    expect(request.operatorName).toBe('Operador de WhatsApp IA');
  });
});
