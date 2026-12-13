import type {CstNode, IToken} from 'chevrotain'
import {Lexer} from 'chevrotain'
import type {
  ActionCtx,
  ActionTrigger,
  AngleParameterCtx,
  AnimateCommandCtx,
  AstartCommandCtx,
  AstopCommandCtx,
  BcolorParameterCtx,
  BooleanCtx,
  BrightnessParameterCtx,
  ColorCommandCtx,
  ColorParameterCtx,
  CommandCtx,
  CoronaArgsCtx,
  CoronaCommandCtx,
  FxParameterCtx,
  LightArgsCtx,
  LightCommandCtx,
  MaskParameterCtx,
  MediaArgsCtx,
  MediaCommandCtx,
  MoveArgsCtx,
  MoveCommandCtx,
  NameCommandCtx,
  NameParameterCtx,
  NoiseCommandCtx,
  ParsedActionCommand,
  ParsedActions,
  PictureArgsCtx,
  PictureCommandCtx,
  PitchParameterCtx,
  RadiusParameterCtx,
  RotateCommandCtx,
  SignArgsCtx,
  SignCommandCtx,
  SizeParameterCtx,
  SolidCommandCtx,
  SoundCommandCtx,
  TagParameterCtx,
  TeleportCommandCtx,
  TextureArgsCtx,
  TextureCommandCtx,
  TimeParameterCtx,
  TriggerCtx,
  TypeParameterCtx,
  UpdateParameterCtx,
  UrlCommandCtx,
  VisibleCommandCtx,
  WaitParameterCtx,
  WarpCommandCtx
} from './action.types.ts'
import {ActionParser, allTokens} from './action.parser.ts'
import {
  colorStringToRGB,
  parseNumberParam,
  splitActions,
  visitCoords
} from './action.utils.ts'

const parserInstance = new ActionParser()
const BaseActionVisitor = parserInstance.getBaseCstVisitorConstructor()

function parseVec3(tokens: IToken[]) {
  if (tokens.length === 1) {
    return {x: 0, y: parseFloat(tokens[0].image), z: 0}
  }
  return {
    x: parseFloat(tokens[0].image),
    y: parseFloat(tokens[1].image),
    z: tokens.length === 3 ? parseFloat(tokens[2].image) : 0
  }
}

class ActionVisitor extends BaseActionVisitor {
  constructor() {
    super()
    this.validateVisitor()
  }

  // Commands

  animateCommand(ctx: AnimateCommandCtx) {
    const res = {
      commandType: 'animate',
      mask: ctx.Mask != null
    }
    if (ctx.tagParameter) {
      Object.assign(res, this.visit(ctx.tagParameter))
    }
    const params = ctx.Resource.map((identToken) => identToken.image)
    if (params.length < 5) {
      return {}
    }
    Object.assign(res, {
      targetName: params.shift(),
      animation: params.shift()
    })
    if (params.some((value) => !/^[0-9]+$/.test(value))) {
      return {}
    }
    Object.assign(res, {
      imageCount: parseInt(params.shift() as string),
      frameCount: parseInt(params.shift() as string),
      frameDelay: parseInt(params.shift() as string),
      frameList: params.map((f: string) => parseInt(f))
    })
    return res
  }

  astartCommand(ctx: AstartCommandCtx) {
    return {
      commandType: 'astart',
      ...(ctx.Resource != null && {targetName: ctx.Resource[0].image}),
      ...(ctx.boolean != null && {loop: this.visit(ctx.boolean)})
    }
  }

  astopCommand(ctx: AstopCommandCtx) {
    return {
      commandType: 'astop',
      ...(ctx.Resource != null && {targetName: ctx.Resource[0].image})
    }
  }

  colorCommand(ctx: ColorCommandCtx) {
    const color = colorStringToRGB(ctx.Resource[0].image)
    if (color == null) {
      return null
    }
    return {
      commandType: 'color',
      color,
      ...(ctx.nameParameter != null && {
        targetName: (ctx.nameParameter[0].children.Resource[0] as IToken).image
      })
    }
  }

  coronaCommand(ctx: CoronaCommandCtx) {
    const res = {commandType: 'corona', resource: ctx.Resource[0].image}
    this.applyArgs(res, ctx.coronaArgs)
    return res
  }

  examineCommand() {
    return {commandType: 'examine'}
  }

  lightCommand(ctx: LightCommandCtx) {
    const res = {commandType: 'light'}
    this.applyArgs(res, ctx.lightArgs)
    return res
  }

  mediaCommand(ctx: MediaCommandCtx) {
    const res = {commandType: 'media', url: ctx.Resource[0].image}
    this.applyArgs(res, ctx.mediaArgs)
    return res
  }

  moveCommand(ctx: MoveCommandCtx) {
    const res = {commandType: 'move', distance: parseVec3(ctx.Resource)}
    this.applyArgs(res, ctx.moveArgs)
    return res
  }

  nameCommand(ctx: NameCommandCtx) {
    return {commandType: 'name', targetName: ctx.Resource[0].image}
  }

  noiseCommand(ctx: NoiseCommandCtx) {
    return {commandType: 'noise', resource: ctx.Resource[0].image}
  }

  pictureCommand(ctx: PictureCommandCtx) {
    const res = {commandType: 'picture', resource: ctx.Resource[0].image}
    this.applyArgs(res, ctx.pictureArgs)
    return res
  }

  rotateCommand(ctx: RotateCommandCtx) {
    const res = {commandType: 'rotate', speed: parseVec3(ctx.Resource)}
    this.applyArgs(res, ctx.moveArgs)
    return res
  }

  signCommand(ctx: SignCommandCtx) {
    const res = {commandType: 'sign'}
    this.applyArgs(res, ctx.signArgs)
    if (ctx.Resource == null) {
      return res
    }
    const resource = ctx.Resource.map((identToken) => identToken.image)
    if (resource.length > 1 && !resource[0].startsWith('"')) {
      // invalid sign
      return {}
    }
    Object.assign(res, {text: resource.join(' ').replace(/(^"|"$)/g, '')})
    return res
  }

  solidCommand(ctx: SolidCommandCtx) {
    return this.booleanTargetCommand('solid', ctx)
  }

  soundCommand(ctx: SoundCommandCtx) {
    const res = {commandType: 'sound', resource: ctx.Resource[0].image}
    if (ctx.nameParameter != null) {
      Object.assign(res, this.visit(ctx.nameParameter))
    }
    return res
  }

  teleportCommand(ctx: TeleportCommandCtx) {
    const res = {commandType: 'teleport'}
    const resource = ctx.Resource.map((identToken: IToken) => identToken.image)
    const worldName = resource[0]
    let [, coordA, coordB, coordC, coordD] = resource

    if (/^[0-9-+]/.test(worldName)) {
      // Relative teleport
      coordD = coordC
      coordC = coordB
      coordB = coordA
      coordA = worldName
    } else {
      Object.assign(res, {worldName})
      if (coordA == null) {
        // World name only
        return res
      }
    }
    visitCoords(res, coordA, coordB, coordC, coordD)

    return res
  }

  textureCommand(ctx: TextureCommandCtx) {
    const res = {commandType: 'texture', texture: ctx.Resource[0].image}
    this.applyArgs(res, ctx.textureArgs)
    return res
  }

  urlCommand(ctx: UrlCommandCtx) {
    return {commandType: 'url', resource: ctx.Resource[0].image}
  }

  visibleCommand(ctx: VisibleCommandCtx) {
    return this.booleanTargetCommand('visible', ctx)
  }

  warpCommand(ctx: WarpCommandCtx) {
    if (ctx.Resource == null || ctx.Resource.length < 2) {
      return null
    }

    const res = {
      commandType: 'warp'
    }
    const [coordA, coordB, coordC, coordD] = ctx.Resource.map(
      (identToken: IToken) => identToken.image
    )
    visitCoords(res, coordA, coordB, coordC, coordD)

    return res
  }

  // Parameters

  angleParameter(ctx: AngleParameterCtx) {
    return parseNumberParam(
      ctx.Angle[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  bcolorParameter(ctx: BcolorParameterCtx) {
    const paramName = ctx.Bcolor[0].image.toLowerCase()
    const paramValue = ctx.Resource[0].image
    return {[paramName]: colorStringToRGB(paramValue)}
  }

  brightnessParameter(ctx: BrightnessParameterCtx) {
    return parseNumberParam(
      ctx.Brightness[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  colorParameter(ctx: ColorParameterCtx) {
    const paramName = ctx.Color[0].image.toLowerCase()
    const paramValue = ctx.Resource[0].image
    return {[paramName]: colorStringToRGB(paramValue)}
  }

  fxParameter(ctx: FxParameterCtx) {
    const paramName = ctx.Fx[0].image.toLowerCase()
    const paramValue = ctx.Resource[0].image
    return {[paramName]: paramValue}
  }

  maskParameter(ctx: MaskParameterCtx) {
    const paramName = ctx.Mask[0].image.toLowerCase()
    const paramValue = ctx.Resource[0].image
    return {[paramName]: paramValue}
  }

  nameParameter(ctx: NameParameterCtx) {
    const paramValue = ctx.Resource[0].image
    return {targetName: paramValue}
  }

  pitchParameter(ctx: PitchParameterCtx) {
    return parseNumberParam(
      ctx.Pitch[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  radiusParameter(ctx: RadiusParameterCtx) {
    return parseNumberParam(
      ctx.Radius[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  sizeParameter(ctx: SizeParameterCtx) {
    return parseNumberParam(
      ctx.Size[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  tagParameter(ctx: TagParameterCtx) {
    const paramName = ctx.Tag[0].image.toLowerCase()
    const paramValue = ctx.Resource[0].image
    return {[paramName]: paramValue}
  }

  timeParameter(ctx: TimeParameterCtx) {
    return parseNumberParam(
      ctx.Time[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  typeParameter(ctx: TypeParameterCtx) {
    const paramName = ctx.Type[0].image.toLowerCase()
    const paramValue = ctx.Resource[0].image
    return {[paramName]: paramValue}
  }

  updateParameter(ctx: UpdateParameterCtx) {
    return parseNumberParam(
      ctx.Update[0].image.toLowerCase(),
      ctx.Resource[0].image,
      parseInt
    )
  }

  waitParameter(ctx: WaitParameterCtx) {
    return parseNumberParam(
      ctx.Wait[0].image.toLowerCase(),
      ctx.Resource[0].image
    )
  }

  // Command args

  coronaArgs(ctx: CoronaArgsCtx) {
    return this.visitParams(ctx)
  }

  lightArgs(ctx: LightArgsCtx) {
    return this.visitParams(ctx)
  }

  mediaArgs(ctx: MediaArgsCtx) {
    return this.visitParams(ctx)
  }

  moveArgs(ctx: MoveArgsCtx) {
    const args: object[] = []
    if (ctx.timeParameter) args.push(this.visit(ctx.timeParameter))
    if (ctx.waitParameter) args.push(this.visit(ctx.waitParameter))
    if (ctx.nameParameter) args.push(this.visit(ctx.nameParameter))
    if (ctx.Loop) {
      args.push({loop: !ctx.Loop[0].image.toLowerCase().startsWith('no')})
    }
    if (ctx.Reset) {
      args.push({reset: !ctx.Reset[0].image.toLowerCase().startsWith('no')})
    }
    if (ctx.Sync) {
      args.push({sync: !ctx.Sync[0].image.toLowerCase().startsWith('no')})
    }
    return args
  }

  pictureArgs(ctx: PictureArgsCtx) {
    return this.visitParams(ctx)
  }

  signArgs(ctx: SignArgsCtx) {
    return this.visitParams(ctx)
  }

  textureArgs(ctx: TextureArgsCtx) {
    return this.visitParams(ctx)
  }

  private applyArgs(res: object, argNodes?: CstNode[]) {
    if (argNodes) {
      Object.assign(res, ...this.visit(argNodes[0]))
    }
  }

  private booleanTargetCommand(
    commandType: 'solid' | 'visible',
    ctx: SolidCommandCtx | VisibleCommandCtx
  ) {
    return {
      commandType,
      value: this.visit(ctx.boolean),
      ...(ctx.Resource != null && {targetName: ctx.Resource[0].image})
    }
  }

  private visitParams(ctx: object): object[] {
    return (Object.values(ctx) as CstNode[][]).map((nodes) => this.visit(nodes))
  }

  // Generic visitors

  boolean(ctx: BooleanCtx) {
    return !!ctx.Enabled
  }

  command(ctx: CommandCtx) {
    return this.visit((Object.values(ctx) as CstNode[][])[0])
  }

  trigger(ctx: TriggerCtx): ActionTrigger {
    return (
      ctx.Create ||
      ctx.Activate ||
      ctx.Bump ||
      ctx.Adone
    )[0].image.toLowerCase() as ActionTrigger
  }

  action(ctx: ActionCtx): ParsedActions {
    const type = this.visit(ctx.trigger) as ActionTrigger
    const commands = ctx.command.map((command) => this.visit(command))
    const result: ParsedActions = {}

    // Filter out duplicate commands of the same type, keeping only the last one
    const commandMap = new Map<string, ParsedActionCommand>()
    for (const command of commands) {
      if (command != null && Object.keys(command).length) {
        // If targetName or tag is present, duplicate commands are allowed
        // (except for the name command)
        let key = command.commandType
        if (key !== 'name' && command.targetName != null) {
          key += `:${command.targetName}`
        }
        if (command.tag != null) {
          key += `#${command.tag}`
        }
        commandMap.set(key, command)
      }
    }
    if (commandMap.size) {
      result[type] = Array.from(commandMap.values())
    }

    return result
  }
}

/**
 * Actual class to use in the client
 * Should be instanciated only once
 */
export class Action {
  private readonly parser: ActionParser
  private readonly visitor: ActionVisitor
  private readonly lexer: Lexer

  constructor() {
    this.parser = new ActionParser()
    this.visitor = new ActionVisitor()
    this.lexer = new Lexer(allTokens, {
      ensureOptimizations: true,
      skipValidations: false
    })
  }

  parse(inputText: string): ParsedActions {
    const finalResult: ParsedActions = {}
    if (!inputText) return finalResult

    const rawActions = splitActions(inputText)

    for (const raw of rawActions) {
      const trimmed = raw.trim()
      if (!trimmed) continue

      const lexResult = this.lexer.tokenize(trimmed)
      this.parser.input = lexResult.tokens

      const cst = this.parser.action()

      // Keep action if no error is found
      if (this.parser.errors.length === 0 && cst) {
        const actionResult = this.visitor.visit(cst) as ParsedActions

        // Merge actions but keep only the first one on duplicates of the same type
        for (const key of Object.keys(actionResult) as ActionTrigger[]) {
          if (key && !finalResult[key]) {
            finalResult[key] = actionResult[key]
          }
        }
      }
    }

    return finalResult
  }

  debug(inputText: string): string {
    if (!inputText) return 'OK'

    const rawActions = splitActions(inputText)

    for (const raw of rawActions) {
      const trimmed = raw.trim()
      if (!trimmed) continue

      const lexResult = this.lexer.tokenize(trimmed)
      this.parser.input = lexResult.tokens

      this.parser.action()

      if (this.parser.errors.length > 0) {
        return this.parser.errors[0].message
      }
    }

    return 'OK'
  }
}
