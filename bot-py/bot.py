#!/usr/bin/env python
"""Bot module"""

import asyncio
import inspect
import json
import httpx
import websockets

AUTH_COOKIE = 'lemuria_token_access'


class User:
    """User data model"""
    def __init__(self, name: str = '') -> None:
        self.name = name
        self.world = 0
        self.x = 0.0
        self.y = 0.0
        self.z = 0.0
        self.roll = 0.0
        self.yaw = 0.0
        self.pitch = 0.0
        self.avatar = 0
        self.state = 'idle'
        self.gesture = None

    def set_position(
        self,
        x: float = 0.0,
        y: float = 0.0,
        z: float = 0.0,
        roll: float = 0.0,
        yaw: float = 0.0,
        pitch: float = 0.0,
    ) -> None:
        self.x = x
        self.y = y
        self.z = z
        self.roll = roll
        self.yaw = yaw
        self.pitch = pitch


class Bot:
    """Lemuria bot client"""
    def __init__(
        self,
        web_url: str,
        ws_url: str,
        name: str = '',
        logging_enabled: bool = True,
    ) -> None:
        self.web_url = web_url
        self.ws_url = ws_url
        self.user = User(name)
        self.logging_enabled = logging_enabled
        self.connected = False
        self.userlist: dict[str, User] = {}
        self.worldlist: dict[int, dict] = {}
        self._ws = None
        self._access_token: str | None = None
        self._listeners: dict[str, list] = {}

    def log(self, *args) -> None:
        if self.logging_enabled:
            print(*args)

    def on(self, event: str, listener) -> None:
        self._listeners.setdefault(event, []).append(listener)

    async def _emit(self, event: str, *args) -> None:
        for cb in self._listeners.get(event, ()):
            res = cb(*args)
            if inspect.isawaitable(res):
                await res

    async def _process_msg(self, msg: dict) -> None:
        if 'type' not in msg:
            self.log('* unknown message')
            return

        t = msg['type']

        if t == 'avatar':
            user = self.userlist.get(msg['user'])
            if user is not None:
                user.avatar = msg['data']
            await self._emit('user_avatar', msg['user'], msg['data'])
        elif t == 'join':
            await self._emit('user_join', msg['data'])
        elif t == 'list':
            self.userlist.clear()
            for u in msg['data']:
                user = User(u['name'])
                user.avatar = u['avatar']
                user.world = u['world']
                user.set_position(
                    u.get('x', 0.0),
                    u.get('y', 0.0),
                    u.get('z', 0.0),
                    u.get('roll', 0.0),
                    u.get('yaw', 0.0),
                    u.get('pitch', 0.0),
                )
                user.state = u.get('state', 'idle')
                user.gesture = u.get('gesture')
                self.userlist[u['id']] = user
            await self._emit('user_list')
        elif t == 'msg':
            await self._emit('msg', msg['user'], msg['data'])
        elif t == 'part':
            await self._emit('user_part', msg['data'])
        elif t == 'pos':
            user = self.userlist.get(msg['user'])
            if user is not None:
                data = msg['data']
                pos, ori = data['pos'], data['ori']
                user.set_position(
                    pos['x'], pos['y'], pos['z'], ori['x'], ori['y'], ori['z']
                )
                user.state = data['state']
                user.gesture = data['gesture']
            await self._emit('user_pos', msg['user'], msg['data'])

    async def send(self, msg: dict) -> None:
        if self._ws is not None:
            payload = json.dumps(msg)
            await self._ws.send(payload)
            self.log('<', payload)
        else:
            self.log('* Websocket not initialized')

    async def send_msg(self, msg: str) -> None:
        await self.send({'type': 'msg', 'data': msg})
        await self._emit('self_msg', msg)

    async def send_position(self) -> None:
        u = self.user
        await self.send({
            'type': 'pos',
            'data': {
                'pos': {'x': round(u.x, 2), 'y': round(u.y, 2), 'z': round(u.z, 2)},
                'ori': {'x': round(u.roll, 2), 'y': round(u.yaw, 2), 'z': round(u.pitch, 2)},
                'state': u.state,
                'gesture': u.gesture,
            },
        })

    async def change_avatar(self, avatar: int) -> None:
        self.user.avatar = avatar
        await self.send({'type': 'avatar', 'data': avatar})

    async def _reader(self, websocket) -> None:
        try:
            async for message_raw in websocket:
                try:
                    self.log('>', message_raw)
                    await self._process_msg(json.loads(message_raw))
                except Exception as err:
                    print(f'Error handling WebSocket message: {err}')
        except websockets.exceptions.ConnectionClosed:
            pass

    def _cookies(self) -> dict[str, str]:
        return {AUTH_COOKIE: self._access_token or ''}

    async def login(self) -> None:
        async with httpx.AsyncClient() as client:
            rlogin = await client.post(
                f'{self.web_url}/auth/',
                json={'login': self.user.name, 'password': 'password'},
            )
            rlogin.raise_for_status()
            self._access_token = rlogin.cookies.get(AUTH_COOKIE)

    async def get_world_list(self) -> None:
        async with httpx.AsyncClient() as client:
            r_world_list = await client.get(
                f'{self.web_url}/world/', cookies=self._cookies()
            )
            self.worldlist.clear()
            for w in r_world_list.json():
                self.worldlist[w['id']] = {'name': w['name'], 'users': w['users']}

    async def world_enter(self, world_id: int) -> None:
        async with httpx.AsyncClient() as client:
            r_world = await client.get(
                f'{self.web_url}/world/{world_id}', cookies=self._cookies()
            )
            self.user.world = r_world.json()['id']

    async def connect(self) -> None:
        await self.login()
        if not self._access_token:
            return
        await self.get_world_list()
        headers = [('Cookie', f'{AUTH_COOKIE}={self._access_token}')]
        async with websockets.connect(self.ws_url, additional_headers=headers) as websocket:
            self._ws = websocket
            self.log('@ Connected')
            self.connected = True
            try:
                await self._emit('connected')
                await self._reader(websocket)
            finally:
                self.connected = False
                self._ws = None
                self.log('@ Disconnected')
                await self._emit('disconnected')

    def run(self) -> None:
        asyncio.run(self.connect())
