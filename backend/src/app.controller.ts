import {All, Controller, Get, NotFoundException, Redirect} from '@nestjs/common'

@Controller()
export class AppController {
  @All('/api/{*path}')
  notImplemented() {
    throw new NotFoundException({error: 'Not found'})
  }

  @Get('/login')
  @Redirect('/')
  redirect() {
    return
  }
}
