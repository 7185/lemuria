import {Module} from '@nestjs/common'
import {DbModule} from '../db/db.module.js'
import {UserModule} from '../user/user.module.js'
import {WorldController} from './world.controller.js'
import {WorldService} from './world.service.js'

@Module({
  imports: [DbModule, UserModule],
  providers: [WorldService],
  controllers: [WorldController]
})
export class WorldModule {}
