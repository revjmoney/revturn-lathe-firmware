// SPDX-License-Identifier: GPL-3.0-or-later
// REVTURN by JMSCNC, Copyright (C) 2026 Rev. J. Money / JMSCNC (jmscnc.com).
// Licensed GPL-3.0-or-later; keep this attribution (GPLv3 section 7(b), see NOTICE.md).
//
// A loaded MIDI song -> lathe program. Each track plays on X (melody, highest note), Z (bass, lowest note), the
// CHUCK (C axis, highest note) or nothing. With a chuck track the program is the THREE-VOICE kind (buildTrio): C moves
// as an axis inside the same G1 lines as X and Z, so chuck notes never pause the slides (an M3/M4 S per note would:
// every spindle command flushes the planner). Without one it is the two-voice buildSong program, as before.
// Octaves: per track, null = AUTO (the voice is shifted by whole octaves to fit its motor); a number = that many
// octaves (bass and chuck often want +1 / +2), and then the voice keeps it: only notes outside the motor fold in.
import { monoLine, fitVoice, mergeShort, noteName } from './voices.js';
import { rangeOf, buildSong, buildTrio } from './build.js';

export const VOICE_NAMES = { x: 'X MELODY', z: 'Z BASS', c: 'CHUCK', off: 'OFF' };
const AX = { x: 'X', z: 'Z', c: 'C' };
const keyOf = (hz) => Math.round(69 + 12 * Math.log2(hz / 440));
// the motor's lowest / highest playable equal-tempered note (never one just outside the range)
const loKey = (hz) => Math.ceil(69 + 12 * Math.log2(hz / 440) - 1e-9), hiKey = (hz) => Math.floor(69 + 12 * Math.log2(hz / 440) + 1e-9);

// the notes of every track playing `role`, octave-shifted, cut to [from, to) and made one-note-at-a-time
export function voiceLine(song, roles, octaves, role, { from = 0, to = Infinity, pick = 'high' } = {}) {
  const idx = song.tracks.map((t, i) => i).filter((i) => roles[i] === role);
  const manual = idx.some((i) => octaves?.[i] != null);
  const notes = idx.flatMap((i) => song.tracks[i].notes.map((n, k) => ({ ...n, key: n.key + 12 * (octaves?.[i] ?? 0), id: `${i}:${k}`, tr: i })));
  const cut = notes.filter((n) => n.t >= from && n.t < to).map((n) => ({ ...n, t: n.t - from, dur: Math.min(n.dur, to - n.t) }));
  return { line: monoLine(cut, pick), manual, tracks: idx.length };
}

// NOTHING LEFT OUT: per track, how many of its notes (in the FROM / TO window) play on X / Z / C, how many of those are
// folded by an octave, and how many are dropped (under another note, too short, or a drum hit too close to the last).
// Notes carry id `<track>:<n>`; a tied note lists the notes it swallowed in `also` (they still sound, held).
// drums: Map track -> drum hits kept on Z.
export function trackUsage(song, { from = 0, to = Infinity } = {}, lines = {}, drums = new Map()) {
  const all = (list) => (list ?? []).flatMap((n) => (n.id != null ? [n.id, ...(n.also ?? [])] : []));
  const X = new Set(all(lines.x)), Z = new Set(all(lines.z)), C = new Set(all(lines.c));
  const F = new Set(all([...(lines.x ?? []), ...(lines.z ?? []), ...(lines.c ?? [])].filter((n) => n.folded)));
  return song.tracks.map((t, i) => {
    const ids = t.notes.map((n, k) => (n.t >= from && n.t < to ? `${i}:${k}` : null)).filter(Boolean);
    if (drums.has(i)) { const kept = drums.get(i); return { name: t.name, total: ids.length, x: 0, z: kept, c: 0, folded: 0, dropped: ids.length - kept, drums: true }; }
    let x = 0, z = 0, c = 0, folded = 0, used = 0;
    for (const id of ids) { const a = X.has(id), b = Z.has(id), d = C.has(id); x += a; z += b; c += d; folded += F.has(id); used += a || b || d; }
    return { name: t.name, total: ids.length, x, z, c, folded, dropped: ids.length - used };
  });
}

// where a fitted voice sits against what its motor can play: lowest / highest note, the motor range, folded and
// still-outside counts. Speeds in ipm (X, Z) or chuck rpm (C).
export function rangeReport(notes, m, ax) {
  const [lo, hi] = rangeOf(m, ax);
  const speed = (hz) => hz / m.hz[ax];
  const base = { ax, lo, hi, loSpeed: speed(lo), hiSpeed: speed(hi), max: m.max[ax], unit: ax === 'C' ? 'rpm' : 'ipm', count: notes.length };
  if (!notes.length) return { ...base, empty: true };
  const hzs = notes.map((n) => n.hz), a = Math.min(...hzs), b = Math.max(...hzs);
  return { ...base, empty: false, low: a, high: b, lowName: noteName(keyOf(a)), highName: noteName(keyOf(b)), lowSpeed: speed(a), highSpeed: speed(b),
    folded: notes.filter((n) => n.folded).length, outside: notes.filter((n) => n.outside).length };
}

export function rangeText(role, r, shift = 0) {
  const name = VOICE_NAMES[role];
  const f = (v) => (r.unit === 'rpm' ? v.toFixed(0) : v.toFixed(1));
  if (r.empty) return `${name}: no notes (motor plays ${noteName(loKey(r.lo))}..${noteName(hiKey(r.hi))}, max ${f(r.max)} ${r.unit})`;
  return `${name}: ${r.lowName}..${r.highName} = ${f(r.lowSpeed)}..${f(r.highSpeed)} ${r.unit}, motor plays ${noteName(loKey(r.lo))}..${noteName(hiKey(r.hi))} (max ${f(r.max)} ${r.unit})`
    + `${shift ? `, shifted ${shift > 0 ? '+' : ''}${shift}` : ''}${r.folded ? `, ${r.folded} folded` : ''}${r.outside ? `, ${r.outside} OUTSIDE` : ''}`;
}

// song = parseMidi(...); roles[i] in x / z / c / off; octaves[i] null (AUTO) or a whole number.
// Returns { ok: false, error } or { ok, lines, trio, seconds, warnings, notes: { x, z, c, len }, ranges, shifts, info }
export function midiSong(song, m, { roles = [], octaves = [], from = 0, to = Infinity, transpose = 0, ...opts } = {}) {
  const win = { from, to: Math.min(to, song.length + 1) };
  const voice = (role, pick) => {
    const v = voiceLine(song, roles, octaves, role, { ...win, pick });
    const [lo, hi] = rangeOf(m, AX[role]);
    return fitVoice(v.line, lo, hi, transpose, !v.manual);
  };
  const mel = voice('x', 'high'), bass = voice('z', 'low');
  const chuck = roles.includes('c') && m.max.C > 0 ? voice('c', 'high') : { notes: [], shift: 0, folded: 0 };
  const z = { ...bass, notes: mergeShort(bass.notes, 0.25 * Math.sqrt(12 / m.acc.Z)) };
  return songProgram(song, m, win, { x: mel, z, c: chuck }, opts);
}

// fitted voices { x, z, c: { notes, shift, folded } } -> the program, ranges, per-track usage and a one-line summary.
// A chuck voice makes the three-voice kind (buildTrio). zCenter (a number): first move Z to that work position (G90),
// play around it, and end there (for a long Z box). zLabel names what Z plays (bass, or drums).
export function songProgram(song, m, win, v, { tempo = 1, boxX = 0.6, boxZ = 0.3, dolphin = false, title = 'song', zCenter = null, zLabel = 'Z bass', drums = new Map() } = {}) {
  const { x: mel, z: bass, c: chuck } = v;
  const trio = chuck.notes.length > 0;
  if (!mel.notes.length && !bass.notes.length && !trio) return { ok: false, error: 'Nothing to play in that section: pick tracks or change FROM / TO' };
  const box = { boxX, boxZ, tempo, title };
  const s = trio ? buildTrio(mel.notes, bass.notes, chuck.notes, m, box) : buildSong(mel.notes, bass.notes, m, { ...box, dolphin });
  let lines = s.lines;
  if (zCenter != null) lines = [lines[0], 'G90 G20', `G1 Z${Number(zCenter).toFixed(4)} F20`, ...lines.slice(1)];
  const ranges = { x: rangeReport(mel.notes, m, 'X'), z: rangeReport(bass.notes, m, 'Z'), c: rangeReport(chuck.notes, m, 'C') };
  const shifts = { x: mel.shift, z: bass.shift, c: chuck.shift };
  const seconds = s.seconds + (!trio && dolphin ? 4 : 0);
  const part = (label, n, vv) => (n ? `${label} ${n} notes${vv.folded ? `, ${vv.folded} folded` : ''}${vv.shift ? `, shifted ${vv.shift > 0 ? '+' : ''}${vv.shift}` : ''}` : `${label} off`);
  const info = [part('X melody', mel.notes.length, mel), part(zLabel, bass.notes.length, bass), ...(trio ? [part('chuck', chuck.notes.length, chuck)] : [])].join('; ')
    + `; about ${Math.round(seconds)} s${trio ? ' (three voices: the chuck turns, no dolphin intro)' : ''}`
    + `${zCenter != null ? `; starts by moving Z to Z${zCenter} (work), Z box +-${boxZ} in` : ''}${s.warnings.length ? `; ${s.warnings.join('; ')}` : ''}`;
  const usage = trackUsage(song, win, { x: mel.notes, z: bass.notes, c: chuck.notes }, drums);
  return { ok: true, lines, trio, seconds, warnings: s.warnings, info, ranges, shifts, usage,
    notes: { x: mel.notes, z: bass.notes, c: chuck.notes, len: Math.max(1, win.to - win.from) } };
}
