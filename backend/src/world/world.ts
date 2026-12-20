export interface CloudLayer {
  texture?: string
  mask?: string
  tile?: number
  speed_x?: number
  speed_z?: number
  opacity?: number
}

const defaultCloudLayer = (): CloudLayer => ({
  texture: '',
  mask: '',
  tile: 1,
  speed_x: 0,
  speed_z: 0,
  opacity: 0
})

export class World {
  id?: number
  name?: string
  welcome?: string
  path?: string
  sky?: {
    skybox?: string
    top_color?: number[]
    north_color?: number[]
    east_color?: number[]
    south_color?: number[]
    west_color?: number[]
    bottom_color?: number[]
    clouds?: {
      layer1?: CloudLayer
      layer2?: CloudLayer
      layer3?: CloudLayer
    }
  }
  entry?: string
  gravity?: number
  light?: {
    fog?: {
      color?: number[]
      enabled?: boolean
      min?: number
      max?: number
    }
    dir_color?: number[]
    amb_color?: number[]
    dir?: {x?: number; y?: number; z?: number}
  }
  terrain?: {
    enabled?: boolean
    ambient?: number
    diffuse?: number
    offset?: number
  }
  water?: {
    texture_top?: string
    opacity?: number
    color?: number[]
    offset?: number
    wave_move?: number
    surface_move?: number
    texture_bottom?: string
    speed?: number
    enabled?: boolean
    under_view?: number
    sound_enter?: string
    sound_exit?: string
  }

  constructor(params: World = {}) {
    this.entry = '0N 0W'
    this.gravity = 1
    this.light = {
      fog: {
        color: [0, 0, 127],
        enabled: false,
        min: 0,
        max: 120
      },
      dir_color: [255, 255, 255],
      amb_color: [255, 255, 255],
      dir: {x: -0.8, y: -0.5, z: -0.2}
    }
    this.sky = {
      skybox: '',
      top_color: [0, 0, 0],
      north_color: [0, 0, 0],
      east_color: [0, 0, 0],
      south_color: [0, 0, 0],
      west_color: [0, 0, 0],
      bottom_color: [0, 0, 0]
    }
    this.terrain = {
      enabled: false,
      ambient: 0.2,
      diffuse: 1,
      offset: 0
    }
    this.water = {
      texture_top: '',
      opacity: 180,
      color: [0, 0, 255],
      offset: -1,
      wave_move: 0,
      surface_move: 0,
      texture_bottom: '',
      speed: 1,
      enabled: false,
      under_view: 120,
      sound_enter: '',
      sound_exit: ''
    }
    Object.assign(this, params, {
      light: Object.assign(this.light, params.light),
      sky: Object.assign(this.sky, params.sky, {
        clouds: {
          layer1: Object.assign(
            defaultCloudLayer(),
            params.sky?.clouds?.layer1
          ),
          layer2: Object.assign(
            defaultCloudLayer(),
            params.sky?.clouds?.layer2
          ),
          layer3: Object.assign(defaultCloudLayer(), params.sky?.clouds?.layer3)
        }
      }),
      terrain: Object.assign(this.terrain, params.terrain),
      water: Object.assign(this.water, params.water)
    })
  }
}
