#!/usr/bin/env python
"""World API routes"""

from quart import request, Blueprint, current_app
from quart_jwt_extended import get_jwt_identity, jwt_required
from user.model import User, authorized_users
from world.model import World

api_world = Blueprint('api_world', __name__, url_prefix='/api/v1/world')


def _parse_int(value, default=None):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default

@api_world.before_request
@jwt_required
async def before_request():
    """Before request"""
    if User.get(get_jwt_identity()) is None:
        return {}, 401

@api_world.get('/')
async def world_list():
    """World list"""
    return await World.get_list(), 200

@api_world.get('/<int:world_id>')
async def world_get(world_id):
    """World fetching"""
    if curr_user := next(
        (user for user in authorized_users if user.auth_id == get_jwt_identity()),
    None):
        world = await World(world_id).to_dict()
        if world['name'] is None:
            return world, 404
        await curr_user.set_world(world_id)
        return world, 200
    return {}, 401

@api_world.get('/<int:world_id>/props')
async def world_props_get(world_id):
    """World props fetching"""
    cache = current_app.cache

    # Fetch and convert query bounds to integers when valid
    min_x = _parse_int(request.args.get("min_x"))
    max_x = _parse_int(request.args.get("max_x"))
    min_z = _parse_int(request.args.get("min_z"))
    max_z = _parse_int(request.args.get("max_z"))

    cache_key = f"P-{world_id}-{min_x}-{max_x}-{min_z}-{max_z}"
    if (props := cache.get(cache_key)) is not None:
        return props, 200

    props = await World(world_id).props(min_x, max_x, min_z, max_z)
    cache.set(cache_key, props)

    return props, 200


@api_world.get('/<int:world_id>/terrain')
async def get_terrain_page(world_id):
    cache = current_app.cache

    page_x = _parse_int(request.args.get("page_x"), 0)
    page_z = _parse_int(request.args.get("page_z"), 0)

    cache_key = f"T-{world_id}-{page_x}-{page_z}"
    if (page := cache.get(cache_key)) is not None:
        return page, 200

    page = await World(world_id).get_terrain_page(page_x, page_z)
    cache.set(cache_key, page)

    return page, 200
