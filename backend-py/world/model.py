#!/usr/bin/env python
"""World module"""

from quart import json
from db import db, db_required
from user.model import get_world_user_counts

DEFAULT_CLOUD = {
    "texture": "", "mask": "", "tile": 1,
    "speed_x": 0, "speed_z": 0, "opacity": 0
}


def decode_terrain_page(elevs):
    """Decode elevation rows into a sparse cell -> [texture, height] map"""
    page = {}
    for elev in elevs:
        width = elev['radius'] * 2
        textures = [int(n) for n in (elev['textures'] or '').split(' ') if n]
        heights = [int(n) for n in (elev['heights'] or '').split(' ') if n]
        if not textures or not heights:
            continue
        for i in range(width):
            row = i * 128
            for j in range(width):
                index = width * i + j
                texture = textures[index] if index < len(textures) else textures[0]
                height = heights[index] if index < len(heights) else heights[0]
                if texture == height == 0:
                    continue
                cell = row + j + elev['node_x'] + elev['node_z'] * 128
                page[cell] = [texture, height]
    return page


class World:
    """World class"""
    def __init__(self, world_id):
        self.world_id = world_id
        self._resolved = False
        self._name = None
        self._welcome = None
        self._path = None
        self._entry = '0N 0W'
        self._gravity = 1
        self._light = {
            "fog": {
                "color": [0, 0, 127],
                "enabled": False,
                "min": 0, "max": 120
            },
            "dir_color": [255, 255, 255],
            "amb_color": [255, 255, 255],
            "dir": {"x": -.8, "y": -.5, "z":-.2}
        }
        self._sky = {
            "skybox": "",
            "top_color": [0, 0, 0], "north_color": [0, 0, 0], "east_color": [0, 0, 0],
            "south_color": [0, 0, 0], "west_color": [0, 0, 0], "bottom_color": [0, 0, 0],
            "clouds": {
                "layer1": dict(DEFAULT_CLOUD),
                "layer2": dict(DEFAULT_CLOUD),
                "layer3": dict(DEFAULT_CLOUD)
            }
        }
        self._terrain = {
            "enabled": False,
            "ambient": 0.2,
            "diffuse": 1,
            "offset": 0
        }
        self._water = {
            "texture_top": "",
            "opacity": 180,
            "color": [0, 0, 255],
            "offset": -1,
            "wave_move": 0,
            "surface_move": 0,
            "texture_bottom": "",
            "speed": 1,
            "enabled": False,
            "under_view": 120,
            "sound_enter": "",
            "sound_exit": ""
        }

    @db_required
    async def _resolve(self):
        if self._resolved:
            return

        world = await db.fetchone(
            'SELECT id, name, data FROM world WHERE id = ? LIMIT 1',
            (self.world_id,)
        )
        if world is not None and world['data'] is not None:
            world_data = json.loads(world['data'])
            self._name = world['name']
            self._welcome = world_data.get('welcome', self._welcome)
            self._path = world_data.get('path', self._path)
            self._entry = world_data.get('entry', self._entry)
            self._gravity = world_data.get('gravity', self._gravity)
            self._light.update(world_data.get('light', {}))
            sky_data = world_data.get('sky', {})
            clouds_data = sky_data.get('clouds', {})
            self._sky.update({k: v for k, v in sky_data.items() if k != 'clouds'})
            for layer in ('layer1', 'layer2', 'layer3'):
                self._sky['clouds'][layer].update(clouds_data.get(layer, {}))
            self._terrain.update(world_data.get('terrain', {}))
            self._water.update(world_data.get('water', {}))

            self._resolved = True


    async def to_dict(self):
        await self._resolve()
        return {
            'id': self.world_id,
            'name': self._name,
            'welcome': self._welcome,
            'path': self._path,
            'entry': self._entry,
            'gravity': self._gravity,
            'light': self._light,
            'sky': self._sky,
            'terrain': self._terrain,
            'water': self._water
        }

    @db_required
    async def props(self, min_x = None, max_x = None, min_z = None, max_z = None):
        # Having a 'None' value on one of those coordinate criteria means no bound will be
        # applied when querying all objects
        conditions = ['wid = ?']
        params = [self.world_id]

        if min_x is not None:
            conditions.append('x >= ?')
            params.append(min_x)
        if max_x is not None:
            conditions.append('x < ?')
            params.append(max_x)
        if min_z is not None:
            conditions.append('z >= ?')
            params.append(min_z)
        if max_z is not None:
            conditions.append('z < ?')
            params.append(max_z)

        query = (
            'SELECT id, date, name, x, y, z, pi, ya, ro, desc, act '
            f"FROM prop WHERE {' AND '.join(conditions)}"
        )
        rows = await db.fetchall(query, tuple(params))
        props = [
            [
                row['id'], row['date'], row['name'], row['x'], row['y'], row['z'],
                row['pi'], row['ya'], row['ro'], row['desc'], row['act']
            ]
            for row in rows
        ]

        return {'entries': props}

    @classmethod
    @db_required
    async def get_list(cls):
        worlds = await db.fetchall('SELECT id, name FROM world')
        counts = get_world_user_counts()
        return [
            {
                'id': world['id'],
                'name': world['name'],
                'users': counts[world['id']]
            }
            for world in worlds
        ]

    @db_required
    async def get_terrain_page(self, page_x, page_z):
        elevs = await db.fetchall(
            'SELECT node_x, node_z, radius, textures, heights FROM elev '
            'WHERE wid = ? AND page_x = ? AND page_z = ?',
            (self.world_id, page_x, page_z)
        )
        return decode_terrain_page(elevs)
