"""Unit tests for the WebSocket connection manager."""

import asyncio

from backend.ws_manager import ConnectionManager


class FakeWebSocket:
    """Duck-typed WebSocket stand-in recording sent payloads."""

    def __init__(self, fail: bool = False) -> None:
        self.accepted = False
        self.sent: list[str] = []
        self.fail = fail

    async def accept(self) -> None:
        self.accepted = True

    async def send_text(self, payload: str) -> None:
        if self.fail:
            raise RuntimeError("connection lost")
        self.sent.append(payload)


def test_connect_and_disconnect_bookkeeping():
    manager = ConnectionManager()

    async def scenario():
        ws1, ws2 = FakeWebSocket(), FakeWebSocket()
        await manager.connect(ws1)
        await manager.connect(ws2)
        assert len(manager.active_connections) == 2
        assert ws1.accepted and ws2.accepted

        manager.disconnect(ws1)
        assert manager.active_connections == [ws2]
        # Disconnecting twice is a no-op
        manager.disconnect(ws1)
        assert manager.active_connections == [ws2]

    asyncio.run(scenario())


def test_broadcast_sends_json_to_all_clients():
    manager = ConnectionManager()

    async def scenario():
        ws1, ws2 = FakeWebSocket(), FakeWebSocket()
        await manager.connect(ws1)
        await manager.connect(ws2)
        await manager.broadcast({"type": "telemetry", "asset_id": "EV_041"})
        assert len(ws1.sent) == 1
        assert '"asset_id":"EV_041"' in ws1.sent[0]
        assert ws2.sent == ws1.sent

    asyncio.run(scenario())


def test_broadcast_prunes_dead_connections():
    manager = ConnectionManager()

    async def scenario():
        alive = FakeWebSocket()
        dead = FakeWebSocket(fail=True)
        await manager.connect(alive)
        await manager.connect(dead)
        await manager.broadcast({"type": "ping-data"})
        assert manager.active_connections == [alive]
        assert len(alive.sent) == 1

    asyncio.run(scenario())


def test_broadcast_with_no_clients_is_noop():
    manager = ConnectionManager()

    async def scenario():
        await manager.broadcast({"type": "telemetry"})  # must not raise

    asyncio.run(scenario())


def test_broadcast_sync_without_loop_is_noop():
    manager = ConnectionManager()
    manager.broadcast_sync({"type": "telemetry"})  # must not raise before lifespan starts


def test_broadcast_sync_dispatches_to_running_loop():
    manager = ConnectionManager()

    async def scenario():
        ws = FakeWebSocket()
        await manager.connect(ws)
        manager.set_loop(asyncio.get_running_loop())
        manager.broadcast_sync({"type": "alert", "asset_id": "EV_042"})
        # Let the scheduled coroutine run
        await asyncio.sleep(0.05)
        assert len(ws.sent) == 1
        assert '"asset_id":"EV_042"' in ws.sent[0]

    asyncio.run(scenario())
