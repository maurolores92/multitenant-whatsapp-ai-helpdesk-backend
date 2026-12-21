import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  isPrivateOrLocalIp,
  normalizeIpAddress,
} from '../../security/helpers/client-ip.helper';

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS_PER_ACCOUNT = 10;
export const MAX_ATTEMPTS_PER_IP = 30;
const TRUSTED_IP_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TRACKED_KEYS = 20_000;

interface AttemptWindow {
  count: number;
  resetAt: number;
}

/**
 * Límite de intentos de login por IP y por cuenta, en memoria (se reinicia con
 * el backend y asume una sola instancia).
 *
 * El intento se descuenta ANTES de validar la contraseña, para que una ráfaga
 * en paralelo no se cuele, y se devuelve si no fue un fallo de credenciales.
 *
 * El límite por cuenta no se aplica a una IP que ya entró bien a esa cuenta:
 * si no, cualquiera podría dejar afuera a un usuario fallando a propósito.
 */
@Injectable()
export class LoginThrottleService {
  private readonly attempts = new Map<string, AttemptWindow>();
  /** `cuenta|ip` → vencimiento de la confianza. */
  private readonly trusted = new Map<string, number>();

  /** Reserva un intento o lanza 429 si la IP o la cuenta agotaron su límite. */
  consume(rawIp: string, rawEmail: string, nowMs = Date.now()): void {
    const limits = this.limitsFor(rawIp, rawEmail, nowMs);

    for (const { key, max } of limits) {
      const window = this.currentWindow(key, nowMs);
      if (window && window.count >= max) {
        const minutes = Math.ceil((window.resetAt - nowMs) / 60_000);
        throw new HttpException(
          `Demasiados intentos de inicio de sesión. Probá de nuevo en ${minutes} min.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    for (const { key } of limits) {
      const window = this.currentWindow(key, nowMs);
      if (window) {
        window.count += 1;
      } else {
        this.makeRoom(this.attempts, (w) => w.resetAt <= nowMs);
        this.attempts.set(key, { count: 1, resetAt: nowMs + LOGIN_WINDOW_MS });
      }
    }
  }

  /** Devuelve el intento reservado: no fue un fallo de credenciales. */
  refund(rawIp: string, rawEmail: string, nowMs = Date.now()): void {
    for (const { key } of this.limitsFor(rawIp, rawEmail, nowMs)) {
      const window = this.currentWindow(key, nowMs);
      if (window && window.count > 0) window.count -= 1;
    }
  }

  /** Login correcto: devuelve el intento y recuerda la IP como conocida para esa cuenta. */
  recordSuccess(rawIp: string, rawEmail: string, nowMs = Date.now()): void {
    this.refund(rawIp, rawEmail, nowMs);
    const ip = normalizeIpAddress(rawIp);
    if (isPrivateOrLocalIp(ip)) return;
    this.makeRoom(this.trusted, (expiresAt) => expiresAt <= nowMs);
    this.trusted.set(
      `${this.accountOf(rawEmail)}|${ip}`,
      nowMs + TRUSTED_IP_TTL_MS,
    );
  }

  private limitsFor(rawIp: string, rawEmail: string, nowMs: number) {
    const ip = normalizeIpAddress(rawIp);
    const account = this.accountOf(rawEmail);
    const limits: Array<{ key: string; max: number }> = [];
    // Una IP interna es un proxy: limitarla afectaría a todos los usuarios juntos.
    if (!isPrivateOrLocalIp(ip)) {
      limits.push({ key: `ip:${ip}`, max: MAX_ATTEMPTS_PER_IP });
    }
    if ((this.trusted.get(`${account}|${ip}`) ?? 0) <= nowMs) {
      limits.push({ key: `account:${account}`, max: MAX_ATTEMPTS_PER_ACCOUNT });
    }
    return limits;
  }

  private accountOf(rawEmail: string): string {
    return rawEmail.toLowerCase().trim();
  }

  private currentWindow(key: string, nowMs: number): AttemptWindow | undefined {
    const window = this.attempts.get(key);
    if (window && window.resetAt <= nowMs) {
      this.attempts.delete(key);
      return undefined;
    }
    return window;
  }

  /** Acota la memoria: borra lo vencido y, si no alcanza, lo más viejo. */
  private makeRoom<T>(map: Map<string, T>, isExpired: (value: T) => boolean) {
    if (map.size < MAX_TRACKED_KEYS) return;
    for (const [key, value] of map) if (isExpired(value)) map.delete(key);
    while (map.size >= MAX_TRACKED_KEYS) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) return;
      map.delete(oldest);
    }
  }
}
