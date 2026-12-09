#!/usr/bin/env python
"""App module"""

import asyncio
import contextlib
import os
import time
import tomllib

from cachelib import SimpleCache
from quart import Quart, render_template, websocket, request, send_from_directory
from quart_jwt_extended import JWTManager, decode_token
from auth.api import api_auth
from db import db
from health.api import api_health
from proxy.api import api_proxy
from user.model import authorized_users, broadcast, broadcast_userlist
from world.api import api_world
from utils.ws import sending, receiving
from utils.orjson import OrJSONProvider
from utils.utils import get_secret_key

with open('config.toml', 'rb') as config_file:
    toml_data = tomllib.load(config_file)

app = Quart(__name__)
app.config.from_mapping(toml_data)
config = app.config

if (cookie_secure := os.environ.get('LEMURIA_COOKIE_SECURE')) is not None:
    config['JWT_COOKIE_SECURE'] = cookie_secure.strip().lower() in ('1', 'true', 'yes')

app.static_folder = config['STATIC_PATH']
app.template_folder = config['STATIC_PATH']
app.secret_key = get_secret_key() or config['SECRET_KEY']

jwt = JWTManager(app)
app.cache = SimpleCache(
    threshold=config['CACHE_THRESHOLD'],
    default_timeout=config['CACHE_DEFAULT_TIMEOUT']
)
app.json = OrJSONProvider(app)

@app.route('/')
async def index():
    """Default route"""
    return await render_template("index.html")

@app.route('/<path:path>')
async def static_path(path):
    """Static files"""
    return await send_from_directory(config['STATIC_PATH'], path)

@app.websocket('/api/v1/ws')
async def wsocket():
    """Websocket"""
    token = websocket.cookies.get(config['JWT_ACCESS_COOKIE_NAME'])

    if token is None:
        await websocket.close(code=1008, reason='Missing JWT')
        return
    try:
        data = decode_token(token)
    except Exception:
        await websocket.close(code=1008, reason='Invalid JWT')
        return
    if data.get('type') != 'access':
        await websocket.close(code=1008, reason='Invalid JWT type')
        return

    user = next((user for user in authorized_users if user.auth_id == data['identity']), None)
    if user is None:
        await websocket.close(code=1008, reason='Unknown user')
        return
    user.last_seen = time.time()
    current_ws = websocket._get_current_object()
    previous_ws = user.websocket
    was_connected = user.connected
    user.websocket = current_ws
    user.connected = True
    if previous_ws is not None and previous_ws is not current_ws:
        with contextlib.suppress(Exception):
            await previous_ws.close(code=4000, reason='Session opened in another tab')
    user.start_timer()
    producer = asyncio.create_task(sending(user, current_ws, was_connected))
    consumer = asyncio.create_task(receiving(user, current_ws))
    try:
        done, pending = await asyncio.wait(
            {producer, consumer},
            return_when=asyncio.FIRST_COMPLETED
        )
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        for task in done:
            if not task.cancelled() and (exc := task.exception()):
                app.logger.warning('WebSocket error for user %s: %s', user.auth_id, exc)
    finally:
        for task in (producer, consumer):
            if not task.done():
                task.cancel()
        await asyncio.gather(producer, consumer, return_exceptions=True)
        if user.websocket is current_ws:
            user.websocket = None
            user.last_seen = time.time()
            if user.connected:
                user.connected = False
                await user.stop_timer()
                await broadcast({'type': 'part', 'data': user.auth_id})
                await broadcast_userlist()

@app.errorhandler(404)
async def redirect(_):
    """Redirect everything to index"""
    if '/api/' in request.url:
        return {'error': 'Not found'}, 404
    return await render_template("index.html")

app.register_blueprint(api_health)
app.register_blueprint(api_auth)
app.register_blueprint(api_world)
app.register_blueprint(api_proxy)

@app.after_serving
async def shutdown():
    for user in list(authorized_users):
        await user.stop_timer()
    await db.close()

if __name__ == "__main__":
    app.run(host='localhost', port=8080)
