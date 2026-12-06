#!/usr/bin/env python
"""Websocket module"""

import json
import math
from quart import current_app
from user.model import broadcast, broadcast_userlist, User


def _is_finite_number(value) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


async def sending(user: User, ws, was_connected: bool = False):
    await broadcast_userlist()
    if not was_connected:
        await broadcast({'type': 'join', 'data': user.auth_id})
    while True:
        data = await user.queue.get()
        target = user.websocket
        if target is not None:
            try:
                await target.send_json(data)
            except Exception as err:
                current_app.logger.warning('Failed to send WebSocket message: %s', err)
        if target is not ws:
            break


MAX_WS_PAYLOAD = 64 * 1024


async def receiving(user: User, ws):
    while True:
        raw = await ws.receive()
        if user.websocket is not ws:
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
