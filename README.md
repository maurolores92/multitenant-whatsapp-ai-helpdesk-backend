# WhatsApp Helpdesk API

[![CI](https://github.com/maurolores92/multitenant-whatsapp-ai-helpdesk-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/maurolores92/multitenant-whatsapp-ai-helpdesk-backend/actions/workflows/ci.yml)

API que atiende clientes por WhatsApp con ayuda de IA. Recibe los mensajes de Meta, responde con Gemini, crea los tickets y pasa la conversación a una persona cuando hace falta.

Está pensada para empresas de servicio técnico de impresoras: consulta los equipos y contratos de cada cliente, que se sincronizan a diario con el ERP.

El panel está en [multitenant-whatsapp-ai-helpdesk-frontend](https://github.com/maurolores92/multitenant-whatsapp-ai-helpdesk-frontend) (Next.js y MUI).

![Conversación atendida por la IA que espera a un técnico](docs/chat.png)

<sub>El panel conectado a esta API, con datos inventados.</sub>

## Qué resuelve

- **Varias empresas en una instalación.** Cada una tiene sus usuarios, clientes, líneas de WhatsApp y configuración de IA.
- **Una línea y una IA por módulo.** Soporte Técnico y Contadores usan números, reglas y conocimiento distintos.
- **Tickets sin duplicados.** Si el equipo ya tiene un caso abierto, la IA suma la información nueva en vez de crear otro.
- **Paso a una persona.** Cuando un operador toma el chat, la IA deja de contestar, aunque ya tuviera una respuesta preparada.
- **Lecturas de contadores.** Pide cada mes las lecturas de las impresoras, insiste si no hay respuesta y respeta a quien pide la baja.
- **Permisos por rol y por usuario**, comprobados en la API.

![Tickets creados por la IA, con prioridad y estado](docs/tickets.png)

## Tecnologías

NestJS 12 · TypeScript · Prisma 7 · PostgreSQL · Socket.IO · Google Gemini · WhatsApp Cloud API · Jest

## Ponerla en marcha

Necesitas Node.js 26, pnpm y una base PostgreSQL.

```bash
git clone https://github.com/maurolores92/multitenant-whatsapp-ai-helpdesk-backend.git
cd multitenant-whatsapp-ai-helpdesk-backend
cp .env.example .env
pnpm install
```

En `.env`, pon los datos de tu base en `POSTGRES_*` y también en `DATABASE_URL`: la API usa los primeros y la consola de Prisma, la segunda. Elige además un valor para `SEED_ADMIN_PASSWORD`, la contraseña de los usuarios iniciales. Después:

```bash
pnpm exec prisma db push   # crea las tablas
pnpm start:dev
```

La API queda en `http://localhost:5000/api`. Al arrancar crea los permisos, una empresa de ejemplo y los usuarios `superadmin@admin.com` y `admin@helpcopies.com`.

El panel funciona sin claves externas. Para recibir y responder mensajes reales hacen falta una app de Meta con WhatsApp y una clave de Gemini.

## Variables de entorno

| Variable                    | Para qué sirve                                                                   |
| --------------------------- | -------------------------------------------------------------------------------- |
| `POSTGRES_*`                | Conexión a PostgreSQL. Si `POSTGRES_HOST` está vacío, se usa `DATABASE_URL`       |
| `DATABASE_URL`              | La misma conexión, para los comandos de Prisma                                   |
| `JWT_SECRET`                | Firma las sesiones. Obligatoria en producción                                    |
| `CORS_ORIGINS`              | Sitios que pueden usar la API, separados por coma                                |
| `SEED_ADMIN_PASSWORD`       | Contraseña de los usuarios iniciales. En producción se ignora                    |
| `META_APP_SECRET`           | Valida la firma de cada aviso de Meta. Sin ella se rechazan los mensajes          |
| `META_WEBHOOK_VERIFY_TOKEN` | Token propio que se carga también en la configuración del webhook                |
| `GEMINI_API_KEY`            | Clave de Gemini. Cada empresa o módulo puede usar la suya                        |
| `ERP_BASE_URL`              | API del ERP para la sincronización diaria. Opcional, junto con `ERP_SYNC_API_KEY` |

El resto está comentado en [`.env.example`](.env.example).

## Cómo está organizada

```text
src/
├── whatsapp/              Webhook de Meta y envío de mensajes
├── ai/                    Respuestas, diagnóstico y creación de tickets
├── ai-training/           Reglas, conocimiento y ejemplos que carga cada empresa
├── agents/                Líneas de WhatsApp y memoria de cada módulo
├── chat/                  Conversaciones y paso entre la IA y las personas
├── tickets/               Casos de soporte y pedidos de insumos
├── accounting-clients/    Clientes que informan contadores
├── accounting-outreach/   Mensajes mensuales programados
├── erp-sync/              Sincronización con el ERP
├── auth/ · users/         Sesiones, roles y permisos
├── security/              Registro de accesos y bloqueo de IP
└── notifications/         Avisos en tiempo real
```

Algunas decisiones:

- **Cada aviso de Meta se verifica con su firma** sobre el cuerpo original, antes de procesarlo ([`meta-webhook-security.ts`](src/whatsapp/meta-webhook-security.ts)).
- **Las reglas de negocio son funciones aparte**, en archivos `*.policy.ts`, para probarlas sin base de datos ni servicios externos. Por ejemplo, cuándo responde la IA ([`ai-reply.policy.ts`](src/ai/ai-reply.policy.ts)).
- **La IA tiene un límite de alcance fijo**: solo habla de la empresa, aunque la configuración o el cliente pidan otra cosa ([`business-scope.policy.ts`](src/ai/business-scope.policy.ts)).
- **En producción no arranca con una clave de sesión de ejemplo** ([`jwt-secret.ts`](src/auth/jwt-secret.ts)).

## Comandos

| Comando                 | Qué hace                                       |
| ----------------------- | ---------------------------------------------- |
| `pnpm start:dev`        | Servidor con recarga automática                |
| `pnpm build`            | Compila para producción                        |
| `pnpm start:prod`       | Ejecuta la versión compilada                   |
| `pnpm test`             | Pruebas unitarias                              |
| `pnpm exec prisma studio` | Explora la base desde el navegador         |

## Autor

Mauricio Lores · [codewithmauricio.tech](https://codewithmauricio.tech) · [LinkedIn](https://www.linkedin.com/in/mauriciolores/)
