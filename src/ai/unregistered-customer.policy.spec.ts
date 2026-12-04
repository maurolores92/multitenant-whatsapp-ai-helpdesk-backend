import {
  buildUnregisteredCustomerUpdate,
  parseReportedEquipment,
  parseUnregisteredCustomerData,
} from './unregistered-customer.policy';

describe('parseUnregisteredCustomerData', () => {
  it('debe limpiar los datos e ignorar los vacíos o marcados como null', () => {
    const raw = {
      contactName: '  Juan   Pérez ',
      companyName: 'null',
      address: '',
      locality: 'Rosario',
      cuit: 'N/A',
      email: 'no-es-un-email',
    };

    const result = parseUnregisteredCustomerData(raw);

    expect(result).toEqual({ contactName: 'Juan Pérez', locality: 'Rosario' });
  });

  it('debe devolver null si la IA no envió ningún dato útil', () => {
    const raw = { contactName: null, companyName: '  ' };

    const result = parseUnregisteredCustomerData(raw);

    expect(result).toBeNull();
  });

  it('debe devolver null si el campo no es un objeto', () => {
    const result = parseUnregisteredCustomerData('Juan');

    expect(result).toBeNull();
  });
});

describe('parseReportedEquipment', () => {
  it('debe conservar la marca y el modelo informados', () => {
    const result = parseReportedEquipment(' HP LaserJet M428 ');

    expect(result).toBe('HP LaserJet M428');
  });

  it('debe devolver null si no se informó equipo', () => {
    const result = parseReportedEquipment('null');

    expect(result).toBeNull();
  });
});

describe('buildUnregisteredCustomerUpdate', () => {
  it('nunca debe modificar un cliente del ERP', () => {
    const erpCustomer = { name: 'Copias SA', externalCode: 'C-0012' };

    const result = buildUnregisteredCustomerUpdate(erpCustomer, {
      contactName: 'Otro',
      address: 'Calle 1',
    });

    expect(result).toBeNull();
  });

  it('debe completar el contacto no registrado con los datos informados', () => {
    const contact = { name: 'Juan', externalCode: null };

    const result = buildUnregisteredCustomerUpdate(contact, {
      contactName: 'Juan Pérez',
      companyName: 'Estudio Pérez',
      locality: 'Rosario',
    });

    expect(result).toEqual({
      name: 'Juan Pérez',
      companyName: 'Estudio Pérez',
      locality: 'Rosario',
    });
  });

  it('debe usar la empresa como nombre si el contacto tiene el nombre genérico de WhatsApp', () => {
    const contact = { name: 'Cliente WhatsApp (5678)', externalCode: null };

    const result = buildUnregisteredCustomerUpdate(contact, {
      companyName: 'Estudio Pérez',
    });

    expect(result).toEqual({
      name: 'Estudio Pérez',
      companyName: 'Estudio Pérez',
    });
  });

  it('no debe reemplazar el nombre real del contacto si solo informó la empresa', () => {
    const contact = { name: 'Juan', externalCode: null };

    const result = buildUnregisteredCustomerUpdate(contact, {
      companyName: 'Estudio Pérez',
    });

    expect(result).toEqual({ companyName: 'Estudio Pérez' });
  });
});
