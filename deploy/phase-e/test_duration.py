"""Regression of the installed movement handler with in-process substitutes."""
import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.models.movement import MovementResponse
from app.platform43 import operations


@pytest.mark.parametrize(
    ("code", "source", "requested", "accepted"),
    [
        (1, "manual", 5000, 5000),
        (5, "gestos", 4725, 4725),
        (10, "sensores", 5000, 5000),
        (5, "voz", 10000, 10000),
        (10, "voz", 3000, 3000),
        (1, "manual", 5001, False),
        (1, "manual", None, None),
        (0, None, None, None),
        (64, "manual", 300, 300),
        (64, "voz", 500, False),
    ],
)
def test_recorded_duration(monkeypatch, code, source, requested, accepted):
    broadcasts, writes = [], []
    response = MovementResponse(
        resultado="ok", id_vehiculo=1, id_comando=42, comando="PROBAR",
        codigo=code, conectado=False, fecha_actualizacion=datetime.now(timezone.utc), origen="API",
    )
    monkeypatch.setattr(operations, "command_code", lambda *args: code)

    def save(*args):
        writes.append(args)
        return response

    monkeypatch.setattr(operations, "save_movement", save)

    async def broadcast(vehicle, event):
        broadcasts.append((vehicle, event))

    state = SimpleNamespace(
        websocket_manager=SimpleNamespace(
            physical=object(), dispatch=False, broadcast=broadcast,
            dispatch_status=lambda _: {"demo_original": False, "demo_original_pendiente": False},
        ),
        platform_lock=asyncio.Lock(),
        demo_execution_manager=SimpleNamespace(is_active=lambda _: False),
    )
    data = operations.PhysicalMovementRequest(id_comando=42, duracion_ms=requested, modalidad=source)
    actor = SimpleNamespace(key="fixture")
    request = SimpleNamespace(app=SimpleNamespace(state=state))

    if accepted is False:
        with pytest.raises(HTTPException) as failure:
            asyncio.run(operations.move(1, data, actor, None, request))
        assert failure.value.status_code == 409
        assert not writes and not broadcasts
        return

    assert asyncio.run(operations.move(1, data, actor, None, request)) is response
    assert len(writes) == len(broadcasts) == 1
    vehicle, event = broadcasts[0]
    assert vehicle == event["id_vehiculo"] == 1
    assert event["codigo"] == code
    assert event.get("duracion_ms") == accepted
    assert "_authorized" not in event and "fisico" not in event
