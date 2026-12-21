import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { resolveJwtSecret } from './auth/jwt-secret';
import { corsOrigin } from './config/cors-origin';
import { createSecurityHttpMiddleware } from './security/security-http.middleware';
import { SecurityAccessLogService } from './security/services/security-access-log.service';
import { SecurityIpBlockService } from './security/services/security-ip-block.service';

async function bootstrap() {
  // Corta el arranque en producción si las sesiones se firmarían con una clave pública
  resolveJwtSecret();

  // rawBody: el webhook de Meta verifica su firma sobre el cuerpo crudo (X-Hub-Signature-256)
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });

  app.useBodyParser('json', { limit: '10mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '10mb' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.enableCors({
    origin: corsOrigin,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });

  app.setGlobalPrefix('api');

  // Telemetría para HelpCopies Monitor: bloqueo de IPs + registro de errores 4xx/5xx
  app.use(
    createSecurityHttpMiddleware(
      app.get(SecurityIpBlockService),
      app.get(SecurityAccessLogService),
    ),
  );

  const port = process.env.PORT;
  if (!port) {
    throw new Error(
      'La variable de entorno PORT es obligatoria y no está configurada en .env',
    );
  }
  await app.listen(port);
  console.log(`Backend server running on port: ${port}`);
}
bootstrap();
