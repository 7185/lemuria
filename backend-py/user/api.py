#!/usr/bin/env python
"""User API routes"""

import asyncio
import time
import uuid
from quart import current_app, request, jsonify, Blueprint
from quart_jwt_extended import (
    create_access_token,
    decode_token,
    jwt_refresh_token_required,
    create_refresh_token,
    set_access_cookies,
    set_refresh_cookies,
    get_jwt_identity,
    jwt_required,
    unset_jwt_cookies
)
from user.model import User, authorized_users, purge_expired_sessions

api_auth = Blueprint('api_auth', __name__, url_prefix='/api/v1/auth')

@api_auth.post('/')
async def auth_login():
    """User login"""
    purge_expired_sessions(current_app.config['JWT_REFRESH_TOKEN_EXPIRES'])
    data = await request.get_json(silent=True) or {}
    raw_login = data.get('login') if isinstance(data, dict) else ''
    login = raw_login.strip()[:32] if isinstance(raw_login, str) else ''
    user_id = str(uuid.uuid4())[:8]
    user = User(user_id)
    user._name = login or f'Anonymous{user_id}'
    user.queue = asyncio.Queue()
    authorized_users.add(user)
    access_token = create_access_token(identity=user_id)
    refresh_token = create_refresh_token(identity=user_id)

    resp = jsonify({'id': user_id, 'name': await user.name})
    set_access_cookies(resp, access_token)
    set_refresh_cookies(resp, refresh_token)
    return resp, 200

@api_auth.delete('/')
async def auth_logout():
    """User logout"""
    for cookie_key, expected_type in (
        ('JWT_ACCESS_COOKIE_NAME', 'access'),
        ('JWT_REFRESH_COOKIE_NAME', 'refresh'),
    ):
        token = request.cookies.get(current_app.config[cookie_key])
        if not token:
            continue
        try:
            decoded = decode_token(token)
            if decoded.get('type') != expected_type:
                continue
            if curr_user := User.get(decoded.get('identity')):
                await curr_user.disconnect()
                break
        except Exception:
            pass
    resp = jsonify({})
    unset_jwt_cookies(resp)
    return resp, 200

@api_auth.get('/')
@jwt_required
async def auth_session():
    """User session"""
    if curr_user := next(
        (user for user in authorized_users if user.auth_id == get_jwt_identity()),
    None):
        curr_user.last_seen = time.time()
        return {'id': curr_user.auth_id, 'name': await curr_user.name}, 200
    return {}, 401

@api_auth.post("/renew")
@jwt_refresh_token_required
async def auth_renew():
    """User token renewal"""
    if curr_user := next(
        (user for user in authorized_users if user.auth_id == get_jwt_identity()),
    None):
        curr_user.last_seen = time.time()
        access_token = create_access_token(identity=curr_user.auth_id)
        resp = jsonify({'id': curr_user.auth_id, 'name': await curr_user.name})
        set_access_cookies(resp, access_token)
        return resp, 200
    return {}, 401
