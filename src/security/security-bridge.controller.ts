import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  BlockIpDto,
  QueryAccessLogsDto,
  QueryBridgeSummaryDto,
} from './dto/security-query.dto';
import { MonitorBridgeGuard } from './guards/monitor-bridge.guard';
import { SecurityIpBlockService } from './services/security-ip-block.service';
import { SecurityMonitorBridgeService } from './services/security-monitor-bridge.service';

/** Endpoints que consulta HelpCopies Monitor. Solo accesibles con `x-monitor-key`. */
@Controller('security')
@UseGuards(MonitorBridgeGuard)
export class SecurityBridgeController {
  constructor(
    private readonly bridge: SecurityMonitorBridgeService,
    private readonly ipBlocks: SecurityIpBlockService,
  ) {}

  @Get('access-logs')
  getAccessLogs(@Query() query: QueryAccessLogsDto) {
    return this.bridge.getAccessLogs(query);
  }

  @Get('ip-summary')
  getIpSummary(@Query() query: QueryBridgeSummaryDto) {
    return this.bridge.getIpSummary(query);
  }

  @Get('country-summary')
  getCountrySummary(@Query() query: QueryBridgeSummaryDto) {
    return this.bridge.getCountrySummary(query);
  }

  @Get('ip-blocks')
  listBlocks() {
    return this.ipBlocks.listBlocks();
  }

  @Post('ip-blocks')
  blockIp(@Body() dto: BlockIpDto) {
    return this.ipBlocks.blockIp(dto);
  }

  @Delete('ip-blocks/:ipAddress')
  unblockIp(@Param('ipAddress') ipAddress: string) {
    return this.ipBlocks.unblockIp(ipAddress);
  }
}
