import {Module} from '@nestjs/common'
import {AuthModule} from '../auth/auth.module.js'
import {DbModule} from '../db/db.module.js'
import {UserModule} from '../user/user.module.js'
import {WorldController} from './world.controller.js'
import {WorldService} from './world.service.js'

@Module({
  imports: [DbModule, UserModule, AuthModule],
  providers: [WorldService],
  controllers: [WorldController]
})
export class WorldModule {}
