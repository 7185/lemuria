import {HttpModule} from '@nestjs/axios'
import {Module} from '@nestjs/common'
import {config} from '../app.config.js'
import {AuthModule} from '../auth/auth.module.js'
import {ProxyController} from './proxy.controller.js'
import {ProxyService} from './proxy.service.js'

@Module({
  imports: [
    HttpModule.register({
      timeout: config.proxy.timeout,
      maxRedirects: config.proxy.maxRedirects
    }),
    AuthModule
  ],
  providers: [ProxyService],
  controllers: [ProxyController]
})
export class ProxyModule {}
