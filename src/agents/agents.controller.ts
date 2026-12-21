import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AgentsService } from './agents.service';
import { CreateAgentDto, UpdateAgentDto } from './dto/agent.dto';
import { UpdateWhatsAppConfigDto } from './dto/update-whatsapp-config.dto';
import { EmbeddedSignupDto } from './dto/embedded-signup.dto';
import { MetaEmbeddedSignupService } from '../whatsapp/providers/meta-embedded-signup.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { hasFullAreaAccess } from '../auth/area-access.helper';
import { resolveChatAreas } from '../auth/chat-access.helper';
import { AgentConfigAccessService } from './services/agent-config-access.service';

@Controller('agents')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly metaEmbeddedSignup: MetaEmbeddedSignupService,
    private readonly configAccess: AgentConfigAccessService,
  ) {}

  @RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
  @Get('whatsapp/embedded-signup-config')
  getEmbeddedSignupConfig() {
    return this.metaEmbeddedSignup.getPublicConfig();
  }

  @Get()
  async list(
    @CurrentTenant() currentTenantId: string,
    @CurrentUser() user: any,
    @Query('tenantId') queryTenantId?: string,
    @Query('scope') scope?: string,
  ) {
    const targetTenantId =
      user.role === Role.SUPER_ADMIN && queryTenantId
        ? queryTenantId
        : currentTenantId;

    if (user.role !== Role.SUPER_ADMIN && targetTenantId !== user.tenantId) {
      throw new ForbiddenException(
        'No autorizado para ver agentes de otra empresa',
      );
    }

    // Selector del chat: solo las líneas cuyos chats el usuario puede ver
    if (scope === 'chat') {
      return this.agentsService.listAgentLines(
        targetTenantId,
        resolveChatAreas(user, PERMISSIONS.READ_CHATS),
      );
    }

    // Operadores que configuran WhatsApp: sus líneas con los datos de la línea (token enmascarado)
    if (
      !hasFullAreaAccess(user.role) &&
      this.configAccess.canConfigureOwnLines(user)
    ) {
      return this.configAccess.listConfigurableLines(
        targetTenantId,
        user.areas ?? [],
      );
    }

    // Operadores: solo las líneas de sus módulos, sin datos de configuración
    if (!hasFullAreaAccess(user.role)) {
      return this.agentsService.listAgentLines(
        targetTenantId,
        user.areas ?? [],
      );
    }

    return this.agentsService.listAgents(targetTenantId);
  }

  @RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
  @Post()
  async create(
    @CurrentTenant() currentTenantId: string,
    @CurrentUser() user: any,
    @Body() dto: CreateAgentDto,
    @Query('tenantId') queryTenantId?: string,
  ) {
    this.configAccess.assertCanManageModules(user);
    const targetTenantId =
      user.role === Role.SUPER_ADMIN && queryTenantId
        ? queryTenantId
        : currentTenantId;
    return this.agentsService.createAgent(targetTenantId, dto, user.id);
  }

  @RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
  @Patch(':agentId')
  async update(
    @CurrentTenant() currentTenantId: string,
    @CurrentUser() user: any,
    @Param('agentId') agentId: string,
    @Body() dto: UpdateAgentDto,
    @Query('tenantId') queryTenantId?: string,
  ) {
    this.configAccess.assertCanManageModules(user);
    const targetTenantId =
      user.role === Role.SUPER_ADMIN && queryTenantId
        ? queryTenantId
        : currentTenantId;
    return this.agentsService.updateAgent(
      targetTenantId,
      agentId,
      dto,
      user.id,
    );
  }

  @RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
  @Patch(':agentId/whatsapp-config')
  async updateWhatsAppConfig(
    @CurrentTenant() currentTenantId: string,
    @CurrentUser() user: any,
    @Param('agentId') agentId: string,
    @Body() dto: UpdateWhatsAppConfigDto,
    @Query('tenantId') queryTenantId?: string,
  ) {
    const targetTenantId =
      user.role === Role.SUPER_ADMIN && queryTenantId
        ? queryTenantId
        : currentTenantId;
    await this.configAccess.assertCanConfigureLine(
      targetTenantId,
      agentId,
      user,
    );
    return this.agentsService.updateWhatsAppConfig(
      targetTenantId,
      agentId,
      dto,
      user.id,
    );
  }

  @RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
  @Post(':agentId/whatsapp-embedded-signup')
  async completeEmbeddedSignup(
    @CurrentTenant() currentTenantId: string,
    @CurrentUser() user: any,
    @Param('agentId') agentId: string,
    @Body() dto: EmbeddedSignupDto,
    @Query('tenantId') queryTenantId?: string,
  ) {
    const targetTenantId =
      user.role === Role.SUPER_ADMIN && queryTenantId
        ? queryTenantId
        : currentTenantId;
    await this.configAccess.assertCanConfigureLine(
      targetTenantId,
      agentId,
      user,
    );

    const onboarding = await this.metaEmbeddedSignup.completeOnboarding({
      code: dto.code,
      wabaId: dto.wabaId,
      phoneNumberId: dto.phoneNumberId,
      excludedPhoneNumberIds:
        await this.agentsService.getPhoneNumberIdsOfOtherLines(agentId),
      redirectUri: dto.redirectUri,
      redirectUriCandidates: dto.redirectUriCandidates,
    });

    const updated = await this.agentsService.updateWhatsAppConfig(
      targetTenantId,
      agentId,
      {
        whatsappPhoneNumberId: onboarding.phoneNumberId,
        whatsappWabaId: onboarding.wabaId,
        whatsappAccessToken: onboarding.accessToken,
        whatsappPhone:
          onboarding.displayPhoneNumber || dto.whatsappPhone || undefined,
      },
      user.id,
    );

    return {
      ...updated,
      webhookSubscribed: onboarding.webhookSubscribed,
    };
  }

  @RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
  @Delete(':agentId')
  async remove(
    @CurrentTenant() currentTenantId: string,
    @CurrentUser() user: any,
    @Param('agentId') agentId: string,
    @Query('tenantId') queryTenantId?: string,
  ) {
    this.configAccess.assertCanManageModules(user);
    const targetTenantId =
      user.role === Role.SUPER_ADMIN && queryTenantId
        ? queryTenantId
        : currentTenantId;
    return this.agentsService.deleteAgent(targetTenantId, agentId, user.id);
  }
}
