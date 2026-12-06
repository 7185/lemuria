import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Query,
  UnauthorizedException
} from '@nestjs/common'
import {UserService} from '../user/user.service.js'
import {WorldService} from './world.service.js'

@Controller('/api/v1/world')
export class WorldController {
  constructor(
    private readonly userService: UserService,
    private readonly worldService: WorldService
  ) {}

  @Get('/')
  async worldList() {
    return (await this.worldService.getList()).map((world: any) => {
      return {
        id: world.id,
        name: world.name,
        users: Array.from(this.userService.authorizedUsers).filter(
          (user) => user.connected && user.world === world.id
        ).length
      }
    })
  }

  @Get(':id')
  async worldGet(@Headers('cookie') cookie: string, @Param('id') id: string) {
    const user = this.userService.getUserFromAccessCookie(cookie)
    if (!user.id) {
      throw new UnauthorizedException()
    }
    const worldId = this.parseWorldId(id)
    const world = await this.worldService.getWorld(worldId)
    if (world.id == null) {
      throw new NotFoundException('World not found')
    }
    user.world = worldId
    this.userService.broadcastUserlist()
    return Object.fromEntries(
      Object.entries(world).filter((a) => a[1] !== undefined)
    )
  }

  @Get(':id/props')
  async worldProps(
    @Param('id') id: string,
    @Query()
    query: {
      min_x?: string
      max_x?: string
      min_z?: string
      max_z?: string
    }
  ) {
    const worldId = this.parseWorldId(id)
    const min_x =
      query.min_x != null && /^-?[0-9]+$/.test(query.min_x)
        ? parseInt(query.min_x)
        : null
    const max_x =
      query.max_x != null && /^-?[0-9]+$/.test(query.max_x)
        ? parseInt(query.max_x)
        : null
    const min_z =
      query.min_z != null && /^-?[0-9]+$/.test(query.min_z)
        ? parseInt(query.min_z)
        : null
    const max_z =
      query.max_z != null && /^-?[0-9]+$/.test(query.max_z)
        ? parseInt(query.max_z)
        : null

    const entries = (
      (await this.worldService.getProps(
        worldId,
        min_x,
        max_x,
        min_z,
        max_z
      )) as unknown[]
    ).map((e: any) => Object.values(e))

    return {entries}
  }

  @Get(':id/terrain')
  async worldTerrainPage(
    @Param('id') id: string,
    @Query()
    query: {
      page_x?: string
      page_z?: string
    }
  ) {
    const worldId = this.parseWorldId(id)
    const pageX =
      query.page_x != null && /^-?[0-9]+$/.test(query.page_x)
        ? parseInt(query.page_x)
        : 0
    const pageZ =
      query.page_z != null && /^-?[0-9]+$/.test(query.page_z)
        ? parseInt(query.page_z)
        : 0

    return await this.worldService.getTerrainPage(worldId, pageX, pageZ)
  }

  private parseWorldId(id: string): number {
    if (!/^[0-9]+$/.test(id)) {
      throw new BadRequestException('Invalid world id')
    }
    return parseInt(id, 10)
  }
}
