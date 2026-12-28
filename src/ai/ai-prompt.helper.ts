import { describeBusinessHours } from './business-calendar';
import {
  AiKnowledgeItem,
  AiRule,
  AiRuleCategory,
  AiTrainingExample,
  Equipment,
  EquipmentStatus,
  Message,
  ProblemType,
  SenderType,
} from '@prisma/client';
import {
  Content,
  createPartFromBase64,
  createPartFromFunctionResponse,
  FunctionDeclaration,
  GoogleGenAI,
  Part,
  Type,
} from '@google/genai';
import type { PrismaService } from '../prisma/prisma.service';
import { buildBusinessScopePolicy } from './business-scope.policy';
import {
  describeCoverageOverride,
  describeSnapshotCoverage,
} from './contract-coverage.context';
import { isRentalContract } from './ticket-category.policy';
import { extractEquipmentCodes } from './equipment-code.extractor';
import { CLOSED_TICKET_STATUSES } from '../tickets/ticket-status.constant';

const RULE_CATEGORY_LABEL: Record<AiRuleCategory, string> = {
  TONE: 'Tono y Estilo',
  RESTRICTION: 'Restricción / Límite',
  BUSINESS: 'Regla de Negocio',
  ESCALATION: 'Criterio de Derivación',
};

export interface TenantAiPromptContext {
  name: string;
  aiSystemPrompt?: string | null;
  aiRules: Pick<AiRule, 'category' | 'title' | 'instruction'>[];
  aiKnowledgeItems: Pick<AiKnowledgeItem, 'question' | 'answer'>[];
  aiTrainingExamples: Pick<
    AiTrainingExample,
    'customerInput' | 'idealResponse'
  >[];
  problemTypes?: Pick<
    ProblemType,
    'id' | 'name' | 'description' | 'defaultReason' | 'defaultServiceType'
  >[];
}

/**
 * Entradas de la base de conocimientos que recibe la IA en cada mensaje. Hasta este número van todas
 * (la guía de soluciones rápidas y los datos institucionales no dependen de las palabras del cliente);
 * por encima, se eligen las que más coinciden con el último mensaje.
 */
const MAX_KNOWLEDGE_ITEMS = 30;

/**
 * Construye las instrucciones oficiales de la compañía configuradas por el SuperAdmin.
 * Se comparte entre WhatsApp en vivo y el Simulador para garantizar paridad 1:1.
 */
export function buildTenantAiSystemInstructions(
  tenant: TenantAiPromptContext,
  options?: { latestMessage?: string },
): string {
  const sections: string[] = [];

  sections.push(
    tenant.aiSystemPrompt?.trim()
      ? `DIRECTIVA BASE DE "${tenant.name}":\n${tenant.aiSystemPrompt.trim()}`
      : `Eres el asistente virtual oficial de atención por WhatsApp de la empresa "${tenant.name}". Responde en español de forma clara y cordial según la información y reglas de la empresa.`,
  );

  if (tenant.aiRules.length > 0) {
    const lines = tenant.aiRules.map(
      (rule, idx) =>
        `${idx + 1}. [${RULE_CATEGORY_LABEL[rule.category] || rule.category}] ${rule.title}: ${rule.instruction}`,
    );
    sections.push(`REGLAS DE OBLIGATORIO CUMPLIMIENTO:\n${lines.join('\n')}`);
  }

  if (tenant.aiKnowledgeItems.length > 0) {
    let selectedKb = tenant.aiKnowledgeItems;
    if (selectedKb.length > MAX_KNOWLEDGE_ITEMS && options?.latestMessage) {
      const tokens = options.latestMessage
        .toLowerCase()
        .split(/[^a-záéíóúüñ0-9]+/i)
        .filter((t) => t.length >= 3);
      if (tokens.length > 0) {
        selectedKb = [...selectedKb]
          .sort((a, b) => {
            const textA = `${a.question} ${a.answer}`.toLowerCase();
            const textB = `${b.question} ${b.answer}`.toLowerCase();
            const scoreA = tokens.reduce(
              (acc, tk) => (textA.includes(tk) ? acc + 1 : acc),
              0,
            );
            const scoreB = tokens.reduce(
              (acc, tk) => (textB.includes(tk) ? acc + 1 : acc),
              0,
            );
            return scoreB - scoreA;
          })
          .slice(0, MAX_KNOWLEDGE_ITEMS);
      } else {
        selectedKb = selectedKb.slice(0, MAX_KNOWLEDGE_ITEMS);
      }
    }
    const kbLines = selectedKb.map(
      (kb) => `P: ${kb.question}\nR: ${kb.answer}`,
    );
    sections.push(`BASE DE CONOCIMIENTOS OFICIAL:\n${kbLines.join('\n')}`);
  }

  if (tenant.aiTrainingExamples.length > 0) {
    const exLines = tenant.aiTrainingExamples.map(
      (ex) =>
        `Cliente: "${ex.customerInput}" ➔ Asistente: "${ex.idealResponse}"`,
    );
    sections.push(`EJEMPLOS DE RESPUESTAS APROBADAS:\n${exLines.join('\n')}`);
  }

  if (tenant.problemTypes && tenant.problemTypes.length > 0) {
    const compact = tenant.problemTypes.length > 20;
    const problemLines = tenant.problemTypes.map((pt) =>
      compact
        ? `- [ID: ${pt.id}] ${pt.name} (${pt.defaultReason} / ${pt.defaultServiceType})`
        : `- [ID: ${pt.id}] ${pt.name}${pt.description ? `: ${pt.description}` : ''} (Categoría: ${pt.defaultReason}, Modalidad sugerida: ${pt.defaultServiceType})`,
    );
    sections.push(`CATÁLOGO DE PROBLEMAS DEL ERP:\n${problemLines.join('\n')}`);
  }

  sections.push(buildBusinessScopePolicy(tenant.name));

  return sections.join('\n\n');
}

/**
 * Construye el contexto dinámico del cliente, sus equipos y el historial de chat.
 */
export function buildCustomerConversationContext(params: {
  customerName: string;
  customerExternalCode?: string | null;
  equipments: Array<{
    id: string;
    name: string;
    brand?: string | null;
    model?: string | null;
    serialNumber?: string | null;
    externalCode?: string | null;
    internalCode?: string | null;
    clientCode?: string | null;
    codClient?: string | null;
    machineType?: string | null;
    hasContract?: boolean | null;
    includeToner?: boolean | null;
    /** Contrato y cobertura según el ERP (ver contract-coverage.context). Reemplaza machineType/includeToner. */
    contractSummary?: string | null;
    /** Excepción de cobertura cargada en WhatsApp IA para un equipo sin snapshot. */
    overrideSummary?: string | null;
    customerCompanyName?: string | null;
    customerName?: string | null;
    /** false = coincide con un número que escribió el cliente, pero no dijo que fuera el ID del equipo. */
    isExplicit?: boolean;
    activeTickets?: Array<{
      ticketId: string;
      status: string;
      title: string;
      summary?: string | null;
    }>;
  }>;
  /** Estado de los casos ya generados por el contacto (ver ticket-follow-up.context). */
  followUpContext?: string;
  /** Contratos de todos los equipos del cliente registrado (ver buildCustomerCoverageProfile). */
  customerCoverageProfile?: string | null;
  /** Feriado de hoy, si la empresa lo cargó. */
  holidayName?: string | null;
  recentMessages: Pick<Message, 'senderType' | 'content'>[];
  latestMessage: string;
}): string {
  const {
    customerName,
    customerExternalCode,
    equipments,
    followUpContext,
    customerCoverageProfile,
    recentMessages,
    latestMessage,
  } = params;

  const eqText =
    equipments.length > 0
      ? equipments
          .map((eq) => {
            const openTicketsLine =
              eq.activeTickets && eq.activeTickets.length > 0
                ? `\n  -> TICKET ABIERTO EXISTENTE (NO DUPLICAR): ${eq.activeTickets
                    .map(
                      (t) =>
                        `[existingTicketId="${t.ticketId}", status="${t.status}", title="${t.title}"${
                          t.summary
                            ? `, resumen="${t.summary.slice(0, 180)}"`
                            : ''
                        }]`,
                    )
                    .join(' | ')}`
                : '\n  -> Sin tickets abiertos actualmente para este equipo.';

            const contractParts = eq.contractSummary
              ? [eq.contractSummary]
              : [
                  eq.machineType ? `Contrato/Tipo: ${eq.machineType}` : null,
                  isRentalContract(eq.machineType)
                    ? 'Alquilado: incluye servicio técnico, repuestos y tóner'
                    : typeof eq.includeToner === 'boolean'
                      ? `Incluye tóner: ${eq.includeToner ? 'SÍ' : 'NO'}`
                      : null,
                  typeof eq.hasContract === 'boolean'
                    ? `Tiene contrato: ${eq.hasContract ? 'SÍ' : 'NO'}`
                    : null,
                  eq.overrideSummary ?? null,
                ];
            const contractInfo = contractParts.some(Boolean)
              ? `, ${contractParts.filter(Boolean).join(', ')}`
              : '';

            return `- [ID: ${eq.id}] ${eq.name} (N°/Cod. máquina: ${eq.internalCode || eq.externalCode || 'N/A'}, codClient: ${eq.codClient || eq.clientCode || 'N/A'}, Cliente dueño: ${eq.customerCompanyName || eq.customerName || 'N/A'}, Marca: ${eq.brand || 'N/A'}, Modelo: ${eq.model || 'N/A'}, S/N: ${eq.serialNumber || 'N/A'}${contractInfo})${eq.isExplicit === false ? ' [SIN CONFIRMAR]' : ''}${openTicketsLine}`;
          })
          .join('\n')
      : 'Pendiente: aún no se identificó el equipo. Solicita el ID/código/serie del equipo y usa la herramienta buscar_equipo_por_id.';

  const senderLabel: Record<SenderType, string> = {
    CUSTOMER: 'Cliente',
    BOT: 'Asistente IA',
    AGENT: 'Operador',
    SYSTEM: 'Sistema',
  };

  const historyLines = recentMessages
    .slice(-20)
    .map((m) => `${senderLabel[m.senderType] || m.senderType}: ${m.content}`);

  const now = new Date();
  const formattedArgNow = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  const clientHeader = customerExternalCode
    ? `${customerName} (codClient: ${customerExternalCode})`
    : `${customerName} (cliente aún no identificado por equipo; pedir ID/código del equipo)`;

  return [
    `FECHA Y HORA ACTUAL (Argentina): ${formattedArgNow} hs — ${describeBusinessHours(now, params.holidayName)}`,
    `CONTACTO EN CHAT: ${clientHeader}`,
    customerCoverageProfile
      ? `CONTRATOS DEL CLIENTE (todos sus equipos):\n${customerCoverageProfile}`
      : '',
    `EQUIPOS ASOCIADOS:\n${eqText}`,
    equipments.some((eq) => eq.isExplicit === false)
      ? 'Los equipos [SIN CONFIRMAR] solo coinciden con un número que escribió el cliente (puede ser una dirección, un modelo o un código): no los uses ni reveles sus datos hasta que el cliente confirme que ese número es el ID de su equipo.'
      : '',
    followUpContext || '',
    historyLines.length > 0
      ? `HISTORIAL RECIENTE DE LA CONVERSACIÓN:\n${historyLines.join('\n')}`
      : '',
    `ÚLTIMO MENSAJE DEL CLIENTE:\n"${latestMessage}"`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-2.0-flash',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
]);

/**
 * Resuelve el modelo de Gemini vigente, reemplazando modelos retirados por el modelo por defecto.
 */
export function resolveGeminiModel(
  tenantModel?: string | null,
  envModel?: string | null,
): string {
  const candidates = [tenantModel, envModel, DEFAULT_GEMINI_MODEL];
  for (const candidate of candidates) {
    const normalized = candidate?.trim();
    if (normalized && !DEPRECATED_GEMINI_MODELS.has(normalized)) {
      return normalized;
    }
  }
  return DEFAULT_GEMINI_MODEL;
}

function isTransientGeminiError(err: any): boolean {
  const msg = String(err?.message || '');
  return (
    err?.status === 503 ||
    err?.status === 429 ||
    msg.includes('"code":503') ||
    msg.includes('"code":429') ||
    msg.includes('UNAVAILABLE')
  );
}

/**
 * Ejecuta una llamada a Gemini con reintentos breves ante picos temporales de demanda (503 / 429).
 */
export async function callGeminiWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 1,
  baseDelayMs = 1200,
): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      if (!isTransientGeminiError(err) || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, baseDelayMs * (attempt + 1)),
      );
    }
  }
  throw lastError;
}

export const LOOKUP_EQUIPMENT_TOOL: FunctionDeclaration = {
  name: 'buscar_equipo_por_id',
  description:
    'Consulta la base de datos de máquinas/equipos del tenant por ID del equipo (el "ID del Equipo" del ERP), código externo, ID legado o número de serie. Devuelve los datos del equipo y del cliente propietario asociado mediante codClient.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      codigoEquipo: {
        type: Type.STRING,
        description:
          'ID del equipo, código externo del ERP o número de serie de la máquina suministrado por el cliente.',
      },
    },
    required: ['codigoEquipo'],
  },
};

/**
 * El ID numérico del ERP no lo ve el cliente: solo identifica a los equipos que no tienen N° visible
 * (internalCode). Si lo tiene, el número que escribió el cliente es de otra cosa y no corresponde a ese equipo.
 */
const isReachableByErpId = (
  equipment: Pick<Equipment, 'id' | 'serialNumber' | 'specifications'>,
  code: string,
): boolean => {
  if (equipment.id === code) return true;
  if (equipment.serialNumber?.toLowerCase() === code.toLowerCase()) return true;

  const specs = equipment.specifications as Record<string, unknown> | null;
  return !specs?.internalCode;
};

/**
 * Busca una máquina en la base de datos por ID/código/serie y resuelve su cliente asociado vía codClient/customerId.
 */
export async function findEquipmentAndClientByCode(
  prisma: PrismaService,
  tenantId: string,
  rawCode: string,
): Promise<{
  found: boolean;
  searchedCode: string;
  matches: Array<{
    equipmentId: string;
    externalCode: string | null;
    internalCode: string | null;
    name: string;
    brand: string | null;
    model: string | null;
    serialNumber: string | null;
    status: string;
    codClient: string | null;
    machineType: string | null;
    hasContract: boolean | null;
    includeToner: boolean | null;
    includeParts: boolean | null;
    includeTechnicalService: boolean | null;
    /** Contrato y cobertura según el snapshot del ERP (null si el equipo aún no tiene snapshot). */
    contractSummary: string | null;
    /** Excepción de cobertura de un equipo sin snapshot (con snapshot ya va en contractSummary). */
    overrideSummary: string | null;
    customer: {
      customerId: string;
      externalCode: string | null;
      name: string;
      companyName: string | null;
      cuit: string | null;
      address: string | null;
      locality: string | null;
    } | null;
    activeTickets: Array<{
      ticketId: string;
      status: string;
      title: string;
      summary: string | null;
      createdAt: string;
    }>;
  }>;
}> {
  const clean = rawCode.trim().replace(/^#/, '');
  if (!clean) {
    return { found: false, searchedCode: rawCode, matches: [] };
  }

  const strippedZeros = clean.replace(/^0+/, '') || clean;
  const numericCandidate = /^\d+$/.test(clean) ? Number(clean) : null;

  // 1. Priorizar búsqueda por machine.code (specifications.internalCode), que es el N° de equipo visible para el cliente
  let equipments = await prisma.equipment.findMany({
    where: {
      tenantId,
      // Los equipos dados de baja en el ERP (inactivos) no se ofrecen al cliente
      status: { not: EquipmentStatus.DECOMMISSIONED },
      OR: [
        { specifications: { path: ['internalCode'], equals: clean } },
        { specifications: { path: ['internalCode'], equals: strippedZeros } },
        ...(numericCandidate !== null
          ? [
              {
                specifications: {
                  path: ['internalCode'],
                  equals: numericCandidate,
                },
              },
            ]
          : []),
        { name: { contains: `(ID ${clean})`, mode: 'insensitive' } },
        // Nombre anterior a la sincronización que lo renombra a "(ID …)"
        { name: { contains: `(Int. ${clean})`, mode: 'insensitive' } },
      ],
    },
    include: { customer: true, snapshot: true, coverageOverride: true },
    take: 5,
  });

  // 2. Fallback por número de serie, UUID interno o ID numérico del ERP (externalCode / legacyMachineId)
  if (equipments.length === 0) {
    equipments = await prisma.equipment.findMany({
      where: {
        tenantId,
        status: { not: EquipmentStatus.DECOMMISSIONED },
        OR: [
          { serialNumber: { equals: clean, mode: 'insensitive' } },
          { id: clean },
          { externalCode: { equals: clean, mode: 'insensitive' } },
          { externalCode: { equals: strippedZeros, mode: 'insensitive' } },
          { specifications: { path: ['legacyMachineId'], equals: clean } },
          { specifications: { path: ['erpId'], equals: clean } },
          ...(numericCandidate !== null
            ? [
                {
                  specifications: { path: ['erpId'], equals: numericCandidate },
                },
                {
                  specifications: {
                    path: ['legacyMachineId'],
                    equals: numericCandidate,
                  },
                },
              ]
            : []),
        ],
      },
      include: { customer: true, snapshot: true, coverageOverride: true },
      take: 20,
    });
    equipments = equipments
      .filter((eq) => isReachableByErpId(eq, clean))
      .slice(0, 5);
  }

  const matches = await Promise.all(
    equipments.map(async (eq) => {
      let resolvedCustomer = eq.customer;
      if (
        (!resolvedCustomer || !resolvedCustomer.externalCode) &&
        eq.clientCode
      ) {
        const cleanCod = eq.clientCode.trim();
        const strippedCod = cleanCod.replace(/^0+/, '') || cleanCod;
        const byCod = await prisma.customer.findFirst({
          where: {
            tenantId,
            isActive: true,
            OR: [{ externalCode: cleanCod }, { externalCode: strippedCod }],
          },
        });
        if (byCod) {
          resolvedCustomer = byCod;
        }
      }

      const specs = (
        eq.specifications && typeof eq.specifications === 'object'
          ? eq.specifications
          : {}
      ) as Record<string, any>;

      const activeTickets = await prisma.ticket.findMany({
        where: {
          tenantId,
          equipmentId: eq.id,
          status: { notIn: CLOSED_TICKET_STATUSES },
        },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: {
          id: true,
          status: true,
          title: true,
          aiDiagnostic: true,
          description: true,
          createdAt: true,
        },
      });

      return {
        equipmentId: eq.id,
        externalCode: eq.externalCode,
        internalCode: specs.internalCode ? String(specs.internalCode) : null,
        name: eq.name,
        brand: eq.brand,
        model: eq.model,
        serialNumber: eq.serialNumber,
        status: eq.status,
        codClient: eq.clientCode || resolvedCustomer?.externalCode || null,
        machineType:
          typeof specs.machineType === 'string' ? specs.machineType : null,
        hasContract:
          typeof specs.hasContract === 'boolean' ? specs.hasContract : null,
        includeToner:
          typeof specs.includeToner === 'boolean' ? specs.includeToner : null,
        includeParts:
          typeof specs.includeParts === 'boolean' ? specs.includeParts : null,
        includeTechnicalService:
          typeof specs.includeTechnicalService === 'boolean'
            ? specs.includeTechnicalService
            : null,
        contractSummary: eq.snapshot
          ? describeSnapshotCoverage(eq.snapshot, eq.coverageOverride)
          : null,
        overrideSummary: eq.snapshot
          ? null
          : describeCoverageOverride(eq.coverageOverride),
        customer: resolvedCustomer
          ? {
              customerId: resolvedCustomer.id,
              externalCode: resolvedCustomer.externalCode,
              name: resolvedCustomer.name,
              companyName: resolvedCustomer.companyName,
              cuit: resolvedCustomer.cuit,
              address: resolvedCustomer.address,
              locality: resolvedCustomer.locality,
            }
          : null,
        activeTickets: activeTickets.map((t) => ({
          ticketId: t.id,
          status: t.status,
          title: t.title,
          summary: t.aiDiagnostic || t.description || null,
          createdAt: t.createdAt.toISOString(),
        })),
      };
    }),
  );

  return {
    found: matches.length > 0,
    searchedCode: clean,
    matches,
  };
}

/**
 * Pre-consulta códigos/IDs candidatos en el mensaje del cliente antes de llamar a Gemini
 * para evitar la segunda ida de tool-calling cuando el código ya viene explícito.
 */
export async function prelookupEquipmentsFromTexts(
  prisma: PrismaService,
  tenantId: string,
  texts: string[],
) {
  const candidates = extractEquipmentCodes(texts);
  if (candidates.length === 0) return [];

  const results = await Promise.all(
    candidates.map(async ({ code, isExplicit }) => {
      const { matches } = await findEquipmentAndClientByCode(
        prisma,
        tenantId,
        code,
      );
      return matches.map((match) => ({ ...match, isExplicit }));
    }),
  );

  const byId = new Map<string, (typeof results)[number][number]>();
  for (const match of results.flat()) {
    if (!byId.has(match.equipmentId)) byId.set(match.equipmentId, match);
  }

  return Array.from(byId.values()).slice(0, 5);
}

/** Equipo que el cliente identificó sin ambigüedad (undefined si solo hay números sueltos o varios equipos). */
export const pickIdentifiedEquipment = <T extends { isExplicit: boolean }>(
  matches: T[],
): T | undefined => {
  const explicit = matches.filter((match) => match.isExplicit);
  return explicit.length === 1 ? explicit[0] : undefined;
};

export interface ImageInlineInput {
  data: string;
  mimeType: string;
}

/**
 * Extrae partes de imagen base64 desde mensajes de chat recientes (máximo últimas 3 imágenes).
 */
export function extractImagePartsFromMessages(
  messages: Array<{ mediaUrl?: string | null; mediaType?: string | null }>,
  extraImages: Array<{
    dataUrl?: string | null;
    base64?: string | null;
    mimeType?: string | null;
  }> = [],
): ImageInlineInput[] {
  const parts: ImageInlineInput[] = [];

  const pushDataUrl = (rawUrl?: string | null) => {
    if (!rawUrl) return;
    // Audios, videos y documentos no se mandan como imagen
    const match = rawUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
    if (match) {
      parts.push({ mimeType: match[1], data: match[2] });
    }
  };

  for (const m of messages) {
    pushDataUrl(m.mediaUrl);
  }

  for (const extra of extraImages) {
    if (extra.dataUrl) {
      pushDataUrl(extra.dataUrl);
    } else if (extra.base64) {
      const cleaned = extra.base64.replace(/^data:[^;]+;base64,/, '').trim();
      if (cleaned) {
        parts.push({ mimeType: extra.mimeType || 'image/jpeg', data: cleaned });
      }
    }
  }

  return parts.slice(-3);
}

/**
 * Ejecuta Gemini habilitando la herramienta buscar_equipo_por_id para consultar máquinas y su cliente (codClient),
 * e inyecta imágenes adjuntas para visión multimodal (etiquetas, pantallas de error o copias defectuosas).
 */
export async function generateGeminiWithEquipmentTools(params: {
  client: GoogleGenAI;
  prisma: PrismaService;
  tenantId: string;
  preferredModel: string;
  systemInstruction: string;
  userContext: string;
  temperature: number;
  imageParts?: ImageInlineInput[];
  initialMatchedEquipmentId?: string;
  initialMatchedCustomerId?: string;
}): Promise<{
  text: string;
  modelUsed: string;
  matchedEquipmentId?: string;
  matchedCustomerId?: string;
}> {
  const {
    client,
    prisma,
    tenantId,
    preferredModel,
    systemInstruction,
    userContext,
    temperature,
    imageParts = [],
    initialMatchedEquipmentId,
    initialMatchedCustomerId,
  } = params;
  const userParts: Part[] = [
    { text: userContext },
    ...imageParts.map((img) => createPartFromBase64(img.data, img.mimeType)),
  ];
  const contents: Content[] = [{ role: 'user', parts: userParts }];
  let lastModelUsed = preferredModel;
  let matchedEquipmentId: string | undefined = initialMatchedEquipmentId;
  let matchedCustomerId: string | undefined = initialMatchedCustomerId;

  const callModel = async (model: string) => {
    try {
      return await client.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          temperature,
          thinkingConfig: { thinkingBudget: 0 },
          tools: [{ functionDeclarations: [LOOKUP_EQUIPMENT_TOOL] }],
        },
      });
    } catch (err: any) {
      if (
        err?.status === 400 ||
        String(err?.message || '')
          .toLowerCase()
          .includes('thinking')
      ) {
        return client.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            temperature,
            tools: [{ functionDeclarations: [LOOKUP_EQUIPMENT_TOOL] }],
          },
        });
      }
      throw err;
    }
  };

  for (let round = 0; round < 3; round++) {
    const { result: response, modelUsed } = await generateGeminiWithFallback(
      preferredModel,
      callModel,
    );
    lastModelUsed = modelUsed;

    const functionCalls = response.functionCalls;
    if (!functionCalls || functionCalls.length === 0) {
      return {
        text: response.text || '',
        modelUsed: lastModelUsed,
        matchedEquipmentId,
        matchedCustomerId,
      };
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts: Part[] = [];
    for (const call of functionCalls) {
      if (call.name === 'buscar_equipo_por_id') {
        const codigo = String(call.args?.codigoEquipo || '');
        const lookup = await findEquipmentAndClientByCode(
          prisma,
          tenantId,
          codigo,
        );
        if (lookup.matches.length === 1) {
          matchedEquipmentId = lookup.matches[0].equipmentId;
          matchedCustomerId = lookup.matches[0].customer?.customerId;
        }
        responseParts.push(
          createPartFromFunctionResponse(
            call.id || call.name,
            call.name,
            lookup as unknown as Record<string, unknown>,
          ),
        );
      }
    }

    if (responseParts.length === 0) {
      return {
        text: response.text || '',
        modelUsed: lastModelUsed,
        matchedEquipmentId,
        matchedCustomerId,
      };
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  return {
    text: '',
    modelUsed: lastModelUsed,
    matchedEquipmentId,
    matchedCustomerId,
  };
}

/**
 * Ejecuta Gemini probando el modelo principal y haciendo fallback a gemini-3.5-flash-lite
 * si el modelo principal responde saturación temporal (503 / 429).
 */
export async function generateGeminiWithFallback<T>(
  primaryModel: string,
  invoke: (model: string) => Promise<T>,
): Promise<{ result: T; modelUsed: string }> {
  try {
    const result = await callGeminiWithRetry(
      () => invoke(primaryModel),
      1,
      1000,
    );
    return { result, modelUsed: primaryModel };
  } catch (err: any) {
    if (
      !isTransientGeminiError(err) ||
      primaryModel === FALLBACK_GEMINI_MODEL
    ) {
      throw err;
    }
    const result = await callGeminiWithRetry(
      () => invoke(FALLBACK_GEMINI_MODEL),
      1,
      1000,
    );
    return { result, modelUsed: FALLBACK_GEMINI_MODEL };
  }
}
