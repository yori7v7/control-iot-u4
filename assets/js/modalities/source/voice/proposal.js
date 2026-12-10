import { COMMANDS } from './config.js';
import { allowedDuration, isDirection, isPulse } from './command-controller.js';

export function checkedProposal(value, mode = 'academico') {
  if (!value || Object.keys(value).sort().join() !== 'codigo,duracion_ms,transcripcion,valido' ||
      typeof value.valido !== 'boolean' || typeof value.transcripcion !== 'string' ||
      value.transcripcion.length > 400 || (value.valido
        ? !Number.isInteger(value.codigo) || !Object.hasOwn(COMMANDS, value.codigo) ||
          !allowedDuration(value.codigo, value.duracion_ms, mode)
        : value.codigo !== null || value.duracion_ms !== 0)) throw new Error('JSON de interpretación inválido.');
  return value;
}

function normalize(text, courtesy) {
  if (text.includes('...') || text.includes('…')) return '';
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/^[\s.!¡]+|[\s.!¡]+$/g, '').replace(/\s+/g, ' ').replaceAll('’', "'")
    .replace(new RegExp('^' + courtesy + ',?\\s+|(?:,\\s*|\\s+)' + courtesy + '$|,\\s*' + courtesy + ',', 'g'), ' ')
    .trim().replace(/\s+/g, ' ');
}

function expand(pattern, parts) {
  return pattern.replace(/\{([a-zA-Z]+)\}/g, (_, token) => expand(parts[token], parts));
}

function wordValue(words, numbers) {
  const subtotal = part => part.split(' ').reduce((sum, word) => sum + (numbers[word] ?? 0), 0);
  const [head, tail] = words.split('mil');
  return tail === undefined ? subtotal(head) : (subtotal(head) || 1) * 1000 + subtotal(tail);
}

function composedCode(clause, parts, commands, syntax) {
  const opposition = new RegExp(syntax.opposition);
  const lateralOpposition = new RegExp(syntax.lateral_opposition);
  const lightReference = new RegExp('^(?:' + syntax.light_reference + ')$');

  function simpleCode(text) {
    const opposite = opposition.exec(text);
    const lateral = lateralOpposition.exec(text);
    if (opposite && lateral && lateral.index >= opposite[0].length) return [undefined, true];
    if (opposite) {
      text = text.slice(opposite[0].length);
      if (lightReference.test(text)) return [16, true];
    } else if (lateral) {
      const direction = lateral[1] === 'izquierda' ? 'derecha' : 'izquierda';
      text = (text.slice(0, lateral.index) + ' a la ' + direction).trimStart();
    }
    const code = commands.find(([, , pattern]) => new RegExp('^(?:' + expand(pattern, parts) + ')$').test(text))?.[0];
    return [opposite ? syntax.opposites[code] : code, Boolean(opposite || lateral)];
  }

  const [code] = simpleCode(clause);
  const arms = clause.split(' y ');
  if (arms.length !== 2) return code;
  const [first, firstOpposite] = simpleCode(arms[0]);
  const [second, secondOpposite] = simpleCode(arms[1]);
  const [longitudinal, lateral] = [1, 2].includes(first) ? [first, second] : [second, first];
  if ((firstOpposite || secondOpposite) && [1, 2].includes(longitudinal) && [4, 8].includes(lateral)) {
    const composed = longitudinal + lateral;
    return code === undefined || code === composed ? composed : undefined;
  }
  return code;
}

function commandWithFinalTime(clause, parts, timePattern) {
  if (timePattern.test(clause)) return clause;
  const lateral = new RegExp(' (' + expand(parts.left, parts) + '|' + expand(parts.right, parts) + ')$').exec(clause);
  if (!lateral) return clause;
  const head = clause.slice(0, lateral.index);
  const time = timePattern.exec(head);
  if (!time) return clause;
  return time[1] + lateral[0] + head.slice(time[1].length);
}

export function normalizeTimedDirection(text, { parts, syntax }) {
  const clause = normalize(text, syntax.courtesy).replace(new RegExp(syntax.directive), '');
  const time = new RegExp(syntax.time.replace('{number}', expand(syntax.word_amount, syntax.word_parts))
    .replaceAll('{digit}', syntax.digit));
  const normalized = commandWithFinalTime(clause, parts, time);
  return normalized === clause ? null : normalized;
}

export function textProposal(text, { parts, commands, syntax }, mode = 'academico') {
  const invalid = { valido: false, transcripcion: text, codigo: null, duracion_ms: 0 };
  let clause = normalize(text, syntax.courtesy).replace(new RegExp(syntax.directive), '');
  let duration;
  const timePattern = new RegExp(syntax.time.replace('{number}', expand(syntax.word_amount, syntax.word_parts))
    .replaceAll('{digit}', syntax.digit));
  clause = commandWithFinalTime(clause, parts, timePattern);
  const time = timePattern.exec(clause);
  if (time) {
    const [, directive, digits, decimal, word, spokenFraction, unit, half] = time;
    const fraction = spokenFraction ? spokenFraction.split(' ').map(digit => syntax.numbers[digit]).join('') : decimal;
    clause = directive;
    const amount = digits ? Number(digits) : wordValue(word, syntax.numbers);
    if (unit.startsWith('m')) {
      if (half || fraction || !Number.isInteger(amount)) return invalid;
      duration = amount;
    } else {
      if ((half || fraction) && ((half && fraction) || !Number.isInteger(amount))) return invalid;
      duration = amount * 1000 + Number((fraction ?? '').padEnd(3, '0')) + (half ? 500 : 0);
    }
  }
  clause = clause.replace(new RegExp('(?<!\\S)' + syntax.intensity + '(?!\\S)', 'g'), ' ').trim().replace(/\s+/g, ' ');
  const code = composedCode(clause, parts, commands, syntax);
  if (code === undefined || (duration !== undefined && !isDirection(code))) return invalid;
  duration ??= isDirection(code) && mode === 'extendido' ? 5000 : isPulse(code) ? 500 : 0;
  if (!allowedDuration(code, duration, mode)) return invalid;
  return { valido: true, transcripcion: text, codigo: code, duracion_ms: duration };
}
