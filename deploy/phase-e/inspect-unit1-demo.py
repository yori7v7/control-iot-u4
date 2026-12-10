"""Identify the saved route visible to the unit 1 buyer without writing to RDS."""
from pathlib import Path
import json
import sys

release = Path(r"C:\ProgramData\VehiculoIoT\Cutover43\release")
if Path.cwd() != release:
    raise SystemExit("Ejecuta la consulta desde el release de EC2.")
sys.path.insert(0, str(release))

from scripts.launch_cutover43 import configure

configure(dispatch=False)
from app.config.settings import get_settings
from app.database.connection import MySQLDatabase
from app.platform43.demos import descriptions, steps
from app.platform43.security import unit

with MySQLDatabase(get_settings()).transaction(read_only=True) as connection, connection.cursor() as cursor:
    vehicle = unit(cursor, 1)
    if vehicle["serie"] != "RC-IOT-001" or vehicle["estado"] != "vendida":
        raise SystemExit("La unidad 1 no coincide con la unidad esperada de comprador.")
    rows = descriptions(cursor, vehicle["modelo"], 1, vehicle["propietario"], vehicle["version"])
    matches = [
        {
            "id": row["id"],
            "nombre": row["nombre"],
            "origen": "modelo" if row["vehiculo"] is None else "privado",
            "unidad": 1,
            "modelo": row["modelo"],
            "activo": bool(row["activo"]),
            "pasos": len(steps(cursor, row["id"])),
        }
        for row in rows
        if row["nombre"].strip().casefold() == "demo rc - prueba 4.3"
    ]
print(json.dumps(matches, ensure_ascii=True))
