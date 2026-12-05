import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { EventEmitter } from 'events';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import {
  buildAccessLogsOrder,
  buildAccessLogsWhere,
  mapAccessLogRow,
} from './helpers/access-log-query.helper';
import {
  extractClientIp,
  isPrivateOrLocalIp,
  resolveClientIp,
  resolveCountry,
} from './helpers/client-ip.helper';
import { clearIpGeoCache, lookupIpGeo } from './helpers/ip-geo.helper';
import { buildSecurityDetails } from './helpers/security-details.helper';
import {
  hasValidMonitorKey,
  MonitorBridgeGuard,
} from './guards/monitor-bridge.guard';
import { SecurityBridgeController } from './security-bridge.controller';
import {
  classifyHttpEvent,
  createSecurityHttpMiddleware,
} from './security-http.middleware';
import { SecurityAccessLogService } from './services/security-access-log.service';
import { SecurityEventRecorder } from './services/security-event-recorder.service';
import { SecurityIpBlockService } from './services/security-ip-block.service';
import { SecurityMonitorBridgeService } from './services/security-monitor-bridge.service';

const MONITOR_KEY = 'clave-monitor-de-prueba';

const makeContext = (req: any): any => ({
  getHandler: () => undefined,
  getClass: () => undefined,
  switchToHttp: () => ({ getRequest: () => req }),
});

describe('Módulo de seguridad para HelpCopies Monitor', () => {
  const originalKey = process.env.MONITOR_BRIDGE_KEY;

  beforeEach(() => {
    process.env.MONITOR_BRIDGE_KEY = MONITOR_KEY;
  });

  afterEach(() => {
    process.env.MONITOR_BRIDGE_KEY = originalKey;
    PermissionsGuard.setDenialRecorder(null);
    jest.restoreAllMocks();
  });

  describe('Helpers de IP', () => {
    it('toma cf-connecting-ip y salta IPs privadas de proxies', () => {
      // Arrange
      const req = {
        headers: {
          'x-forwarded-for': '10.0.0.5',
          'cf-connecting-ip': '181.10.20.30',
        },
      };

      // Act
      const ip = extractClientIp(req);

      // Assert
      expect(ip).toBe('181.10.20.30');
    });

    it('ignora cf-connecting-ip y cf-ipcountry inventados si el pedido no pasó por Cloudflare', () => {
      // Arrange: Traefik agrega la IP real (190.50.10.5) al final de X-Forwarded-For
      const req = {
        headers: {
          'cf-connecting-ip': '8.8.8.8',
          'cf-ipcountry': 'US',
          'x-real-ip': '9.9.9.9',
          'x-forwarded-for': '1.2.3.4, 190.50.10.5',
        },
        socket: { remoteAddress: '::ffff:10.0.1.7' },
      };

      // Act
      const resolved = resolveClientIp(req);
      const country = resolveCountry(req, false, resolved.viaCloudflare);

      // Assert
      expect(resolved).toEqual({ ip: '190.50.10.5', viaCloudflare: false });
      expect(country).toEqual({ countryCode: null, countryName: null });
    });

    it('confía en cf-connecting-ip cuando el salto público es un nodo de Cloudflare', () => {
      // Arrange
      const req = {
        headers: {
          'cf-connecting-ip': '200.45.10.2',
          'x-forwarded-for': '200.45.10.2, 172.70.10.20',
        },
        socket: { remoteAddress: '10.0.1.7' },
      };

      // Act / Assert
      expect(resolveClientIp(req)).toEqual({
        ip: '200.45.10.2',
        viaCloudflare: true,
      });
    });

    it('si la conexión directa es pública ignora todos los headers', () => {
      // Arrange
      const req = {
        headers: {
          'cf-connecting-ip': '8.8.8.8',
          'x-forwarded-for': '8.8.4.4',
        },
        socket: { remoteAddress: '181.10.20.30' },
      };

      // Act / Assert
      expect(extractClientIp(req)).toBe('181.10.20.30');
    });

    it('geolocaliza con ipinfo, cachea el resultado y no lanza ante errores', async () => {
      // Arrange
      clearIpGeoCache();
      const fetchImpl = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          country: 'ar',
          region: 'Buenos Aires',
          city: 'La Plata',
          org: 'AS7303 Telecom Argentina',
        }),
      });
      const failing = jest.fn().mockRejectedValue(new Error('sin red'));

      // Act
      const first = await lookupIpGeo('181.1.2.3', { fetchImpl, token: 't' });
      const second = await lookupIpGeo('181.1.2.3', { fetchImpl, token: 't' });
      const failed = await lookupIpGeo('181.9.9.9', { fetchImpl: failing });

      // Assert
      expect(first).toEqual(
        expect.objectContaining({
          countryCode: 'AR',
          city: 'La Plata',
          ispOrg: 'AS7303 Telecom Argentina',
        }),
      );
      expect(second).toBe(first);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0][0]).toBe(
        'https://ipinfo.io/181.1.2.3/json?token=t',
      );
      expect(failed).toBeNull();
    });

    it('clasifica rangos privados y públicos', () => {
      // Arrange / Act / Assert
      expect(isPrivateOrLocalIp('172.20.0.3')).toBe(true);
      expect(isPrivateOrLocalIp('::ffff:192.168.1.10')).toBe(true);
      expect(isPrivateOrLocalIp('8.8.8.8')).toBe(false);
    });

    it('resuelve el país desde cf-ipcountry y lo deja vacío si no viene', () => {
      // Arrange
      const withHeader = { headers: { 'cf-ipcountry': 'ar' } };

      // Act
      const country = resolveCountry(withHeader, false, true);
      const missing = resolveCountry({ headers: {} }, false, true);

      // Assert
      expect(country.countryCode).toBe('AR');
      expect(country.countryName).toBeTruthy();
      expect(missing).toEqual({ countryCode: null, countryName: null });
    });

    it('serializa details con rol y oculta tokens', () => {
      // Arrange / Act
      const details = JSON.parse(
        buildSecurityDetails('token=abc123 falló', { role: 'ADMIN' })!,
      );

      // Assert
      expect(details).toEqual({
        message: 'token=[OCULTO] falló',
        role: 'ADMIN',
      });
    });
  });

  describe('MonitorBridgeGuard', () => {
    it('rechaza sin clave (401) o con clave incorrecta (403) y acepta la correcta', () => {
      // Arrange
      const guard = new MonitorBridgeGuard();

      // Act / Assert
      expect(() => guard.canActivate(makeContext({ headers: {} }))).toThrow(
        UnauthorizedException,
      );
      expect(() =>
        guard.canActivate(
          makeContext({ headers: { 'x-monitor-key': 'otra' } }),
        ),
      ).toThrow(ForbiddenException);
      expect(
        guard.canActivate(
          makeContext({ headers: { 'x-monitor-key': MONITOR_KEY } }),
        ),
      ).toBe(true);
    });

    it('sin MONITOR_BRIDGE_KEY configurada nadie pasa', () => {
      // Arrange
      delete process.env.MONITOR_BRIDGE_KEY;

      // Act / Assert
      expect(
        hasValidMonitorKey({ headers: { 'x-monitor-key': 'cualquiera' } }),
      ).toBe(false);
    });

    it('protege todos los endpoints del controller puente', () => {
      // Arrange / Act
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        SecurityBridgeController,
      );

      // Assert
      expect(guards).toContain(MonitorBridgeGuard);
    });
  });

  describe('Consultas de access-logs', () => {
    it('sin cursor mantiene el orden por fecha descendente', () => {
      // Arrange / Act
      const order = buildAccessLogsOrder({});

      // Assert
      expect(order).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('con cursor filtra id > sinceId y ordena ascendente', () => {
      // Arrange
      const query = { sinceId: 40, statusGroup: '5XX', onlyPublic: 'true' };

      // Act
      const where = buildAccessLogsWhere(query);
      const order = buildAccessLogsOrder(query);

      // Assert
      expect(order).toEqual([{ id: 'asc' }]);
      expect(where.AND).toEqual(
        expect.arrayContaining([
          { isPrivateIp: false },
          { OR: [{ statusCode: { gte: 500 } }, { statusCode: 0 }] },
          { id: { gt: 40 } },
        ]),
      );
    });

    it('con skipSummary no calcula el resumen', async () => {
      // Arrange
      const prisma: any = {
        securityAccessLog: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { id: 41, eventType: 'LOGIN_FAILED', createdAt: new Date() },
            ]),
          count: jest.fn().mockResolvedValue(1),
          groupBy: jest.fn(),
        },
      };
      const service = new SecurityMonitorBridgeService(prisma);

      // Act
      const result = await service.getAccessLogs({
        sinceId: 40,
        skipSummary: true,
      });

      // Assert
      expect(result.summary).toBeUndefined();
      expect(result.data[0]).toEqual(
        expect.objectContaining({ id: 41, eventType: 'LOGIN_FAILED' }),
      );
      expect(prisma.securityAccessLog.groupBy).not.toHaveBeenCalled();
    });

    it('sin parámetros nuevos incluye el resumen de 24 h', async () => {
      // Arrange
      const prisma: any = {
        securityAccessLog: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(2),
          groupBy: jest.fn().mockResolvedValue([{ ipAddress: '8.8.8.8' }]),
        },
        $queryRawUnsafe: jest
          .fn()
          .mockResolvedValue([{ client_addr: '172.18.0.4' }]),
      };
      const service = new SecurityMonitorBridgeService(prisma);

      // Act
      const result = await service.getAccessLogs({});

      // Assert
      expect(result.summary).toEqual(
        expect.objectContaining({
          uniquePublicIps24h: 1,
          failedLogins24h: 2,
          publicDbConnections: 0,
          activeDbConnections: 1,
        }),
      );
    });

    it('mapea filas con el contrato que espera el monitor', () => {
      // Arrange / Act
      const row = mapAccessLogRow({
        id: 7,
        statusCode: 404,
        createdAt: '2026-12-05T10:00:00Z',
      });

      // Assert
      expect(row).toEqual(
        expect.objectContaining({
          id: 7,
          statusCode: 404,
          countryCode: null,
          createdAt: '2026-12-05T10:00:00.000Z',
        }),
      );
    });
  });

  describe('SecurityIpBlockService', () => {
    const makeService = (rows: any[] = []) => {
      const prisma: any = {
        securityIpBlock: {
          findMany: jest.fn().mockResolvedValue(rows),
          upsert: jest
            .fn()
            .mockImplementation(({ create }) => Promise.resolve(create)),
          deleteMany: jest.fn().mockResolvedValue({ count: rows.length }),
        },
      };
      return { service: new SecurityIpBlockService(prisma), prisma };
    };

    it('no permite bloquear IPs privadas', async () => {
      // Arrange
      const { service } = makeService();

      // Act / Assert
      await expect(
        service.blockIp({ ipAddress: '192.168.1.5' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('bloquea con vencimiento y deja de bloquear al vencer', async () => {
      // Arrange
      const { service } = makeService();
      const now = Date.now();

      // Act
      await service.blockIp({ ipAddress: '45.1.2.3', durationHours: 1 });

      // Assert
      expect(service.isBlocked('45.1.2.3', now)).toBe(true);
      expect(service.isBlocked('45.1.2.3', now + 2 * 60 * 60 * 1000)).toBe(
        false,
      );
    });

    it('carga los bloqueos desde la base y responde 404 al desbloquear una IP inexistente', async () => {
      // Arrange
      const { service } = makeService([
        { ipAddress: '45.9.9.9', expiresAt: null },
      ]);
      const { service: empty } = makeService([]);

      // Act
      await service.refreshCache();

      // Assert
      expect(service.isBlocked('45.9.9.9')).toBe(true);
      await expect(empty.unblockIp('45.9.9.9')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('si la base falla no bloquea a nadie', async () => {
      // Arrange
      const prisma: any = {
        securityIpBlock: {
          findMany: jest.fn().mockRejectedValue(new Error('sin tabla')),
        },
      };
      const service = new SecurityIpBlockService(prisma);

      // Act
      await service.refreshCache();

      // Assert
      expect(service.isBlocked('45.9.9.9')).toBe(false);
    });
  });

  describe('Middleware HTTP de seguridad', () => {
    const makeRes = () => {
      const res: any = new EventEmitter();
      res.statusCode = 200;
      res.status = jest.fn().mockImplementation((code: number) => {
        res.statusCode = code;
        return res;
      });
      res.json = jest.fn().mockReturnValue(res);
      return res;
    };

    const setup = (blocked: boolean) => {
      const ipBlocks = {
        isBlocked: jest.fn().mockReturnValue(blocked),
      } as unknown as SecurityIpBlockService;
      const accessLog = {
        record: jest.fn(),
      } as unknown as SecurityAccessLogService;
      return {
        middleware: createSecurityHttpMiddleware(ipBlocks, accessLog),
        accessLog,
      };
    };

    it('corta con 403 a una IP bloqueada', () => {
      // Arrange
      const { middleware } = setup(true);
      const res = makeRes();
      const next = jest.fn();

      // Act
      middleware(
        { headers: { 'cf-connecting-ip': '45.1.2.3' }, method: 'GET' } as any,
        res,
        next,
      );

      // Assert
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });

    it('nunca bloquea ni registra al monitor con clave válida', () => {
      // Arrange
      const { middleware, accessLog } = setup(true);
      const res = makeRes();
      const next = jest.fn();

      // Act
      middleware(
        { headers: { 'x-monitor-key': MONITOR_KEY }, method: 'GET' } as any,
        res,
        next,
      );
      res.statusCode = 500;
      res.emit('finish');

      // Assert
      expect(next).toHaveBeenCalled();
      expect(accessLog.record).not.toHaveBeenCalled();
    });

    it('registra solo respuestas 4xx/5xx y omite el 401 del login', () => {
      // Arrange
      const { middleware, accessLog } = setup(false);
      const run = (url: string, status: number) => {
        const res = makeRes();
        middleware(
          { headers: {}, method: 'GET', originalUrl: url } as any,
          res,
          jest.fn(),
        );
        res.statusCode = status;
        res.emit('finish');
      };

      // Act
      run('/api/tickets', 200);
      run('/api/.git/config?x=1', 404);
      run('/api/auth/login', 401);

      // Assert
      expect(accessLog.record).toHaveBeenCalledTimes(1);
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'HTTP_4XX',
          path: '/api/.git/config',
          statusCode: 404,
        }),
      );
    });

    it('clasifica los códigos HTTP', () => {
      // Arrange / Act / Assert
      expect(classifyHttpEvent(403)).toBe('API_REJECTED');
      expect(classifyHttpEvent(502)).toBe('HTTP_5XX');
      expect(classifyHttpEvent(404)).toBe('HTTP_4XX');
    });
  });

  describe('SecurityEventRecorder', () => {
    const makeRecorder = () => {
      const accessLog = {
        record: jest.fn(),
      } as unknown as SecurityAccessLogService;
      return { recorder: new SecurityEventRecorder(accessLog), accessLog };
    };

    it('registra el login exitoso con el rol', () => {
      // Arrange
      const { recorder, accessLog } = makeRecorder();

      // Act
      recorder.recordLoginSuccess(
        { headers: {} },
        'admin@empresa.com',
        'ADMIN',
      );

      // Assert
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'LOGIN_SUCCESS',
          usernameAttempted: 'admin@empresa.com',
          role: 'ADMIN',
        }),
      );
    });

    it('registra LOGIN_FAILED solo para errores 401', () => {
      // Arrange
      const { recorder, accessLog } = makeRecorder();

      // Act
      recorder.recordLoginFailure(
        { headers: {} },
        'x@y.com',
        new UnauthorizedException('Credenciales inválidas'),
      );
      recorder.recordLoginFailure(
        { headers: {} },
        'x@y.com',
        new Error('DB caída'),
      );

      // Assert
      expect(accessLog.record).toHaveBeenCalledTimes(1);
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'LOGIN_FAILED',
          statusCode: 401,
          message: 'Credenciales inválidas',
        }),
      );
    });

    it('al iniciar se engancha al PermissionsGuard y registra PERMISSION_DENIED sin alterar el 403', () => {
      // Arrange
      const { recorder, accessLog } = makeRecorder();
      const reflector: any = {
        getAllAndOverride: jest.fn().mockReturnValue(['MANAGE_USERS']),
      };
      const guard = new PermissionsGuard(reflector);
      const req = {
        headers: {},
        method: 'DELETE',
        originalUrl: '/api/users/1',
        user: { email: 'a@b.com', role: 'AGENT', permissions: [] },
      };

      // Act
      recorder.onModuleInit();

      // Assert
      expect(() => guard.canActivate(makeContext(req))).toThrow(
        ForbiddenException,
      );
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'PERMISSION_DENIED',
          usernameAttempted: 'a@b.com',
          role: 'AGENT',
          statusCode: null,
        }),
      );
    });

    it('sin recorder el guard deniega igual que antes', () => {
      // Arrange
      const reflector: any = {
        getAllAndOverride: jest.fn().mockReturnValue(['MANAGE_USERS']),
      };
      const guard = new PermissionsGuard(reflector);

      // Act / Assert
      expect(() =>
        guard.canActivate(
          makeContext({ user: { role: 'AGENT', permissions: [] } }),
        ),
      ).toThrow(ForbiddenException);
    });
  });

  describe('SecurityAccessLogService', () => {
    it('guarda IP pública, país de Cloudflare y details con rol', async () => {
      // Arrange
      const prisma: any = {
        securityAccessLog: { create: jest.fn().mockResolvedValue({}) },
      };
      const service = new SecurityAccessLogService(prisma);
      const request = {
        headers: {
          'cf-connecting-ip': '181.1.2.3',
          'cf-ipcountry': 'AR',
          'x-forwarded-for': '181.1.2.3, 172.70.10.20',
          'user-agent': 'jest',
        },
        socket: { remoteAddress: '10.0.1.7' },
      };

      // Act
      await service.persist({
        request,
        source: 'AUTH',
        eventType: 'LOGIN_SUCCESS',
        path: '/api/auth/login?x=1',
        role: 'ADMIN',
      });

      // Assert
      const { data } = prisma.securityAccessLog.create.mock.calls[0][0];
      expect(data).toEqual(
        expect.objectContaining({
          ipAddress: '181.1.2.3',
          isPrivateIp: false,
          countryCode: 'AR',
          path: '/api/auth/login',
        }),
      );
      expect(JSON.parse(data.details)).toEqual({ message: '', role: 'ADMIN' });
    });

    it('sin Cloudflare completa país, ciudad e ISP con la geolocalización por IP', async () => {
      // Arrange
      const prisma: any = {
        securityAccessLog: { create: jest.fn().mockResolvedValue({}) },
      };
      const service = new SecurityAccessLogService(prisma);
      service.geoLookup = jest.fn().mockResolvedValue({
        countryCode: 'BR',
        countryName: 'Brasil',
        region: 'São Paulo',
        city: 'São Paulo',
        ispOrg: 'AS28573 Claro',
      });
      const request = {
        headers: { 'cf-ipcountry': 'AR', 'x-forwarded-for': '177.10.20.30' },
        socket: { remoteAddress: '10.0.1.7' },
      };

      // Act
      await service.persist({
        request,
        source: 'BACKEND',
        eventType: 'HTTP_4XX',
      });

      // Assert
      const { data } = prisma.securityAccessLog.create.mock.calls[0][0];
      expect(service.geoLookup).toHaveBeenCalledWith('177.10.20.30');
      expect(data).toEqual(
        expect.objectContaining({
          ipAddress: '177.10.20.30',
          countryCode: 'BR',
          city: 'São Paulo',
          ispOrg: 'AS28573 Claro',
        }),
      );
    });

    it('un error al guardar no se propaga', async () => {
      // Arrange
      const prisma: any = {
        securityAccessLog: {
          create: jest.fn().mockRejectedValue(new Error('db caída')),
        },
      };
      const service = new SecurityAccessLogService(prisma);

      // Act / Assert
      expect(() =>
        service.record({ source: 'BACKEND', eventType: 'HTTP_5XX' }),
      ).not.toThrow();
      await new Promise((r) => setImmediate(r));
    });
  });
});
