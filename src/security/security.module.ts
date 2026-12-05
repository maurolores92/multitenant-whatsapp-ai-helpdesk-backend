import { Global, Module } from '@nestjs/common';
import { MonitorBridgeGuard } from './guards/monitor-bridge.guard';
import { SecurityBridgeController } from './security-bridge.controller';
import { SecurityAccessLogService } from './services/security-access-log.service';
import { SecurityEventRecorder } from './services/security-event-recorder.service';
import { SecurityIpBlockService } from './services/security-ip-block.service';
import { SecurityMonitorBridgeService } from './services/security-monitor-bridge.service';

/** Telemetría de seguridad para HelpCopies Monitor (mismo contrato que ERP/HelpScan). */
@Global()
@Module({
  controllers: [SecurityBridgeController],
  providers: [
    MonitorBridgeGuard,
    SecurityAccessLogService,
    SecurityEventRecorder,
    SecurityIpBlockService,
    SecurityMonitorBridgeService,
  ],
  exports: [
    SecurityAccessLogService,
    SecurityEventRecorder,
    SecurityIpBlockService,
  ],
})
export class SecurityModule {}
