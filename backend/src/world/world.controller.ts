import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query
} from '@nestjs/common'
import type {User} from '../user/user.js'
import {AuthRequired, CurrentUser} from '../auth/auth.guard.js'
import {UserService} from '../user/user.service.js'
import {WorldService} from './world.service.js'

@Controller('/api/v1/world')
@AuthRequired()
export class WorldController {
  constructor(
    private readonly userService: UserService,
    private readonly worldService: WorldService
  ) {}

  @Get('/')
  async worldList() {
    const userCounts = new Map<number, number>()
    for (const user of this.userService.authorizedUsers.values()) {
      if (user.connected) {
        userCounts.set(user.world, (userCounts.get(user.world) ?? 0) + 1)
      }
    }
    return (await this.worldService.getList()).map((world) => ({
      id: world.id,
      name: world.name,
      users: userCounts.get(world.id) ?? 0
    }))
  }

  @Get(':id')
  async worldGet(@CurrentUser() user: User, @Param('id') id: string) {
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
    const entries = await this.worldService.getProps(
      worldId,
      this.parseIntParam(query.min_x),
      this.parseIntParam(query.max_x),
      this.parseIntParam(query.min_z),
      this.parseIntParam(query.max_z)
    )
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
    return await this.worldService.getTerrainPage(
      worldId,
      this.parseIntParam(query.page_x) ?? 0,
      this.parseIntParam(query.page_z) ?? 0
    )
  }

  private parseIntParam(value?: string): number | null {
    return value != null && /^-?[0-9]+$/.test(value)
      ? parseInt(value, 10)
      : null
  }

  private parseWorldId(id: string): number {
    if (!/^[0-9]+$/.test(id)) {
      throw new BadRequestException('Invalid world id')
    }
    return parseInt(id, 10)
  }
}
