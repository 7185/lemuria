#!/usr/bin/env python
import asyncio
import os
from datetime import datetime
from math import atan2, pi
from random import randint
from bot import Bot

WEB_URL = os.environ.get('LEMURIA_WEB_URL', 'https://lemuria.7185.fr/api/v1')
WS_URL = os.environ.get('LEMURIA_WS_URL', 'wss://lemuria.7185.fr/api/v1/ws')


class Bonobot:
    def __init__(self, web_url: str, ws_url: str) -> None:
        self.bot = Bot(web_url, ws_url, '[bonobot]', logging_enabled=False)
        self.move_speed = 1
        self.current_move_thread = 0
        self._move_task = None
        self.bot.on('connected', self._on_connected)
        self.bot.on('user_join', self._on_user_join)
        self.bot.on('user_part', self._on_user_part)
        self.bot.on('msg', self._on_msg)

    def run(self) -> None:
        self.bot.run()

    async def _move(self, dest_x: float, dest_z: float) -> None:
        thread_id = self.current_move_thread
        tick = 200
        user = self.bot.user
        dx = dest_x - user.x
        dz = dest_z - user.z
        length = (dx ** 2 + dz ** 2) ** 0.5
        direction = atan2(dx, dz) + pi
        user.state = 'walk'
        start_x = user.x
        start_z = user.z
        num_step = max(1, int(length / self.move_speed))
        x_gap = dx / num_step
        z_gap = dz / num_step
        for i in range(1, num_step + 1):
            if thread_id != self.current_move_thread:
                break
            step_x = dest_x if i == num_step else start_x + i * x_gap
            step_z = dest_z if i == num_step else start_z + i * z_gap
            user.set_position(step_x, user.y, step_z, yaw=direction)
            await self.bot.send_position()
            await asyncio.sleep(tick / 1e3)
        if thread_id == self.current_move_thread:
            user.state = 'idle'
            await self.bot.send_position()

    async def _on_connected(self) -> None:
        await self.bot.change_avatar(self.bot.user.avatar)
        for i, w in self.bot.worldlist.items():
            if w['name'] == 'Village':
                await self.bot.world_enter(i)
                break
        await self.bot.send_msg('hello')
        await self.bot.send_position()

    def _on_user_join(self, user_id: str) -> None:
        user = self.bot.userlist.get(user_id)
        name = user_id if user is None else user.name
        print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] * {name} joined")

    def _on_user_part(self, user_id: str) -> None:
        user = self.bot.userlist.get(user_id)
        name = user_id if user is None else user.name
        print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] * {name} left")

    async def _on_msg(self, user_id: str, msg: str) -> None:
        user = self.bot.userlist.get(user_id)
        name = user_id if user is None else user.name
        print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] <{name}> {msg}")

        self_user = self.bot.user
        if user is not None and user.name == self_user.name:
            return

        parts = msg.split()
        if not parts:
            return
        command, *args = parts

        if command == '!list':
            l = ' '.join(f'{u.name}({u.avatar}:{i})' for i, u in self.bot.userlist.items())
            await self.bot.send_msg(l)
        elif command == '!pos':
            await self.bot.send_msg(f'{self_user.x},{self_user.y},{self_user.z}')
        elif command == '!come':
            if user is None:
                await self.bot.send_msg("Sorry, I don't know who you are.")
            elif user.world != self_user.world:
                world_name = self.bot.worldlist[self_user.world]['name'] if self_user.world else 'Nowhere'
                await self.bot.send_msg(f"Sorry, I'm on {world_name}...")
            else:
                await self.bot.send_msg('Coming...')
                self.current_move_thread += 1
                self._move_task = asyncio.create_task(self._move(user.x, user.z))
                self._move_task.add_done_callback(
                    lambda t: print(f'Move error: {t.exception()}')
                    if not t.cancelled() and t.exception()
                    else None
                )
        elif command == '!whereami':
            if user is None:
                await self.bot.send_msg("Sorry, I don't know who you are.")
            else:
                await self.bot.send_msg(f'{user.x},{user.y},{user.z}')
        elif command == '!speed':
            try:
                value = int(args[0])
            except (IndexError, ValueError):
                value = 1
            self.move_speed = min(value, 100) if value > 0 else 1
            await self.bot.send_msg(f'Running at {self.move_speed}')
        elif command == '!change':
            await self.bot.change_avatar(randint(0, 16))


if __name__ == '__main__':
    Bonobot(WEB_URL, WS_URL).run()
