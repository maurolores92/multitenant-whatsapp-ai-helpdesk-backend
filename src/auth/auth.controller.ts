import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Ip,
  Req,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginThrottleService } from './services/login-throttle.service';
import { extractClientIp } from '../security/helpers/client-ip.helper';
import { SecurityEventRecorder } from '../security/services/security-event-recorder.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly securityEvents: SecurityEventRecorder,
    private readonly loginThrottle: LoginThrottleService,
  ) {}

  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(@Body() dto: LoginDto, @Ip() ipAddress: string, @Req() req: any) {
    const clientIp = extractClientIp(req);
    this.loginThrottle.consume(clientIp, dto.email);
    try {
      const result = await this.authService.login(dto, ipAddress);
      this.loginThrottle.recordSuccess(clientIp, dto.email);
      this.securityEvents.recordLoginSuccess(req, dto.email, result.user?.role);
      return result;
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) {
        this.loginThrottle.refund(clientIp, dto.email);
      }
      this.securityEvents.recordLoginFailure(req, dto.email, error);
      throw error;
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async getMe(@CurrentUser('id') userId: string) {
    return this.authService.getMe(userId);
  }
}
