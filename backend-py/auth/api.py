#!/usr/bin/env python
"""Auth API routes"""

import time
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
from user.model import create_user, get_user, remove_user
from utils.ws import disconnect_user

api_auth = Blueprint('api_auth', __name__, url_prefix='/api/v1/auth')

@api_auth.post('/')
async def auth_login():
    """User login"""
    data = await request.get_json(silent=True) or {}
    raw_login = data.get('login') if isinstance(data, dict) else ''
    login = raw_login.strip()[:32] if isinstance(raw_login, str) else ''
    user = create_user(login, current_app.config['JWT_REFRESH_TOKEN_EXPIRES'])
    access_token = create_access_token(identity=user.auth_id)
    refresh_token = create_refresh_token(identity=user.auth_id)

    resp = jsonify({'id': user.auth_id, 'name': user.name})
    set_access_cookies(resp, access_token)
    set_refresh_cookies(resp, refresh_token)
    return resp, 200

@api_auth.delete('/')
async def auth_logout():
    """User logout"""
    token = request.cookies.get(current_app.config['JWT_ACCESS_COOKIE_NAME'])
    if token:
        try:
            decoded = decode_token(token)
            if decoded.get('type') == 'access' and (curr_user := remove_user(decoded.get('identity'))):
                await disconnect_user(curr_user)
        except Exception:
            pass
    resp = jsonify({})
    unset_jwt_cookies(resp)
    return resp, 200

@api_auth.get('/')
@jwt_required
async def auth_session():
    """User session"""
    if curr_user := get_user(get_jwt_identity()):
        curr_user.last_seen = time.time()
        return {'id': curr_user.auth_id, 'name': curr_user.name}, 200
    return {}, 401

@api_auth.post("/renew")
@jwt_refresh_token_required
async def auth_renew():
    """User token renewal"""
    if curr_user := get_user(get_jwt_identity()):
        curr_user.last_seen = time.time()
        access_token = create_access_token(identity=curr_user.auth_id)
        resp = jsonify({'id': curr_user.auth_id, 'name': curr_user.name})
        set_access_cookies(resp, access_token)
        return resp, 200
    return {}, 401
