#!/usr/bin/env python
"""Proxy API routes"""

import asyncio
import ipaddress
import re
import socket
import time
from urllib.parse import urlparse

import httpx
from quart import Blueprint, Response, current_app, request
from quart_jwt_extended import get_jwt_identity, jwt_required
from user.model import get_user

api_proxy = Blueprint('api_proxy', __name__, url_prefix='/api/v1/proxy')

SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'"
}
DATE_RE = re.compile(r'^\d{4,14}$')


@api_proxy.before_request
@jwt_required
async def before_request():
    """Require authenticated user"""
    user = get_user(get_jwt_identity())
    if user is None:
        return {}, 401
    user.last_seen = time.time()


def is_private_ip(raw_ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(raw_ip.strip('[]').split('%', 1)[0])
    except ValueError:
        return True
    addr = getattr(addr, 'ipv4_mapped', None) or addr
    return not addr.is_global or addr.is_multicast


def parse_public_url(raw_url: str | None) -> str:
    if not raw_url:
        raise ValueError('Missing url parameter')
    parsed = urlparse(raw_url)
    if parsed.scheme not in ('http', 'https') or not parsed.hostname:
        raise ValueError('Invalid or unsupported URL')
    if parsed.username is not None or parsed.password is not None:
        raise ValueError('Credentials in URL are not allowed')
    return parsed.geturl()


async def _validate_request(req: httpx.Request) -> None:
    parse_public_url(str(req.url))
    host = (req.url.host or '').strip('[]')
    port = req.url.port or (443 if req.url.scheme == 'https' else 80)
    infos = await asyncio.get_running_loop().getaddrinfo(
        host, port, type=socket.SOCK_STREAM
    )
    if not infos or any(is_private_ip(info[4][0]) for info in infos):
        raise PermissionError('Target host is not allowed')


@api_proxy.get('/archive')
async def media_archive():
    """Get media file from archive"""
    cache = current_app.cache
    try:
        url = parse_public_url(request.args.get('url'))
    except ValueError:
        return {}, 400

    date = request.args.get('date') or '199501'
    if not DATE_RE.match(date):
        return {}, 400

    if (out := cache.get(f'U-{url}')) is not None:
        return ({'url': out}, 200) if out else ({}, 404)

    async with httpx.AsyncClient() as client:
        try:
            res = await client.get(
                'https://archive.org/wayback/available',
                params={'url': url, 'timestamp': date},
                follow_redirects=True,
                timeout=current_app.config.get('PROXY_TIMEOUT', 10)
            )
        except Exception:
            return {}, 404

        if res.status_code == 200:
            try:
                closest = res.json()['archived_snapshots']['closest']['url']
                out = parse_public_url(closest.replace('/http', 'im_/http'))
                cache.set(f'U-{url}', out)
                return {'url': out}, 200
            except Exception:
                cache.set(f'U-{url}', '')

        return {}, 404


@api_proxy.get('/url')
async def media_proxy():
    """Proxy media file"""
    cache = current_app.cache
    try:
        url = parse_public_url(request.args.get('url'))
    except ValueError:
        return {}, 400

    fail_key = f'E-{url}'
    if cache.get(fail_key):
        return {}, 404

    max_bytes = current_app.config.get('PROXY_MAX_BYTES', 10 * 1024 * 1024)
    async with httpx.AsyncClient(
        follow_redirects=True,
        max_redirects=current_app.config.get('PROXY_MAX_REDIRECTS', 5),
        timeout=current_app.config.get('PROXY_TIMEOUT', 10),
        event_hooks={'request': [_validate_request]}
    ) as client:
        try:
            async with client.stream('GET', url) as res:
                if res.status_code != 200:
                    cache.set(fail_key, True)
                    return {}, 404
                raw_len = res.headers.get('content-length')
                if raw_len and raw_len.isdigit() and int(raw_len) > max_bytes:
                    return {}, 413
                buf = bytearray()
                async for chunk in res.aiter_bytes():
                    if len(buf) + len(chunk) > max_bytes:
                        return {}, 413
                    buf.extend(chunk)
                return Response(
                    bytes(buf),
                    content_type=res.headers.get(
                        'content-type', 'application/octet-stream'
                    ),
                    headers=SECURITY_HEADERS,
                    status=200
                )
        except ValueError:
            return {}, 400
        except PermissionError:
            return {}, 403
        except Exception:
            cache.set(fail_key, True)
            return {}, 404
