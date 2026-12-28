import { Module } from '@nestjs/common';
import { AiTrainingService } from './ai-training.service';
import { AiModule } from '../ai/ai.module';
import { HolidaysController } from './holidays.controller';
import { HolidaysService } from './services/holidays.service';
import { AiSimulatorService } from './services/ai-simulator.service';
import { SimulatorPreviewService } from './services/simulator-preview.service';
import { AiTrainingController } from './ai-training.controller';

@Module({
  imports: [AiModule],
  controllers: [AiTrainingController, HolidaysController],
  providers: [
    AiTrainingService,
    AiSimulatorService,
    SimulatorPreviewService,
    HolidaysService,
  ],
  exports: [AiTrainingService],
})
export class AiTrainingModule {}
