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


async def receiving(user: User, ws):
    while True:
        raw = await ws.receive()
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
        await broadcast({'type': 'msg', 'user': user.auth_id, 'data': payload.get('data')})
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
        if isinstance(state, str):
            user.state = state
        gesture = data.get('gesture')
        if gesture is None or isinstance(gesture, str):
            user.gesture = gesture
    elif msg_type == 'avatar':
        user.avatar = payload.get('data')
        await broadcast({'type': 'avatar', 'user': user.auth_id, 'data': user.avatar})
    else:
        current_app.logger.warning('Unknown message type: %s', msg_type)
