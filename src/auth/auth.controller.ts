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
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from './decorators/current-user.decorator';
import { SecurityEventRecorder } from '../security/services/security-event-recorder.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly securityEvents: SecurityEventRecorder,
  ) {}

  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(@Body() dto: LoginDto, @Ip() ipAddress: string, @Req() req: any) {
    try {
      const result = await this.authService.login(dto, ipAddress);
      this.securityEvents.recordLoginSuccess(req, dto.email, result.user?.role);
      return result;
    } catch (error) {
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
