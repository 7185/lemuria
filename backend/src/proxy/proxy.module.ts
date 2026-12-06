import {HttpModule} from '@nestjs/axios'
import {Module} from '@nestjs/common'
import {config} from '../app.config.js'
import {UserModule} from '../user/user.module.js'
import {ProxyController} from './proxy.controller.js'
import {ProxyService} from './proxy.service.js'

@Module({
  imports: [
    HttpModule.register({
      timeout: config.proxy.timeout,
      maxRedirects: config.proxy.maxRedirects
    }),
    UserModule
  ],
  providers: [ProxyService],
  controllers: [ProxyController]
})
export class ProxyModule {}
