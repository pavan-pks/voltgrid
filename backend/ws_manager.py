"""WebSocket connection and broadcast manager for VoltGrid."""

from __future__ import annotations

import asyncio
import json
import logging
import threading
from typing import Any, Dict, List, Optional

from fastapi import WebSocket

logger = logging.getLogger("voltgrid.backend.ws")


class ConnectionManager:
    """Manages real-time WebSocket client connections and safe cross-thread broadcasting."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.active_connections: List[WebSocket] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Register the running asyncio event loop for thread-safe cross-thread dispatch."""
        self._loop = loop

    async def connect(self, websocket: WebSocket) -> None:
        """Accept and register a new WebSocket client."""
        await websocket.accept()
        with self._lock:
            self.active_connections.append(websocket)
            total = len(self.active_connections)
        logger.info("Client connected. Total active clients: %d", total)

    def disconnect(self, websocket: WebSocket) -> None:
        """Unregister a disconnected WebSocket client."""
        with self._lock:
            if websocket in self.active_connections:
                self.active_connections.remove(websocket)
                remaining = len(self.active_connections)
            else:
                return
        logger.info("Client disconnected. Remaining active clients: %d", remaining)

    async def broadcast(self, data: Dict[str, Any]) -> None:
        """Broadcast JSON payload to all connected clients, pruning stale connections."""
        with self._lock:
            if not self.active_connections:
                return
            targets = list(self.active_connections)

        payload_str = json.dumps(data, separators=(",", ":"))
        dead_connections: List[WebSocket] = []

        for conn in targets:
            try:
                await conn.send_text(payload_str)
            except Exception:
                dead_connections.append(conn)

        for dead in dead_connections:
            self.disconnect(dead)

    def broadcast_sync(self, data: Dict[str, Any]) -> None:
        """Thread-safe synchronous bridge for background worker threads to broadcast data."""
        with self._lock:
            has_clients = bool(self.active_connections)
        if has_clients and self._loop and self._loop.is_running():
            asyncio.run_coroutine_threadsafe(self.broadcast(data), self._loop)


ws_manager = ConnectionManager()
