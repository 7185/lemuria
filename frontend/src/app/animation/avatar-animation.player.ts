import {Group, Quaternion, Vector3} from 'three'
import type {AvatarAnimationManager} from './avatar-animation.manager'
import type {StepState, ThreeSequence} from './avatar-animation.service'
import {interpolateThreeFrames} from './avatar-animation.service'

interface AnimationEntry {
  name: string
  velocityMultiplier: number | null
}
interface Frame {
  joints: Record<string, Quaternion>
  location: Vector3
}

const transitionDuration = 0.1

const IDLE_ANIMATION: readonly AnimationEntry[] = [
  {name: 'idle', velocityMultiplier: null}
]
const STATE_ANIMATIONS: Record<string, readonly AnimationEntry[]> = {
  walk: [{name: 'walk', velocityMultiplier: 1.7}],
  run: [
    {name: 'run', velocityMultiplier: 0.5},
    {name: 'walk', velocityMultiplier: 1.7}
  ],
  hover: [{name: 'hover', velocityMultiplier: null}],
  fly: [
    {name: 'fly', velocityMultiplier: null},
    {name: 'hover', velocityMultiplier: 0.5}
  ],
  fall: [
    {name: 'fall', velocityMultiplier: null},
    {name: 'walk', velocityMultiplier: 0.5}
  ],
  swim: [
    {name: 'swim', velocityMultiplier: null},
    {name: 'float', velocityMultiplier: 0.5}
  ],
  float: [
    {name: 'float', velocityMultiplier: null},
    {name: 'fly', velocityMultiplier: 0.5}
  ]
}

export class AvatarAnimationPlayer {
  private avatarView: Record<string, Group> = {}
  private restPositions: Record<string, Vector3> = {}
  private currentState: AnimationEntry = IDLE_ANIMATION[0]
  private currentStepState: StepState | null = null
  private lastPlayedFrame = this.makeNullFrame()
  private currentTransition: ThreeSequence | null = null
  private currentGesture: string | null = null
  private isReset = false
  private avatarAnimationManager: AvatarAnimationManager
  private readonly avatarGroup: Group

  constructor(
    avatarAnimationManager: AvatarAnimationManager,
    avatarGroup: Group
  ) {
    this.avatarAnimationManager = avatarAnimationManager
    this.avatarGroup = avatarGroup
    this.populateAvatarViewRecursive(this.avatarGroup)
  }

  static computeTransition = (
    firstFrame: Frame,
    lastFrame: Frame,
    duration: number,
    frameRate: number
  ) => {
    const transition: ThreeSequence = {
      original: null,
      frames: [],
      frameRate,
      rootJointTag: 1,
      keyFrameIDs: []
    }
    const nbFrames = Math.floor(duration * frameRate)

    transition.frames.push(
      firstFrame,
      ...Array.from({length: nbFrames - 1}, () => ({
        joints: {},
        location: new Vector3()
      })),
      lastFrame
    )

    interpolateThreeFrames(transition.frames, 0, transition.frames.length - 1)

    return transition
  }

  animate(
    deltaSecond: number,
    state = 'idle',
    gesture: string | null = null,
    velocity = 0
  ): boolean {
    const animationList = STATE_ANIMATIONS[state] ?? IDLE_ANIMATION
    const newState = animationList[0]
    const newGesture = gesture

    // Check for gesture change, compute transition if need be
    if (newGesture !== this.currentGesture && newGesture !== null) {
      const newFrame = this.makeNullFrame()
      const newSequence =
        this.avatarAnimationManager.explicitSequences.get(newGesture)
      const prevFrameRate = this.currentStepState?.frameRate || 60

      this.currentStepState = null

      if (newSequence) {
        // Gesture found, interpolate transition
        newFrame.joints = newSequence.frames[0].joints
        newFrame.location.copy(newSequence.frames[0].location)
        this.currentGesture = newGesture

        this.currentTransition = AvatarAnimationPlayer.computeTransition(
          this.lastPlayedFrame,
          newFrame,
          transitionDuration,
          prevFrameRate
        )
      } else {
        // Gesture not found, so we return true to notify the caller of completion and move on
        this.currentTransition = null
        this.currentGesture = null
        return true
      }
    } else if (!newGesture && newState.name !== this.currentState.name) {
      // Check for state change, compute transition if need be (but only if we're not in the middle of a gesture)
      const newFrame = this.makeNullFrame()
      const newSequence = this.findBestAnimation(animationList)[0]

      if (newSequence) {
        newFrame.joints = newSequence.frames[0].joints
        newFrame.location.set(0, 0, 0)
      }

      this.currentTransition = AvatarAnimationPlayer.computeTransition(
        this.lastPlayedFrame,
        newFrame,
        transitionDuration,
        this.currentStepState?.frameRate || 60
      )
      this.currentStepState = null
    }

    if (!newGesture) {
      this.currentGesture = null
      this.currentState = newState
    }

    // If we're in a transition: keep playing it instead of the animation from current state or gesture
    if (this.currentTransition) {
      // 'step' returns 'true' on animation completion (when not looping)
      if (this.step(this.currentTransition, deltaSecond, true, false)) {
        this.currentStepState = null
        this.currentTransition = null
      }
      return false
    }

    // Play gesture (if any)
    if (this.currentGesture) {
      // 'stepExplicit' returns 'true' on gesture completion
      if (this.stepExplicit(this.currentGesture, deltaSecond)) {
        this.currentStepState = null
        this.currentGesture = null
        return true
      }

      // When returning false: we notify the caller that we're not done yet
      return false
    }

    this.stepImplicit(animationList, deltaSecond, velocity)

    return false
  }

  reset() {
    if (this.isReset) {
      return
    }
    this.isReset = true
    // Reset the state of the avatar
    for (const tag in this.avatarView) {
      const joint = this.avatarView[tag]
      joint.quaternion.identity()
      const restPos = this.restPositions[tag]
      if (restPos != null) {
        joint.position.copy(restPos)
      }
    }
  }

  makeNullFrame(): Frame {
    const frame: Frame = {joints: {}, location: new Vector3()}

    for (const entry of Object.entries(this.avatarView)) {
      frame.joints[entry[0]] = new Quaternion()
    }

    return frame
  }

  private findBestAnimation(
    animationList: readonly AnimationEntry[]
  ): [ThreeSequence | null, number | null] {
    // Iterate over each proposed animation
    for (const entry of animationList) {
      const threeSequence = this.avatarAnimationManager.implicitSequences.get(
        entry.name
      )

      if (threeSequence) {
        // If some sequence was found: return it right away
        return [threeSequence, entry.velocityMultiplier]
      }
    }

    return [null, null]
  }

  private stepImplicit(
    animationList: readonly AnimationEntry[],
    deltaSecond: number,
    velocity = 1
  ) {
    // Iterate over each proposed animation
    const [threeSequence, velocityMultiplier] =
      this.findBestAnimation(animationList)

    if (threeSequence) {
      // We found an existing sequence matching that name, we compute the step to make using velocity
      // for smoother-looking acceleration if need be.
      // Note: location from frames is not meant to be applied in implicit animations (hence the 'false')
      this.step(
        threeSequence,
        velocityMultiplier === null
          ? deltaSecond
          : deltaSecond * velocity * velocityMultiplier,
        false,
        true
      )
      return
    }

    // No match found given the provided, so we just reset the avatar pose
    this.reset()
  }

  private stepExplicit(animationName: string, frameOffset = 0): boolean {
    return this.step(
      this.avatarAnimationManager.explicitSequences.get(animationName),
      frameOffset,
      true,
      false
    )
  }

  private step(
    threeSequence: ThreeSequence,
    deltaSecond: number,
    updateLocation: boolean,
    loop: boolean
  ): boolean {
    if (!this.currentStepState) {
      this.currentStepState = {
        total: threeSequence.frames.length,
        frameRate: threeSequence.frameRate,
        current: 0
      }
    }

    // Compute the new frame ID, take looping into account
    const current =
      this.currentStepState.current +
      deltaSecond * this.currentStepState.frameRate
    this.currentStepState.current = loop
      ? current % this.currentStepState.total
      : current

    while (loop && this.currentStepState.current < 0) {
      // this ensures that we can also always loop from a negative offset
      this.currentStepState.current += this.currentStepState.total
    }
    if (loop && this.currentStepState.current >= this.currentStepState.total) {
      this.currentStepState.current = 0
    }

    if (this.currentStepState.frameRate !== threeSequence.frameRate) {
      // Scale the current cursor position based on frameRate change
      const ratio = threeSequence.frameRate / this.currentStepState.frameRate
      this.currentStepState.current *= ratio
      this.currentStepState.frameRate = threeSequence.frameRate
      this.currentStepState.total = threeSequence.frames.length
      if (
        loop &&
        this.currentStepState.current >= this.currentStepState.total
      ) {
        this.currentStepState.current %= this.currentStepState.total
      }
    }

    const {rootJointTag} = threeSequence
    const frame =
      threeSequence.frames[Math.floor(this.currentStepState.current)]

    if (frame === undefined) {
      // Frame not found, we're done with the current animation
      return true
    }

    this.isReset = false
    this.lastPlayedFrame.joints = frame.joints
    if (updateLocation) {
      this.lastPlayedFrame.location.copy(frame.location)
    } else {
      this.lastPlayedFrame.location.set(0, 0, 0)
    }

    for (const key in frame.joints) {
      const joint = this.avatarView[key]
      if (joint === undefined) {
        continue
      }
      joint.setRotationFromQuaternion(frame.joints[key])
    }

    if (updateLocation && this.avatarView[rootJointTag] !== undefined) {
      const restPos = this.restPositions[rootJointTag]
      if (restPos != null) {
        this.avatarView[rootJointTag].position.copy(restPos).add(frame.location)
      } else {
        this.avatarView[rootJointTag].position.copy(frame.location)
      }
    }

    return false
  }

  private populateAvatarViewRecursive(threeNode: Group) {
    if (threeNode.userData?.rwx?.tag) {
      const tag = threeNode.userData.rwx.tag
      this.avatarView[tag] = threeNode
      this.restPositions[tag] = threeNode.position.clone()
    }

    threeNode.children.forEach((child) => {
      if (child instanceof Group) {
        this.populateAvatarViewRecursive(child)
      }
    })
  }
}
