import type {Group} from 'three'
import {Service} from '@angular/core'
import {RPM} from '../utils/constants'
import {X_AXIS, Y_AXIS, Z_AXIS} from '../utils/three'

@Service()
export class PropAnimationService {
  animateProps(props: Set<Group>, delta: number) {
    for (const prop of props) {
      const moved = this.moveProp(prop, delta)
      const rotated = this.rotateProp(prop, delta)
      if (moved || rotated) {
        prop.updateMatrix()
      }
      if (
        prop.userData.animation?.move == null &&
        prop.userData.animation?.rotate == null
      ) {
        props.delete(prop)
        prop.parent?.userData.bvhUpdate?.next()
      }
    }
  }

  resetTransforms(props: Iterable<Group>) {
    for (const prop of props) {
      if (prop.parent?.parent != null && prop.userData.posOrig != null) {
        prop.position
          .copy(prop.userData.posOrig)
          .sub(prop.parent.parent.position)
      }
      if (prop.userData.rotOrig != null) {
        prop.rotation.copy(prop.userData.rotOrig)
      }
      prop.updateMatrix()
    }
  }

  resetAnimations(props: Iterable<Group>) {
    for (const prop of props) {
      const anim = prop.userData.animation
      for (const data of [anim?.move, anim?.rotate]) {
        if (data != null) {
          data.completion = 0
          data.direction = 1
          data.waiting = 0
        }
      }
    }
  }

  moveProp(prop: Group, delta: number): boolean {
    const moveData = prop.userData.animation.move
    if (moveData == null) {
      return false
    }
    if (moveData.waiting > 0) {
      // We're still waiting
      moveData.waiting -= delta
      return false
    }
    // Update position
    // If reset is set, we have to do the move twice so we force the direction here
    // in order to keep the state (if direction is -1, we're on the second move)
    const moveFactor =
      (moveData.reset ? 1 : moveData.direction) * (delta / moveData.time)
    prop.position.x += moveData.distance.x * moveFactor
    prop.position.y += moveData.distance.y * moveFactor
    prop.position.z += moveData.distance.z * moveFactor
    moveData.completion += delta / moveData.time

    // Check if the prop has reached its destination (completion = 1)
    if (moveData.completion >= 1) {
      moveData.completion = 0
      if (moveData.reset) {
        // Reset the position to the original position
        prop.position
          .copy(prop.userData.posOrig)
          .sub(prop.parent.parent.position)
      }

      if (moveData.direction < 0) {
        if (!moveData.loop) {
          // No loop and way back is done, so all is done
          prop.userData.animation.move = undefined
          return true
        }
        // Move is complete for this loop so we can force the initial position back to avoid drifting issues
        prop.position
          .copy(prop.userData.posOrig)
          .sub(prop.parent.parent.position)
      }
      // Switch direction
      moveData.direction *= -1
      // Add a wait time before starting the way back
      moveData.waiting = moveData.wait
    }
    return true
  }

  rotateProp(prop: Group, delta: number): boolean {
    const rotateData = prop.userData.animation.rotate
    if (rotateData == null) {
      return false
    }
    if (rotateData.waiting > 0) {
      // We're still waiting
      rotateData.waiting -= delta
      return false
    }
    // Update rotation
    const factor = RPM * delta * rotateData.direction
    if (rotateData.speed.y) {
      prop.rotateOnAxis(Y_AXIS, rotateData.speed.y * factor)
    }
    if (rotateData.speed.z) {
      prop.rotateOnAxis(Z_AXIS, rotateData.speed.z * factor)
    }
    if (rotateData.speed.x) {
      prop.rotateOnAxis(X_AXIS, rotateData.speed.x * factor)
    }
    // Update the rotation completion based on the provided time
    rotateData.completion += delta / (rotateData.time || 1)
    // Check if rotation has completed (completion >= 1)
    if (rotateData.completion >= 1) {
      rotateData.completion = 0
      if (rotateData.reset || rotateData.direction === -1) {
        // Reset the rotation to the original rotation
        prop.rotation.copy(prop.userData.rotOrig)
      }
      if (rotateData.time) {
        // Add a wait time before starting the next rotation
        rotateData.waiting = rotateData.wait
        if (!rotateData.loop && rotateData.direction === -1) {
          // No loop and the way back is done, so the rotation is over
          prop.userData.animation.rotate = undefined
          return true
        }
        // Loop and/or way back is starting
        if (!rotateData.reset) {
          // Reverse the rotation direction for the next rotation
          rotateData.direction *= -1
        }
      }
    }
    return true
  }
}
