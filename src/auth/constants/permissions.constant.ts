import { Role } from '@prisma/client';

export const PERMISSIONS = {
  // Módulo Soporte Técnico
  ACCESS_TECHNICAL_SERVICE: 'ACCESS_TECHNICAL_SERVICE',
  MANAGE_TECHNICAL_AI: 'MANAGE_TECHNICAL_AI',
  MANAGE_TECHNICAL_WHATSAPP: 'MANAGE_TECHNICAL_WHATSAPP',
  MANAGE_ERP_SYNC: 'MANAGE_ERP_SYNC',
  MANAGE_VIP_CONTACTS: 'MANAGE_VIP_CONTACTS',
  MANAGE_SUPPLIES_TICKETS: 'MANAGE_SUPPLIES_TICKETS',

  // Módulo Contadores
  ACCESS_ACCOUNTING_CHATS: 'ACCESS_ACCOUNTING_CHATS',
  MANAGE_ACCOUNTING_CLIENTS: 'MANAGE_ACCOUNTING_CLIENTS',
  MANAGE_ACCOUNTING_WHATSAPP: 'MANAGE_ACCOUNTING_WHATSAPP',
  MANAGE_ACCOUNTING_OUTREACH: 'MANAGE_ACCOUNTING_OUTREACH',

  // Módulo Cobranzas
  ACCESS_COLLECTIONS_CHATS: 'ACCESS_COLLECTIONS_CHATS',
  VIEW_COLLECTIONS_DEBTORS: 'VIEW_COLLECTIONS_DEBTORS',
  MANAGE_COLLECTION_VISITS: 'MANAGE_COLLECTION_VISITS',
  MANAGE_COLLECTIONS_WHATSAPP: 'MANAGE_COLLECTIONS_WHATSAPP',
  MANAGE_COLLECTIONS_AI: 'MANAGE_COLLECTIONS_AI',
  MANAGE_COLLECTIONS_SYNC: 'MANAGE_COLLECTIONS_SYNC',

  // Conversaciones y Chat WhatsApp
  READ_CHATS: 'READ_CHATS',
  SEND_CHAT_MESSAGE: 'SEND_CHAT_MESSAGE',
  ASSIGN_CONVERSATION: 'ASSIGN_CONVERSATION',
  RESOLVE_CONVERSATION: 'RESOLVE_CONVERSATION',

  // Gestión de Equipos de Clientes
  VIEW_EQUIPMENT: 'VIEW_EQUIPMENT',
  MANAGE_EQUIPMENT: 'MANAGE_EQUIPMENT',
  MANAGE_EQUIPMENT_COVERAGE: 'MANAGE_EQUIPMENT_COVERAGE',

  // Tickets y Soporte Técnico
  CREATE_TICKET: 'CREATE_TICKET',
  UPDATE_TICKET: 'UPDATE_TICKET',
  CREATE_ERP_SERVICE_ORDER: 'CREATE_ERP_SERVICE_ORDER',

  // Administración General
  MANAGE_USERS_ROLES: 'MANAGE_USERS_ROLES',
  VIEW_AUDIT_LOGS: 'VIEW_AUDIT_LOGS',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_DEFINITIONS = [
  {
    code: PERMISSIONS.ACCESS_TECHNICAL_SERVICE,
    name: 'Acceso a Soporte Técnico',
    description:
      'Habilita el módulo de Soporte Técnico (Chats de IA y Tickets)',
    category: 'technical_service',
  },
  {
    code: PERMISSIONS.MANAGE_TECHNICAL_AI,
    name: 'Agentes IA (Soporte Técnico)',
    description:
      'Permite editar prompts, reglas, base de conocimiento y simular el agente de Soporte Técnico',
    category: 'technical_service',
  },
  {
    code: PERMISSIONS.MANAGE_TECHNICAL_WHATSAPP,
    name: 'Configurar WhatsApp (Soporte Técnico)',
    description:
      'Permite configurar la línea de WhatsApp (Meta Cloud API) de Soporte Técnico',
    category: 'technical_service',
  },
  {
    code: PERMISSIONS.MANAGE_ERP_SYNC,
    name: 'Sincronización con ERP',
    description:
      'Permite configurar y ejecutar la sincronización con HelpCopies ERP',
    category: 'technical_service',
  },
  {
    code: PERMISSIONS.MANAGE_VIP_CONTACTS,
    name: 'Clientes VIP',
    description:
      'Permite gestionar los Clientes VIP de Soporte Técnico a los que la IA no les responde',
    category: 'technical_service',
  },
  {
    code: PERMISSIONS.MANAGE_SUPPLIES_TICKETS,
    name: 'Tickets de Insumos',
    description:
      'Permite ver y gestionar los tickets de compra de insumos (TyM 1/2 y no clientes)',
    category: 'technical_service',
  },
  {
    code: PERMISSIONS.ACCESS_ACCOUNTING_CHATS,
    name: 'Chats de Contadores',
    description: 'Permite ver y responder los chats de la línea de Contadores',
    category: 'accounting',
  },
  {
    code: PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS,
    name: 'Clientes Contadores',
    description:
      'Permite ver, importar, editar y desactivar los Clientes Contadores',
    category: 'accounting',
  },
  {
    code: PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP,
    name: 'Configurar WhatsApp (Contadores)',
    description:
      'Permite configurar la línea de WhatsApp (Meta Cloud API) de Contadores',
    category: 'accounting',
  },
  {
    code: PERMISSIONS.MANAGE_ACCOUNTING_OUTREACH,
    name: 'Envíos Programados',
    description:
      'Permite configurar los envíos programados mensuales de Contadores',
    category: 'accounting',
  },
  {
    code: PERMISSIONS.ACCESS_COLLECTIONS_CHATS,
    name: 'Chats de Cobranzas',
    description: 'Permite ver y responder los chats de la línea de Cobranzas',
    category: 'collections',
  },
  {
    code: PERMISSIONS.VIEW_COLLECTIONS_DEBTORS,
    name: 'Clientes con deuda',
    description:
      'Permite ver el listado de clientes del ERP con deuda y su estado de cuenta',
    category: 'collections',
  },
  {
    code: PERMISSIONS.MANAGE_COLLECTION_VISITS,
    name: 'Agenda de cobros',
    description:
      'Permite ver y gestionar las visitas de cobro a domicilio que coordina la IA',
    category: 'collections',
  },
  {
    code: PERMISSIONS.MANAGE_COLLECTIONS_WHATSAPP,
    name: 'Configurar WhatsApp (Cobranzas)',
    description:
      'Permite configurar la línea de WhatsApp (Meta Cloud API) de Cobranzas',
    category: 'collections',
  },
  {
    code: PERMISSIONS.MANAGE_COLLECTIONS_AI,
    name: 'Agente IA (Cobranzas)',
    description:
      'Permite editar prompts, reglas, base de conocimiento y simular el agente de Cobranzas',
    category: 'collections',
  },
  {
    code: PERMISSIONS.MANAGE_COLLECTIONS_SYNC,
    name: 'Sincronizar estados de cuenta',
    description:
      'Permite configurar y ejecutar la sincronización de estados de cuenta con HelpCopies ERP',
    category: 'collections',
  },
  {
    code: PERMISSIONS.READ_CHATS,
    name: 'Ver Chats de IA',
    description: 'Permite leer los mensajes y conversaciones de WhatsApp e IA',
    category: 'chat',
  },
  {
    code: PERMISSIONS.SEND_CHAT_MESSAGE,
    name: 'Responder Chats de WhatsApp',
    description:
      'Permite responder manualmente a clientes desde la línea corporativa',
    category: 'chat',
  },
  {
    code: PERMISSIONS.ASSIGN_CONVERSATION,
    name: 'Asignar Conversaciones',
    description: 'Permite reasignar conversaciones a otros agentes o técnicos',
    category: 'chat',
  },
  {
    code: PERMISSIONS.RESOLVE_CONVERSATION,
    name: 'Cerrar Conversaciones',
    description: 'Permite marcar una conversación como resuelta',
    category: 'chat',
  },
  {
    code: PERMISSIONS.VIEW_EQUIPMENT,
    name: 'Ver Equipos de Clientes',
    description: 'Permite consultar fichas y códigos de máquinas',
    category: 'equipments',
  },
  {
    code: PERMISSIONS.MANAGE_EQUIPMENT,
    name: 'Gestionar Equipos',
    description: 'Permite registrar, editar o dar de baja equipos técnicos',
    category: 'equipments',
  },
  {
    code: PERMISSIONS.MANAGE_EQUIPMENT_COVERAGE,
    name: 'Editar cobertura de equipos',
    description:
      'Permite cargar excepciones a lo que incluye un equipo (servicio técnico, repuestos, tóner) por encima de lo que dice el ERP',
    category: 'equipments',
  },
  {
    code: PERMISSIONS.CREATE_TICKET,
    name: 'Crear Tickets / Órdenes',
    description: 'Permite abrir tickets de asistencia remota o física',
    category: 'tickets',
  },
  {
    code: PERMISSIONS.UPDATE_TICKET,
    name: 'Actualizar Tickets',
    description:
      'Permite cambiar estados, resoluciones y asociar órdenes de servicio',
    category: 'tickets',
  },
  {
    code: PERMISSIONS.CREATE_ERP_SERVICE_ORDER,
    name: 'Generar órdenes en el ERP',
    description:
      'Permite crear la orden de servicio de un ticket directamente en el ERP (queda sin asignar)',
    category: 'tickets',
  },
  {
    code: PERMISSIONS.MANAGE_USERS_ROLES,
    name: 'Administrar usuarios y permisos',
    description: 'Permite dar de alta usuarios y asignar permisos por módulo',
    category: 'admin',
  },
  {
    code: PERMISSIONS.VIEW_AUDIT_LOGS,
    name: 'Ver auditoría',
    description:
      'Permite auditar qué usuario realizó cada acción en el sistema',
    category: 'admin',
  },
];

export const TECHNICAL_SERVICE_BUNDLE: PermissionCode[] = [
  PERMISSIONS.ACCESS_TECHNICAL_SERVICE,
  PERMISSIONS.READ_CHATS,
  PERMISSIONS.SEND_CHAT_MESSAGE,
  PERMISSIONS.ASSIGN_CONVERSATION,
  PERMISSIONS.RESOLVE_CONVERSATION,
  PERMISSIONS.VIEW_EQUIPMENT,
  PERMISSIONS.MANAGE_EQUIPMENT,
  PERMISSIONS.MANAGE_EQUIPMENT_COVERAGE,
  PERMISSIONS.CREATE_TICKET,
  PERMISSIONS.UPDATE_TICKET,
  PERMISSIONS.CREATE_ERP_SERVICE_ORDER,
  PERMISSIONS.MANAGE_SUPPLIES_TICKETS,
  PERMISSIONS.MANAGE_ERP_SYNC,
  PERMISSIONS.MANAGE_VIP_CONTACTS,
  PERMISSIONS.MANAGE_TECHNICAL_WHATSAPP,
  PERMISSIONS.MANAGE_TECHNICAL_AI,
];

export const ACCOUNTING_BUNDLE: PermissionCode[] = [
  PERMISSIONS.ACCESS_ACCOUNTING_CHATS,
  PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS,
  PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP,
  PERMISSIONS.MANAGE_ACCOUNTING_OUTREACH,
];

export const COLLECTIONS_BUNDLE: PermissionCode[] = [
  PERMISSIONS.ACCESS_COLLECTIONS_CHATS,
  PERMISSIONS.VIEW_COLLECTIONS_DEBTORS,
  PERMISSIONS.MANAGE_COLLECTION_VISITS,
  PERMISSIONS.MANAGE_COLLECTIONS_WHATSAPP,
  PERMISSIONS.MANAGE_COLLECTIONS_AI,
  PERMISSIONS.MANAGE_COLLECTIONS_SYNC,
];

/** Permisos que habilitan configurar y entrenar la IA de algún módulo. */
export const AI_TRAINING_PERMISSIONS: PermissionCode[] = [
  PERMISSIONS.MANAGE_TECHNICAL_AI,
  PERMISSIONS.MANAGE_COLLECTIONS_AI,
];

/**
 * Permisos dados de baja: el seeder los borra de la base al arrancar (y con ellos sus asignaciones).
 * MANAGE_ACCOUNTING_AI: Contadores no conversa con IA (solo plantillas y respuesta automática).
 */
export const RETIRED_PERMISSION_CODES: readonly string[] = [
  'MANAGE_ACCOUNTING_AI',
];

/** Permisos de configuración avanzada de módulos (desactivados por defecto para operadores nuevos). */
export const MODULE_CONFIG_PERMISSIONS: PermissionCode[] = [
  ...AI_TRAINING_PERMISSIONS,
  PERMISSIONS.MANAGE_SUPPLIES_TICKETS,
  PERMISSIONS.MANAGE_TECHNICAL_WHATSAPP,
  PERMISSIONS.MANAGE_ERP_SYNC,
  PERMISSIONS.MANAGE_EQUIPMENT_COVERAGE,
  PERMISSIONS.CREATE_ERP_SERVICE_ORDER,
  PERMISSIONS.MANAGE_VIP_CONTACTS,
  PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP,
  PERMISSIONS.MANAGE_ACCOUNTING_OUTREACH,
  PERMISSIONS.MANAGE_COLLECTIONS_WHATSAPP,
  PERMISSIONS.MANAGE_COLLECTIONS_SYNC,
];

/**
 * Operador de módulo: trabaja chats, tickets y clientes de sus áreas asignadas
 * (las áreas siguen limitando qué ve). No incluye configuración de módulo por defecto.
 */
export const OPERATOR_BUNDLE: PermissionCode[] = [
  ...TECHNICAL_SERVICE_BUNDLE,
  ...ACCOUNTING_BUNDLE,
  ...COLLECTIONS_BUNDLE,
].filter((code) => !MODULE_CONFIG_PERMISSIONS.includes(code));

export const ROLE_DEFAULT_PERMISSIONS: Record<Role, PermissionCode[]> = {
  SUPER_ADMIN: Object.values(PERMISSIONS),
  ADMIN: Object.values(PERMISSIONS),
  OPERATOR: [...OPERATOR_BUNDLE],
  // LEGACY: roles migrados a OPERATOR al arrancar
  TECHNICIAN: [...TECHNICAL_SERVICE_BUNDLE],
  AGENT: [
    PERMISSIONS.ACCESS_TECHNICAL_SERVICE,
    PERMISSIONS.READ_CHATS,
    PERMISSIONS.SEND_CHAT_MESSAGE,
    PERMISSIONS.RESOLVE_CONVERSATION,
    PERMISSIONS.VIEW_EQUIPMENT,
    PERMISSIONS.CREATE_TICKET,
  ],
};
