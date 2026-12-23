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
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AccountingCounterSource,
  AccountingOptOutOrigin,
  AgentArea,
} from '@prisma/client';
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
import { AccountingCounterService } from './services/accounting-counter.service';
import { AddAccountingCounterDto } from './dto/add-accounting-counter.dto';
import { AccountingCountersExportService } from './services/accounting-counters-export.service';
import { ExportAccountingCountersDto } from './dto/export-accounting-counters.dto';
import { AccountingClientsSummaryDto } from './dto/accounting-clients-summary.dto';

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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
    private readonly counterService: AccountingCounterService,
    private readonly countersExport: AccountingCountersExportService,
  ) {}

  @Get()
  list(
    @CurrentTenant() tenantId: string,
    @Query() query: ListAccountingClientsDto,
  ) {
    return this.accountingClientsService.list(tenantId, query);
  }

  /** Totales del mes para los filtros rápidos (faltan, fotos por revisar, sin dato, listos). */
  @Get('summary')
  summary(
    @CurrentTenant() tenantId: string,
    @Query() query: AccountingClientsSummaryDto,
  ) {
    return this.accountingClientsService.summary(tenantId, query.search);
  }

  /** Excel con los contadores del mes (una fila por contador; "Sin contador" para los que faltan). */
  @Get('counters/export')
  async exportCounters(
    @CurrentTenant() tenantId: string,
    @Query() query: ExportAccountingCountersDto,
  ) {
    const { buffer, fileName } = await this.countersExport.exportMonth(
      tenantId,
      query.month,
    );
    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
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

  /** Contador cargado por un operador (ej. el cliente mandó una foto): con el primero del mes no se le escribe más. */
  @Post(':id/counters')
  addCounter(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: AddAccountingCounterDto,
  ) {
    return this.counterService.addCounters({
      tenantId,
      clientId: id,
      values: [dto.value],
      source: AccountingCounterSource.OPERATOR,
      userId,
    });
  }

  /** Últimos mensajes del cliente (texto, fotos y archivos), para tomar el contador. */
  @Get(':id/messages')
  listMessages(@CurrentTenant() tenantId: string, @Param('id') id: string) {
    return this.counterService.listMessages(tenantId, id);
  }

  /** Confirma un contador por revisar (dudoso o leído de una foto por la IA). */
  @Patch(':id/counters/:readingId/confirm')
  confirmCounter(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Param('readingId') readingId: string,
  ) {
    return this.counterService.confirmCounter(tenantId, id, readingId, userId);
  }

  /** Borra un contador mal cargado; si no queda ninguno confirmado en el mes, el cliente vuelve a recibir mensajes. */
  @Delete(':id/counters/:readingId')
  removeCounter(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Param('readingId') readingId: string,
  ) {
    return this.counterService.removeCounter(tenantId, id, readingId, userId);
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
