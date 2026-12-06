import {Module} from '@nestjs/common'
import {TerminusModule} from '@nestjs/terminus'
import {DbModule} from '../db/db.module.js'
import {HealthController} from './health.controller.js'

@Module({
  imports: [DbModule, TerminusModule],
  controllers: [HealthController]
})
export class HealthModule {}
