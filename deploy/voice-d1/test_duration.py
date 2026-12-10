import unittest
from unittest.mock import AsyncMock

from backend.providers import interpret_groq_text
from backend.schemas import Intent, NAMES, parse_instruction, verify_intent


class DurationPlacement(unittest.IsolatedAsyncioTestCase):
    async def test_valid_instructions_reach_classifier_and_keep_original_transcript(self):
        cases = (
            ("Avanza durante diez segundos a la izquierda", 5, 10000),
            ("Avanza hacia la izquierda durante diez segundos", 5, 10000),
            ("Retrocede durante tres segundos hacia la derecha", 10, 3000),
            ("Haz lo contrario de avanzar", 2, 5000),
            ("Haz lo contrario de retroceder y ve al lado opuesto de la derecha", 5, 5000),
            ("Durante tres segundos, recula hacia la izquierda", 6, 3000),
            ("Dale para adelante, por 750 ms, a mano derecha", 9, 750),
            ("Te pido que avances durante un segundo y medio hacia el frente", 1, 1500),
            ("Durante uno coma cinco segundos, favor de retroceder", 2, 1500),
            ("Haz lo contrario de avanzar durante 2,125 segundos hacia la derecha", 6, 2125),
        )
        for text, code, duration in cases:
            with self.subTest(text=text):
                adapter = AsyncMock()
                adapter.classify.return_value = Intent(codigo=code)
                result, reason = await interpret_groq_text(adapter, text, set(NAMES), "extendido")
                self.assertIsNone(reason)
                self.assertEqual((result.valido, result.codigo, result.duracion_ms, result.transcripcion),
                                 (True, code, duration, text))
                adapter.classify.assert_awaited_once_with(text)

    async def test_negations_repetitions_ambiguity_and_invalid_times_skip_chat(self):
        cases = (
            ("No avances durante diez segundos a la izquierda", "extendido", "intencion_no_verificable"),
            ("Retrocede por tres segundos hacia la derecha y luego avanza", "extendido", "intencion_no_verificable"),
            ("Ve durante tres segundos a la izquierda o a la derecha", "extendido", "intencion_no_verificable"),
            ("Avanza durante dos segundos a la izquierda durante un segundo", "extendido", "intencion_no_verificable"),
            ("Avanza por cinco segundos un poquito", "extendido", "intencion_no_verificable"),
            ("Retrocede durante tres segundos hacia la derecha", "academico", "duracion_fuera_rango"),
            ("Avanza durante once segundos a la izquierda", "extendido", "duracion_fuera_rango"),
            ("Ve durante 499 ms hacia la izquierda", "extendido", "duracion_fuera_rango"),
            ("Durante un segundo, toca la bocina", "academico", "duracion_fuera_rango"),
        )
        for text, mode, diagnosis in cases:
            with self.subTest(text=text):
                adapter = AsyncMock()
                result, reason = await interpret_groq_text(adapter, text, set(NAMES), mode)
                self.assertEqual(reason, diagnosis)
                self.assertEqual((result.valido, result.codigo, result.duracion_ms), (False, None, 0))
                adapter.classify.assert_not_awaited()

    async def test_classifier_disagreement_rejects_and_diagonal_requires_effective_permissions(self):
        text = "Avanza durante 750 ms hacia la izquierda"
        self.assertEqual(parse_instruction(text), (5, 750))
        self.assertEqual(verify_intent(5, set(NAMES), text, "academico")[0].duracion_ms, 750)
        adapter = AsyncMock()
        adapter.classify.return_value = Intent(codigo=9)
        rejected, reason = await interpret_groq_text(adapter, text, set(NAMES), "academico")
        self.assertFalse(rejected.valido)
        self.assertEqual(reason, "discrepancia_semantica")
        self.assertEqual(verify_intent(5, {0, 1, 5}, text, "academico")[1], "sin_permiso")
