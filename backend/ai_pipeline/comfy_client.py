from __future__ import annotations

import uuid
import httpx


class ComfyUIClient:
    """Async REST bridge for local-first ComfyUI workstation servers."""

    def __init__(self, base_url: str = "http://127.0.0.1:8188") -> None:
        self.base_url = base_url.rstrip("/")

    async def check_health(self) -> dict:
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(f"{self.base_url}/system_stats")
                resp.raise_for_status()
                data = resp.json()
                devices = data.get("devices", [])
                return {
                    "online": True,
                    "url": self.base_url,
                    "devices": devices,
                    "system": data.get("system", {}),
                }
        except Exception as exc:
            return {
                "online": False,
                "url": self.base_url,
                "error": str(exc),
                "hint": "Start ComfyUI on your NVIDIA workstation (python main.py --listen 0.0.0.0 --port 8188) or export the generated JSON workflow.",
            }

    async def queue_prompt(self, workflow_json: dict) -> dict:
        client_id = f"deka-studio-{uuid.uuid4().hex[:8]}"
        payload = {"prompt": workflow_json, "client_id": client_id}
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(f"{self.base_url}/prompt", json=payload)
            resp.raise_for_status()
            return resp.json()
