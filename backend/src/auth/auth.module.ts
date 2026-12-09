import {Module} from '@nestjs/common'
import {JwtModule} from '@nestjs/jwt'
import {config} from '../app.config.js'
import {UserModule} from '../user/user.module.js'
import {getSecretKey} from '../utils/utils.js'
import {AuthController} from './auth.controller.js'
import {AuthGuard} from './auth.guard.js'
import {AuthService} from './auth.service.js'

@Module({
  imports: [
    UserModule,
    JwtModule.register({secret: getSecretKey() ?? config.secret})
  ],
  providers: [AuthService, AuthGuard],
  controllers: [AuthController],
  exports: [AuthService, AuthGuard]
})
export class AuthModule {}
