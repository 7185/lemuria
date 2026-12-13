#!/usr/bin/env python
"""App module"""

import asyncio
import os
import time
import tomllib
from urllib.parse import urlparse

from cachelib import SimpleCache
from quart import Quart, render_template, websocket, request, send_from_directory
from quart_jwt_extended import JWTManager, decode_token
from auth.api import api_auth
from db import db
from health.api import api_health
from proxy.api import api_proxy
from user.model import get_user
from world.api import api_world
from utils.ws import (
    connect_user,
    disconnect_user,
    receiving,
    sending,
    stop_all_timers
)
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

SAFE_METHODS = frozenset({'GET', 'HEAD', 'OPTIONS'})
DEFAULT_PORTS = {'http': 80, 'https': 443}


@app.before_request
def csrf_protect():
    """Mirror NestJS/Go CrossOriginProtection (Sec-Fetch-Site / Origin vs Host)"""
    if request.method in SAFE_METHODS:
        return None
    sec_fetch_site = request.headers.get('Sec-Fetch-Site')
    if sec_fetch_site:
        if sec_fetch_site in ('same-origin', 'none'):
            return None
        return {'error': 'Cross-origin request rejected'}, 403
    origin = request.headers.get('Origin')
    if not origin:
        return None
    parsed = urlparse(origin)
    default_port = DEFAULT_PORTS.get(parsed.scheme)
    if default_port is None or not parsed.netloc:
        return {'error': 'Cross-origin request rejected'}, 403
    suffix = f':{default_port}'
    origin_host = parsed.netloc.lower().removesuffix(suffix)
    host = request.host.lower().removesuffix(suffix)
    if origin_host != host:
        return {'error': 'Cross-origin request rejected'}, 403
    return None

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

    user = get_user(data['identity'])
    if user is None:
        await websocket.close(code=1008, reason='Unknown user')
        return
    user.last_seen = time.time()
    current_ws = websocket._get_current_object()
    conn, was_connected = await connect_user(user, current_ws)
    producer = asyncio.create_task(sending(conn, current_ws, was_connected))
    consumer = asyncio.create_task(receiving(conn, current_ws))
    try:
        done, _ = await asyncio.wait(
            {producer, consumer},
            return_when=asyncio.FIRST_COMPLETED
        )
        for task in done:
            if not task.cancelled() and (exc := task.exception()):
                app.logger.warning('WebSocket error for user %s: %s', user.auth_id, exc)
    finally:
        for task in (producer, consumer):
            if not task.done():
                task.cancel()
        await asyncio.gather(producer, consumer, return_exceptions=True)
        await disconnect_user(user, current_ws)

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
    await stop_all_timers()
    await db.close()

if __name__ == "__main__":
    app.run(host='localhost', port=8080)
