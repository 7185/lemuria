import type {PerspectiveCamera} from 'three'
import {inject} from '@angular/core'
import {Group, Scene, Vector3} from 'three'
import {
  CSS2DObject,
  CSS2DRenderer
} from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type {AvatarAnimationPlayer} from '../animation/avatar-animation.player'
import {UserService} from '../user/user.service'
import {disposeGroupGeometries, disposeGroupMaterials} from '../utils/three'
import {shortestAngle} from '../utils/utils'

export class RemoteUsers {
  readonly node = new Group()

  private readonly userSvc = inject(UserService)
  private labelRenderer: CSS2DRenderer
  private labelScene = new Scene()
  private labelMap = new Map<string, CSS2DObject>()
  private tmpPrevUserPos = new Vector3()

  initLabels(labelZone: HTMLDivElement) {
    this.labelScene = new Scene()
    this.labelMap.clear()
    this.labelRenderer = new CSS2DRenderer({element: labelZone})
    this.labelRenderer.setSize(globalThis.innerWidth, globalThis.innerHeight)
  }

  resizeLabels(width: number, height: number) {
    this.labelRenderer?.setSize(width, height)
  }

  renderLabels(camera: PerspectiveCamera) {
    this.labelRenderer.render(this.labelScene, camera)
  }

  add(group: Group) {
    const user = this.userSvc.getUser(group.name)
    const div = document.createElement('div')
    div.className = 'text-label'
    div.textContent = user?.name ?? ''

    const label = new CSS2DObject(div)
    this.labelMap.set(group.name, label)
    this.labelScene.add(label)
    this.node.add(group)
  }

  remove(group: Group) {
    const label = this.labelMap.get(group.name)
    if (label != null) {
      this.labelScene.remove(label)
      this.labelMap.delete(group.name)
    }
    disposeGroupMaterials(group)
    disposeGroupGeometries(group)
    this.node.remove(group)
  }

  clear() {
    for (const user of [...this.list()]) {
      this.remove(user)
    }
  }

  list(): Group[] {
    return this.node.children as Group[]
  }

  update(delta: number) {
    for (const u of this.userSvc.userList()) {
      const user = this.node.getObjectByName(u.id)
      if (user == null) {
        continue
      }
      u.completion = Math.min(1, u.completion + delta / 0.2)
      this.tmpPrevUserPos.copy(user.position)
      user.position.set(
        u.oldX + (u.x - u.oldX) * u.completion,
        u.oldY + (u.y - u.oldY) * u.completion,
        u.oldZ + (u.z - u.oldZ) * u.completion
      )
      user.rotation.set(
        u.oldRoll + shortestAngle(u.oldRoll, u.roll) * u.completion,
        u.oldYaw + shortestAngle(u.oldYaw, u.yaw) * u.completion,
        0,
        'YZX'
      )
      const animation: AvatarAnimationPlayer | undefined =
        user.userData.animationPlayer
      // Velocity is 0 if completion is done
      const velocity =
        u.completion < 1
          ? this.tmpPrevUserPos.distanceTo(user.position) / delta
          : 0
      // Disable gesture if animation is complete
      if (animation?.animate(delta, u.state, u.gesture, velocity)) {
        u.gesture = null
      }
      // Labels
      const div = this.labelMap.get(user.name)
      if (div == null) {
        continue
      }
      div.position.copy(user.position)
      div.position.y += user.userData.height ?? 0
    }
  }
}
