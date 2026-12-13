#!/usr/bin/env python
"""User module"""

from collections import Counter
import time
import uuid

_authorized_users: dict[str, 'User'] = {}


class User:
    """Pure user domain model"""

    def __init__(self, auth_id: str, name: str | None = None):
        self.auth_id = auth_id
        self.name = name or f'Anonymous{auth_id}'
        self.connected = False
        self.position = [0, 0, 0]
        self.orientation = [0, 0, 0]
        self.avatar = 0
        self.state = 'idle'
        self.gesture = None
        self.world = 0
        self.last_seen = time.time()

    def to_dict(self):
        return {
            'id': self.auth_id,
            'name': self.name,
            'avatar': self.avatar,
            'world': self.world,
            'state': self.state,
            'gesture': self.gesture,
            'x': self.position[0],
            'y': self.position[1],
            'z': self.position[2],
            'roll': self.orientation[0],
            'yaw': self.orientation[1],
            'pitch': self.orientation[2]
        }


def _purge_expired_sessions(max_age: float) -> None:
    cutoff = time.time() - max_age
    for uid, user in list(_authorized_users.items()):
        if not user.connected and user.last_seen < cutoff:
            _authorized_users.pop(uid, None)


def create_user(name: str, max_age: float) -> User:
    _purge_expired_sessions(max_age)
    user_id = str(uuid.uuid4())[:8]
    user = User(user_id, name or f'Anonymous{user_id}')
    _authorized_users[user_id] = user
    return user


def get_user(uid: str | None) -> User | None:
    return _authorized_users.get(uid) if uid else None


def remove_user(uid: str) -> User | None:
    return _authorized_users.pop(uid, None)


def get_world_user_counts() -> Counter:
    return Counter(u.world for u in _authorized_users.values() if u.connected)
