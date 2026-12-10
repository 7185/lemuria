import type {CstNode, IParserConfig, ITokenConfig, TokenType} from 'chevrotain'
import {createToken, CstParser, Lexer} from 'chevrotain'

const NUMBER_RE = /^[+-]?([0-9]*[.])?[0-9]+$/

// Tokens
export const allTokens: TokenType[] = []

const addToken = (tokenConfig: ITokenConfig) => {
  const token = createToken(tokenConfig)
  allTokens.unshift(token)
  return token
}

// The order of TokenTypes in the lexer definition is important
// They are in fact sorted in the opposite order to their declaration

// Special category token, created to handle keywords inside identifiers
const Resource = addToken({
  name: 'Resource',
  pattern: Lexer.NA
})

// The Identifier isn't directly used (just like Whitespace)
addToken({
  name: 'Identifier',
  // eslint-disable-next-line no-control-regex
  pattern: /[\u0000-\u001F\u0021-\u002B\u002D-\u003A\u003C-\uFFFF]+/,
  categories: [Resource]
})

const addKeyword = (name: string, keyword: string) =>
  addToken({
    name,
    pattern: new RegExp(`${keyword}(?![^\\s,;=])`, 'i'),
    categories: [Resource]
  })

const Enabled = addKeyword('Enabled', '(?:on|true|yes)')
const Disabled = addKeyword('Disabled', '(?:off|false|no)')
const Reset = addKeyword('Reset', '(?:no)?reset')
const Loop = addKeyword('Loop', '(?:no)?loop')
const Sync = addKeyword('Sync', '(?:no)?sync')
const Sign = addKeyword('Sign', 'sign')
const Color = addKeyword('Color', 'color')
const Bcolor = addKeyword('Bcolor', 'bcolor')
const Name = addKeyword('Name', 'name')
const Mask = addKeyword('Mask', 'mask')
const Nomask = addKeyword('Nomask', 'nomask')
const Light = addKeyword('Light', 'light')
const Corona = addKeyword('Corona', 'corona')
const Noise = addKeyword('Noise', 'noise')
const Sound = addKeyword('Sound', 'sound')
const Radius = addKeyword('Radius', 'radius')
const Size = addKeyword('Size', 'size')
const Tag = addKeyword('Tag', 'tag')
const Url = addKeyword('Url', 'url')
const Time = addKeyword('Time', 'time')
const Wait = addKeyword('Wait', 'wait')
const Update = addKeyword('Update', 'update')
const Type = addKeyword('Type', 'type')
const Brightness = addKeyword('Brightness', 'brightness')
const Fx = addKeyword('Fx', 'fx')
const Angle = addKeyword('Angle', 'angle')
const Animate = addKeyword('Animate', 'animate')
const Astart = addKeyword('Astart', 'astart')
const Astop = addKeyword('Astop', 'astop')
const Pitch = addKeyword('Pitch', 'pitch')
const Examine = addKeyword('Examine', 'examine')
const Media = addKeyword('Media', 'media')
const Move = addKeyword('Move', 'move')
const Picture = addKeyword('Picture', 'picture')
const Rotate = addKeyword('Rotate', 'rotate')
const Solid = addKeyword('Solid', 'solid')
const Visible = addKeyword('Visible', 'visible')
const Teleport = addKeyword('Teleport', 'teleport')
const Warp = addKeyword('Warp', 'warp')
const Texture = addKeyword('Texture', 'texture')
const Adone = addKeyword('Adone', 'adone')
const Bump = addKeyword('Bump', 'bump')
const Activate = addKeyword('Activate', 'activate')
const Create = addKeyword('Create', 'create')
const Equals = addToken({
  name: 'Equals',
  pattern: /=/,
  categories: [Resource]
})
addToken({
  name: 'QuotedString',
  pattern: /"[^"]*"?/,
  categories: [Resource]
})
const Comma = addToken({name: 'Comma', pattern: /,/})
addToken({
  name: 'Whitespace',
  pattern: /\s+/,
  group: Lexer.SKIPPED
})

export class ActionParser extends CstParser {
  cmdCache?: {ALT: () => CstNode}[]
  constructor(config?: IParserConfig) {
    super(allTokens, config)
    this.performSelfAnalysis()
  }

  // Commands

  animateCommand = this.RULE('animateCommand', () => {
    this.CONSUME(Animate)
    this.OPTION(() => this.SUBRULE(this.tagParameter))
    this.OPTION1(() => {
      this.OR([
        {ALT: () => this.CONSUME(Nomask)},
        {ALT: () => this.CONSUME(Mask)}
      ])
    })
    this.AT_LEAST_ONE(() => {
      this.CONSUME(Resource)
    })
  })

  astartCommand = this.RULE('astartCommand', () => {
    this.CONSUME(Astart)
    this.OPTION(() => this.CONSUME(Resource))
    this.OPTION1(() => this.SUBRULE(this.boolean))
  })

  astopCommand = this.RULE('astopCommand', () => {
    this.CONSUME(Astop)
    this.OPTION(() => this.CONSUME(Resource))
  })

  colorCommand = this.RULE('colorCommand', () => {
    this.CONSUME(Color)
    this.CONSUME(Resource)
    this.OPTION(() => this.SUBRULE(this.nameParameter))
  })

  coronaCommand = this.RULE('coronaCommand', () => {
    this.CONSUME(Corona)
    this.CONSUME(Resource)
    this.OPTION(() => this.SUBRULE(this.coronaArgs))
  })

  examineCommand = this.RULE('examineCommand', () => {
    this.CONSUME(Examine)
  })

  lightCommand = this.RULE('lightCommand', () => {
    this.CONSUME(Light)
    this.OPTION(() => this.SUBRULE(this.lightArgs))
  })

  mediaCommand = this.RULE('mediaCommand', () => {
    this.CONSUME(Media)
    this.CONSUME(Resource)
    this.OPTION(() => this.SUBRULE(this.mediaArgs))
  })

  moveCommand = this.RULE('moveCommand', () => {
    this.CONSUME(Move)
    this.AT_LEAST_ONE({
      GATE: () => NUMBER_RE.test(this.LA(1).image),
      DEF: () => this.CONSUME(Resource)
    })
    this.OPTION(() => this.SUBRULE(this.moveArgs))
  })

  nameCommand = this.RULE('nameCommand', () => {
    this.CONSUME(Name)
    this.CONSUME(Resource)
  })

  noiseCommand = this.RULE('noiseCommand', () => {
    this.CONSUME(Noise)
    this.CONSUME(Resource)
  })

  rotateCommand = this.RULE('rotateCommand', () => {
    this.CONSUME(Rotate)
    this.AT_LEAST_ONE({
      GATE: () => NUMBER_RE.test(this.LA(1).image),
      DEF: () => this.CONSUME(Resource)
    })
    this.OPTION(() => this.SUBRULE(this.moveArgs))
  })

  signCommand = this.RULE('signCommand', () => {
    this.CONSUME(Sign)
    this.MANY({
      GATE: () => {
        const nextType = this.LA(1).tokenType
        return !(
          (nextType === Name || nextType === Color || nextType === Bcolor) &&
          this.LA(2).tokenType === Equals
        )
      },
      DEF: () => this.CONSUME(Resource)
    })
    this.OPTION1(() => this.SUBRULE(this.signArgs))
  })

  solidCommand = this.RULE('solidCommand', () => {
    this.CONSUME(Solid)
    this.OPTION({
      GATE: () => {
        const t = this.LA(2).tokenType
        return t === Enabled || t === Disabled
      },
      DEF: () => this.CONSUME(Resource)
    })
    this.SUBRULE(this.boolean)
  })

  soundCommand = this.RULE('soundCommand', () => {
    this.CONSUME(Sound)
    this.CONSUME(Resource)
    this.OPTION(() => this.SUBRULE(this.nameParameter))
  })

  pictureCommand = this.RULE('pictureCommand', () => {
    this.CONSUME(Picture)
    this.CONSUME(Resource)
    this.OPTION(() => this.SUBRULE(this.pictureArgs))
  })

  teleportCommand = this.RULE('teleportCommand', () => {
    this.CONSUME(Teleport)
    this.AT_LEAST_ONE(() => {
      this.CONSUME(Resource)
    })
  })

  textureCommand = this.RULE('textureCommand', () => {
    this.CONSUME(Texture)
    this.CONSUME(Resource)
    this.OPTION(() => this.SUBRULE(this.textureArgs))
  })

  urlCommand = this.RULE('urlCommand', () => {
    this.CONSUME(Url)
    this.CONSUME(Resource)
  })

  visibleCommand = this.RULE('visibleCommand', () => {
    this.CONSUME(Visible)
    this.OPTION({
      GATE: () => {
        const t = this.LA(2).tokenType
        return t === Enabled || t === Disabled
      },
      DEF: () => this.CONSUME(Resource)
    })
    this.SUBRULE(this.boolean)
  })

  warpCommand = this.RULE('warpCommand', () => {
    this.CONSUME(Warp)
    this.AT_LEAST_ONE(() => {
      this.CONSUME(Resource)
    })
  })

  // Parameters

  angleParameter = this.RULE('angleParameter', () => {
    this.CONSUME(Angle)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  bcolorParameter = this.RULE('bcolorParameter', () => {
    this.CONSUME(Bcolor)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  brightnessParameter = this.RULE('brightnessParameter', () => {
    this.CONSUME(Brightness)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  colorParameter = this.RULE('colorParameter', () => {
    this.CONSUME(Color)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  fxParameter = this.RULE('fxParameter', () => {
    this.CONSUME(Fx)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  maskParameter = this.RULE('maskParameter', () => {
    this.CONSUME(Mask)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  nameParameter = this.RULE('nameParameter', () => {
    this.CONSUME(Name)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  pitchParameter = this.RULE('pitchParameter', () => {
    this.CONSUME(Pitch)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  radiusParameter = this.RULE('radiusParameter', () => {
    this.CONSUME(Radius)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  sizeParameter = this.RULE('sizeParameter', () => {
    this.CONSUME(Size)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  tagParameter = this.RULE('tagParameter', () => {
    this.CONSUME(Tag)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  timeParameter = this.RULE('timeParameter', () => {
    this.CONSUME(Time)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  typeParameter = this.RULE('typeParameter', () => {
    this.CONSUME(Type)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  updateParameter = this.RULE('updateParameter', () => {
    this.CONSUME(Update)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  waitParameter = this.RULE('waitParameter', () => {
    this.CONSUME(Wait)
    this.CONSUME(Equals)
    this.CONSUME(Resource)
  })

  // Command args

  coronaArgs = this.RULE('coronaArgs', () => {
    this.MANY(() => {
      this.OR([
        {ALT: () => this.SUBRULE(this.maskParameter)},
        {ALT: () => this.SUBRULE(this.nameParameter)},
        {ALT: () => this.SUBRULE(this.sizeParameter)}
      ])
    })
  })

  lightArgs = this.RULE('lightArgs', () => {
    this.MANY(() => {
      this.OR([
        {ALT: () => this.SUBRULE(this.angleParameter)},
        {ALT: () => this.SUBRULE(this.brightnessParameter)},
        {ALT: () => this.SUBRULE(this.colorParameter)},
        {ALT: () => this.SUBRULE(this.fxParameter)},
        {ALT: () => this.SUBRULE(this.nameParameter)},
        {ALT: () => this.SUBRULE(this.pitchParameter)},
        {ALT: () => this.SUBRULE(this.radiusParameter)},
        {ALT: () => this.SUBRULE(this.timeParameter)},
        {ALT: () => this.SUBRULE(this.typeParameter)}
      ])
    })
  })

  mediaArgs = this.RULE('mediaArgs', () => {
    this.MANY(() => {
      this.OR([
        {ALT: () => this.SUBRULE(this.radiusParameter)},
        {ALT: () => this.SUBRULE(this.nameParameter)}
      ])
    })
  })

  moveArgs = this.RULE('moveArgs', () => {
    this.MANY(() => {
      this.OR([
        {ALT: () => this.SUBRULE(this.timeParameter)},
        {ALT: () => this.SUBRULE(this.waitParameter)},
        {ALT: () => this.SUBRULE(this.nameParameter)},
        {ALT: () => this.CONSUME(Loop)},
        {ALT: () => this.CONSUME(Reset)},
        {ALT: () => this.CONSUME(Sync)}
      ])
    })
  })

  pictureArgs = this.RULE('pictureArgs', () => {
    this.MANY(() =>
      this.OR([
        {ALT: () => this.SUBRULE(this.nameParameter)},
        {ALT: () => this.SUBRULE(this.updateParameter)}
      ])
    )
  })

  signArgs = this.RULE('signArgs', () => {
    this.MANY(() => {
      this.OR([
        {ALT: () => this.SUBRULE(this.colorParameter)},
        {ALT: () => this.SUBRULE(this.bcolorParameter)},
        {ALT: () => this.SUBRULE(this.nameParameter)}
      ])
    })
  })

  textureArgs = this.RULE('textureArgs', () => {
    this.MANY(() => {
      this.OR([
        {ALT: () => this.SUBRULE(this.maskParameter)},
        {ALT: () => this.SUBRULE(this.nameParameter)},
        {ALT: () => this.SUBRULE(this.tagParameter)}
      ])
    })
  })

  // Generic rules

  boolean = this.RULE('boolean', () => {
    this.OR([
      {ALT: () => this.CONSUME(Enabled)},
      {ALT: () => this.CONSUME(Disabled)}
    ])
  })

  command = this.RULE('command', () => {
    this.OR(
      this.cmdCache ||
        (this.cmdCache = [
          {ALT: () => this.SUBRULE(this.animateCommand)},
          {ALT: () => this.SUBRULE(this.astartCommand)},
          {ALT: () => this.SUBRULE(this.astopCommand)},
          {ALT: () => this.SUBRULE(this.colorCommand)},
          {ALT: () => this.SUBRULE(this.coronaCommand)},
          {ALT: () => this.SUBRULE(this.examineCommand)},
          {ALT: () => this.SUBRULE(this.lightCommand)},
          {ALT: () => this.SUBRULE(this.mediaCommand)},
          {ALT: () => this.SUBRULE(this.moveCommand)},
          {ALT: () => this.SUBRULE(this.nameCommand)},
          {ALT: () => this.SUBRULE(this.noiseCommand)},
          {ALT: () => this.SUBRULE(this.pictureCommand)},
          {ALT: () => this.SUBRULE(this.rotateCommand)},
          {ALT: () => this.SUBRULE(this.signCommand)},
          {ALT: () => this.SUBRULE(this.solidCommand)},
          {ALT: () => this.SUBRULE(this.soundCommand)},
          {ALT: () => this.SUBRULE(this.teleportCommand)},
          {ALT: () => this.SUBRULE(this.textureCommand)},
          {ALT: () => this.SUBRULE(this.urlCommand)},
          {ALT: () => this.SUBRULE(this.visibleCommand)},
          {ALT: () => this.SUBRULE(this.warpCommand)}
        ])
    )
  })

  trigger = this.RULE('trigger', () => {
    this.OR([
      {ALT: () => this.CONSUME(Create)},
      {ALT: () => this.CONSUME(Activate)},
      {ALT: () => this.CONSUME(Bump)},
      {ALT: () => this.CONSUME(Adone)}
    ])
  })

  action = this.RULE('action', () => {
    this.SUBRULE(this.trigger)
    this.SUBRULE(this.command)
    this.MANY(() => {
      this.CONSUME(Comma)
      this.SUBRULE1(this.command)
    })
    // Optional trailing commas
    this.OPTION(() => this.MANY1(() => this.CONSUME1(Comma)))
  })
}
