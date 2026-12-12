import { Module } from '@nestjs/common';
import { OneWinService } from './onewin.service';

@Module({
  providers: [OneWinService],
  exports: [OneWinService],
})
export class OneWinModule {}
