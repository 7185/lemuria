import type {Group} from 'three'
import type {ThreeSequence} from './avatar-animation.service'
import {AvatarAnimationPlayer} from './avatar-animation.player'

export class AvatarAnimationManager {
  public implicitSequences: Map<string, ThreeSequence>
  public explicitSequences: Map<string, ThreeSequence>

  constructor(
    implicitSequences: Map<string, ThreeSequence>,
    explicitSequences: Map<string, ThreeSequence>
  ) {
    this.implicitSequences = implicitSequences
    this.explicitSequences = explicitSequences
  }

  spawnAnimationPlayer(avatar: Group) {
    return new AvatarAnimationPlayer(this, avatar)
  }
}
