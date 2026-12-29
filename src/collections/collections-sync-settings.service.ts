import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_COLLECTIONS_SYNC_TIME } from './collections-auto-sync.policy';
import { UpdateCollectionsSyncSettingsDto } from './dto/update-collections-sync-settings.dto';

export interface CollectionsSyncSettingsView {
  autoSyncEnabled: boolean;
  syncTime: string;
}

export const DEFAULT_COLLECTIONS_SYNC_SETTINGS: CollectionsSyncSettingsView = {
  autoSyncEnabled: true,
  syncTime: DEFAULT_COLLECTIONS_SYNC_TIME,
};

/** Si la sincronización de estados de cuenta corre sola y a qué hora, por empresa. */
@Injectable()
export class CollectionsSyncSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async get(tenantId: string): Promise<CollectionsSyncSettingsView> {
    const settings = await this.prisma.collectionSyncSettings.findUnique({
      where: { tenantId },
      select: { autoSyncEnabled: true, syncTime: true },
    });
    return settings ?? DEFAULT_COLLECTIONS_SYNC_SETTINGS;
  }

  async update(
    tenantId: string,
    dto: UpdateCollectionsSyncSettingsDto,
    userId?: string,
  ): Promise<CollectionsSyncSettingsView> {
    const data = {
      ...(dto.autoSyncEnabled !== undefined
        ? { autoSyncEnabled: dto.autoSyncEnabled }
        : {}),
      ...(dto.syncTime !== undefined ? { syncTime: dto.syncTime } : {}),
    };
    const saved = await this.prisma.collectionSyncSettings.upsert({
      where: { tenantId },
      create: { tenantId, ...DEFAULT_COLLECTIONS_SYNC_SETTINGS, ...data },
      update: data,
      select: { autoSyncEnabled: true, syncTime: true },
    });
    await this.auditService.log({
      tenantId,
      ...(userId ? { userId } : {}),
      action: 'COLLECTIONS_SYNC_SETTINGS_UPDATED',
      entity: 'CollectionSyncSettings',
      payload: saved,
    });
    return saved;
  }
}
