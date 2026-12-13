#!/usr/bin/env python
"""Websocket module"""

import asyncio
import contextlib
from dataclasses import dataclass
import json
import math
import time
from quart import current_app
from user.model import User
from utils.timer import Timer

MAX_WS_PAYLOAD = 64 * 1024


@dataclass
class ClientConnection:
    user: User
    ws: object
    queue: asyncio.Queue
    pos_timer: Timer | None = None


_connections: dict[str, ClientConnection] = {}


def _is_finite_number(value) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


async def broadcast(message):
    for conn in list(_connections.values()):
        await conn.queue.put(message)


async def broadcast_world(world, message):
    for conn in list(_connections.values()):
        if conn.user.world != world:
            continue
        if message['type'] == 'pos' and message['user'] == conn.user.auth_id:
            continue
        await conn.queue.put(message)


async def broadcast_userlist():
    await broadcast({
        'type': 'list',
        'data': [conn.user.to_dict() for conn in _connections.values()]
    })


async def send_pos(user: User):
    await broadcast_world(user.world, {
        'type': 'pos',
        'user': user.auth_id,
        'data': {
            'pos': {'x': user.position[0], 'y': user.position[1], 'z': user.position[2]},
            'ori': {'x': user.orientation[0], 'y': user.orientation[1], 'z': user.orientation[2]},
            'state': user.state,
            'gesture': user.gesture
        }
    })


async def connect_user(user: User, ws) -> tuple[ClientConnection, bool]:
    existing = _connections.get(user.auth_id)
    was_connected = user.connected
    queue = existing.queue if existing else asyncio.Queue()
    pos_timer = existing.pos_timer if existing else None
    conn = ClientConnection(user=user, ws=ws, queue=queue, pos_timer=pos_timer)
    _connections[user.auth_id] = conn
    user.connected = True

    if existing is not None and existing.ws is not ws:
        with contextlib.suppress(Exception):
            await existing.ws.close(code=4000, reason='Session opened in another tab')

    if conn.pos_timer is None or not conn.pos_timer.running:
        conn.pos_timer = Timer(
            current_app.config['POSITION_UPDATE_TICK'],
            lambda: send_pos(user)
        )
        conn.pos_timer.start()

    return conn, was_connected


async def disconnect_user(user: User, ws=None) -> None:
    conn = _connections.get(user.auth_id)
    if conn is None or (ws is not None and conn.ws is not ws):
        return
    _connections.pop(user.auth_id, None)
    if conn.pos_timer is not None:
        await conn.pos_timer.cancel()
    user.connected = False
    if ws is None:
        with contextlib.suppress(Exception):
            await conn.ws.close(code=1000)
    else:
        user.last_seen = time.time()
    await broadcast({'type': 'part', 'data': user.auth_id})
    await broadcast_userlist()


async def stop_all_timers() -> None:
    for conn in list(_connections.values()):
        if conn.pos_timer is not None:
            await conn.pos_timer.cancel()
    _connections.clear()


async def sending(conn: ClientConnection, ws, was_connected: bool = False):
    await broadcast_userlist()
    if not was_connected:
        await broadcast({'type': 'join', 'data': conn.user.auth_id})
    while True:
        data = await conn.queue.get()
        active = _connections.get(conn.user.auth_id)
        target = active.ws if active is not None else None
        if target is not None:
            try:
                await target.send_json(data)
            except Exception as err:
                current_app.logger.warning('Failed to send WebSocket message: %s', err)
        if target is not ws:
            break


async def receiving(conn: ClientConnection, ws):
    user = conn.user
    while True:
        raw = await ws.receive()
        active = _connections.get(user.auth_id)
        if active is None or active.ws is not ws:
            break
        if isinstance(raw, (str, bytes)) and len(raw) > MAX_WS_PAYLOAD:
            current_app.logger.warning(
                'WebSocket payload too large from user %s', user.auth_id
            )
            continue
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            current_app.logger.warning(
                'Invalid WebSocket JSON payload from user %s', user.auth_id
            )
            continue
        await process_msg(user, data)


async def process_msg(user: User, payload) -> None:
    if not isinstance(payload, dict):
        return
    msg_type = payload.get('type')
    if msg_type == 'msg':
        data = payload.get('data')
        if not isinstance(data, str) or len(data) == 0 or len(data) > 2000:
            current_app.logger.warning('Invalid msg payload from user %s', user.auth_id)
            return
        await broadcast({'type': 'msg', 'user': user.auth_id, 'data': data})
    elif msg_type == 'pos':
        data = payload.get('data')
        if not isinstance(data, dict):
            current_app.logger.warning('Invalid pos payload from user %s', user.auth_id)
            return
        pos = data.get('pos')
        ori = data.get('ori')
        if (
            not isinstance(pos, dict)
            or not isinstance(ori, dict)
            or not all(_is_finite_number(pos.get(k)) for k in ('x', 'y', 'z'))
            or not all(_is_finite_number(ori.get(k)) for k in ('x', 'y', 'z'))
        ):
            current_app.logger.warning('Invalid pos payload from user %s', user.auth_id)
            return
        user.position[0] = pos['x']
        user.position[1] = pos['y']
        user.position[2] = pos['z']
        user.orientation[0] = ori['x']
        user.orientation[1] = ori['y']
        user.orientation[2] = ori['z']
        state = data.get('state')
        if isinstance(state, str) and len(state) <= 64:
            user.state = state
        gesture = data.get('gesture')
        if gesture is None or (isinstance(gesture, str) and len(gesture) <= 64):
            user.gesture = gesture
    elif msg_type == 'avatar':
        avatar = payload.get('data')
        if (
            not isinstance(avatar, int)
            or isinstance(avatar, bool)
            or avatar < 0
            or avatar > 1000
        ):
            current_app.logger.warning('Invalid avatar payload from user %s', user.auth_id)
            return
        user.avatar = avatar
        await broadcast({'type': 'avatar', 'user': user.auth_id, 'data': user.avatar})
    else:
        current_app.logger.warning('Unknown message type: %s', msg_type)
