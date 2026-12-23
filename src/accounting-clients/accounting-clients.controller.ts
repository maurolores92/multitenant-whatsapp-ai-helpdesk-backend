import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AccountingOptOutOrigin, AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AccountingClientsService } from './accounting-clients.service';
import { ListAccountingClientsDto } from './dto/list-accounting-clients.dto';
import { CreateAccountingClientDto } from './dto/create-accounting-client.dto';
import { UpdateAccountingClientDto } from './dto/update-accounting-client.dto';
import { UpdateAccountingClientStatusDto } from './dto/update-accounting-client-status.dto';
import { AccountingClientsImportService } from './services/accounting-clients-import.service';
import { AccountingClientOptOutService } from './services/accounting-client-opt-out.service';
import { UpdateAccountingClientOptOutDto } from './dto/update-accounting-client-opt-out.dto';

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

interface UploadedExcelFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

/**
 * Clientes Contadores. El acceso lo define el módulo asignado al usuario (área ACCOUNTING),
 * igual que Tickets con Soporte Técnico: sin el módulo Contadores no se ve ni se modifica nada.
 */
@Controller('accounting-clients')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.ACCOUNTING)
@RequirePermissions(PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS)
export class AccountingClientsController {
  constructor(
    private readonly accountingClientsService: AccountingClientsService,
    private readonly importService: AccountingClientsImportService,
    private readonly optOutService: AccountingClientOptOutService,
  ) {}

  @Get()
  list(
    @CurrentTenant() tenantId: string,
    @Query() query: ListAccountingClientsDto,
  ) {
    return this.accountingClientsService.list(tenantId, query);
  }

  @Post()
  create(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateAccountingClientDto,
  ) {
    return this.accountingClientsService.create(tenantId, dto, userId);
  }

  /** Importa el listado desde Excel (.xlsx, máx. 5 MB). */
  @Post('import')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_FILE_BYTES } }),
  )
  importExcel(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @UploadedFile() file?: UploadedExcelFile,
  ) {
    if (!file?.buffer?.length)
      throw new BadRequestException('Adjuntá un archivo Excel (.xlsx)');
    if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
      throw new BadRequestException('Solo se aceptan archivos .xlsx');
    }
    return this.importService.importFromExcel(tenantId, file.buffer, userId);
  }

  @Patch(':id/status')
  setStatus(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAccountingClientStatusDto,
  ) {
    return this.accountingClientsService.setStatus(tenantId, id, dto, userId);
  }

  /** Vuelve "Respondió" a No: el cliente recibe de nuevo los mensajes programados del mes, desde el inicial. */
  @Patch(':id/reset-reply')
  resetReply(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.accountingClientsService.resetReply(tenantId, id, userId);
  }

  /** Baja o alta cargada por un operador (el cliente lo pidió por otro medio). */
  @Patch(':id/opt-out')
  setOptOut(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAccountingClientOptOutDto,
  ) {
    return this.optOutService.setOptOut({
      tenantId,
      clientId: id,
      optedOut: dto.optedOut,
      origin: AccountingOptOutOrigin.OPERATOR,
      userId,
    });
  }

  @Patch(':id')
  update(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAccountingClientDto,
  ) {
    return this.accountingClientsService.update(tenantId, id, dto, userId);
  }

  @Delete(':id')
  remove(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.accountingClientsService.remove(tenantId, id, userId);
  }
}
