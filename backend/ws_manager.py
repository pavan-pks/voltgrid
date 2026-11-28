"""WebSocket connection and broadcast manager for VoltGrid."""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Dict, List, Optional

from fastapi import WebSocket

logger = logging.getLogger("voltgrid.backend.ws")


class ConnectionManager:
    """Manages real-time WebSocket client connections and safe cross-thread broadcasting."""

    def __init__(self) -> None:
        self.active_connections: List[WebSocket] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Register the running asyncio event loop for thread-safe cross-thread dispatch."""
        self._loop = loop

    async def connect(self, websocket: WebSocket) -> None:
        """Accept and register a new WebSocket client."""
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info("Client connected. Total active clients: %d", len(self.active_connections))

    def disconnect(self, websocket: WebSocket) -> None:
        """Unregister a disconnected WebSocket client."""
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logger.info("Client disconnected. Remaining active clients: %d", len(self.active_connections))

    async def broadcast(self, data: Dict[str, Any]) -> None:
        """Broadcast JSON payload to all connected clients, pruning stale connections."""
        if not self.active_connections:
            return

        payload_str = json.dumps(data, separators=(",", ":"))
        dead_connections: List[WebSocket] = []

        for conn in self.active_connections:
            try:
                await conn.send_text(payload_str)
            except Exception:
                dead_connections.append(conn)

        for dead in dead_connections:
            self.disconnect(dead)

    def broadcast_sync(self, data: Dict[str, Any]) -> None:
        """Thread-safe synchronous bridge for background worker threads to broadcast data."""
        if self._loop and self._loop.is_running() and self.active_connections:
            asyncio.run_coroutine_threadsafe(self.broadcast(data), self._loop)


ws_manager = ConnectionManager()
