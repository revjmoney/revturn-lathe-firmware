// SPDX-License-Identifier: GPL-3.0-or-later
// REVTURN by JMSCNC, Copyright (C) 2026 Rev. J. Money / JMSCNC (jmscnc.com).
// Licensed GPL-3.0-or-later; keep this attribution (GPLv3 section 7(b), see NOTICE.md).
//
// AUTO ARRANGE (Rev 2026-12-06: "auto find all the notes and put them on the right motor and not leave anything out").
// The rules that made the three-voice takes of 2026-12-05/06 sound right (tools/resonance/gen-gp-trio.mjs):
//   every track is classified: drums (channel 10), bass, lead, vocals (backing too), other parts.
//   X = the lead line, and EVERY other melodic part fills in wherever X rests (one note at a time), the whole line
//       shifted by octaves so it fits X (one octave down when the solos would pass the X max, never folded if avoidable).
//   With drums: Z = kick + snare (toms count as snare) as short out-and-back thumps (zDrumNotes), and the CHUCK plays
//       the bass line (lowest note, +3 octaves, repeated notes tied so C never reverses). The chuck carries a bass well.
//   No drums: Z = the bass, octave-shifted into the smooth 12..20 ipm band (slow Z bass at 1..5 ipm sounds horrible),
//       repeated notes tied (a reversal at accel 14 takes longer than an 8th note), centred on Z0 with a long box
//       (Rev: Z can move -2.5..+2.5 in); the CHUCK = vocals / backing vocals (+2 octaves) or the part left over.
import { monoLine, fitVoice, mergeShort, hzOf, isDrumTrack } from './voices.js';
import { rangeOf, zDrumNotes } from './build.js';
import { songProgram } from './midisong.js';

const BASS = /bass|basse|bajo/i;
const VOCAL = /vo[xc]|vocal|voice|voix|sing|choir|chant/i;
const BACKING = /back|choir|harm|chor|bgv/i;
const LEADNAME = /lead|melod|solo/i;
export const KICK = new Set([35, 36]);
export const SNARE = new Set([37, 38, 39, 40, 41, 43, 45, 47, 48, 50]);   // toms count as snare
export const Z_BAND = [12, 20];                                             // ipm: where Z sounds smooth (SBR12 rails, 16x)

const monoOf = (ns) => (ns.length ? new Set(ns.map((n) => n.t)).size / ns.length : 0);
const avgKey = (ns) => ns.reduce((s, n) => s + n.key, 0) / (ns.length || 1);
const score = (t) => monoOf(t.notes) * Math.min(t.notes.length, 400);

// kinds[i]: 'drums' | 'bass' | 'lead' | 'vocals' | 'part' | 'empty'
export function classify(song) {
  const T = song.tracks;
  const kinds = T.map((t) => (!t.notes.length ? 'empty' : isDrumTrack(t) ? 'drums' : null));
  const mel = T.map((t, i) => i).filter((i) => !kinds[i]);
  let bass = mel.find((i) => BASS.test(T[i].name));
  if (bass == null && mel.length > 1) {
    const low = [...mel].sort((a, b) => avgKey(T[a].notes) - avgKey(T[b].notes));
    if (avgKey(T[low[0]].notes) < avgKey(T[low[1]].notes) - 7) bass = low[0];
  }
  if (bass != null) kinds[bass] = 'bass';
  const rest = mel.filter((i) => i !== bass);
  const leadish = (i) => LEADNAME.test(T[i].name) || (VOCAL.test(T[i].name) && !BACKING.test(T[i].name));
  const pool = rest.filter((i) => !BACKING.test(T[i].name)).length ? rest.filter((i) => !BACKING.test(T[i].name)) : rest;
  const big = pool.filter((i) => T[i].notes.length >= 16).length ? pool.filter((i) => T[i].notes.length >= 16) : pool;
  const lead = [...big].sort((a, b) => score(T[b]) * (leadish(b) ? 2 : 1) - score(T[a]) * (leadish(a) ? 2 : 1))[0];
  for (const i of rest) kinds[i] = i === lead ? 'lead' : VOCAL.test(T[i].name) || BACKING.test(T[i].name) ? 'vocals' : 'part';
  return kinds;
}

// which track goes where. Returns { kinds, lead, fills, z, zDrums, drumTracks, chuck, chuckPick, chuckOct }
export function autoPlan(song, { from = 0, to = Infinity } = {}) {
  const T = song.tracks, kinds = classify(song);
  const idx = (k) => kinds.map((x, i) => (x === k ? i : -1)).filter((i) => i >= 0);
  const inWin = (n) => n.t >= from && n.t < to;
  const drumTracks = idx('drums').filter((i) => T[i].notes.some((n) => inWin(n) && (KICK.has(n.key) || SNARE.has(n.key))));
  const lead = idx('lead')[0] ?? null, bass = idx('bass')[0] ?? null;
  const others = [...idx('vocals'), ...idx('part')];
  // the chuck: the bass when Z plays drums; else vocals, else the part that would lose the most notes under the lead
  const leadNotes = lead != null ? T[lead].notes.filter(inWin) : [];
  const hidden = (i) => T[i].notes.filter((n) => inWin(n) && leadNotes.some((l) => l.t < n.t + n.dur && l.t + l.dur > n.t)).length;
  let chuck = null;
  if (drumTracks.length && bass != null) chuck = bass;
  else {
    const voc = idx('vocals').sort((a, b) => T[b].notes.length - T[a].notes.length)[0];
    chuck = voc ?? [...others].sort((a, b) => hidden(b) - hidden(a))[0] ?? null;
  }
  // Z: drums, else the bass, else the lowest part left
  let z = drumTracks.length ? null : bass;
  if (!drumTracks.length && z == null) z = others.filter((i) => i !== chuck).sort((a, b) => avgKey(T[a].notes) - avgKey(T[b].notes))[0] ?? null;
  if (drumTracks.length && bass != null && chuck !== bass) others.push(bass);      // never left out
  const fills = others.filter((i) => i !== chuck && i !== z).sort((a, b) => score(T[b]) - score(T[a]));
  const xLead = lead ?? fills.shift() ?? null;
  return { kinds, lead: xLead, fills, z, zDrums: drumTracks.length > 0, drumTracks, chuck,
    chuckPick: chuck === bass ? 'low' : 'high', chuckOct: chuck === bass ? 3 : kinds[chuck] === 'vocals' ? 2 : null };
}

// join back-to-back notes of the same pitch into one long note (a repeat would reverse the motor: a full stop).
// The swallowed notes still sound (held), so their ids go in `also`.
export function tieRepeats(notes, gap = 0.05) {
  const out = [];
  for (const n of [...notes].sort((a, b) => a.t - b.t)) {
    const p = out[out.length - 1];
    if (p && p.key === n.key && n.t - (p.t + p.dur) < gap) { p.dur = n.t + n.dur - p.t; p.also = [...(p.also ?? []), ...(n.id != null ? [n.id] : []), ...(n.also ?? [])]; }
    else out.push({ ...n });
  }
  return out;
}

// X: keep the written octave if it fits; else the nearest octave DOWN (solos past the X max), then up, that keeps every
// note under the X max with at least 90% above the X min (no folding); else fitVoice AUTO
export function fitX(line, m, transpose = 0) {
  const [lo, hi] = rangeOf(m, 'X');
  for (const o of line.length ? [0, -1, -2, -3, -4, 1, 2] : []) {
    const hz = line.map((n) => hzOf(n.key + transpose + 12 * o));
    if (Math.max(...hz) <= hi && hz.filter((f) => f >= lo).length >= 0.9 * hz.length) return fitVoice(line, lo, hi, transpose + 12 * o, false);
  }
  return fitVoice(line, lo, hi, transpose);
}

// Z bass: the octave shift that puts the most notes in the smooth band (notes over the Z max count against it)
export function bandShift(line, m, ax = 'Z', band = Z_BAND, transpose = 0) {
  let best = 0, bestScore = -Infinity;
  for (let o = -1; o <= 4; o++) {
    const ipm = line.map((n) => hzOf(n.key + transpose + 12 * o) / m.hz[ax]);
    const s = ipm.filter((v) => v >= band[0] && v <= band[1]).length - 2 * ipm.filter((v) => v > m.max[ax] * 0.99).length;
    if (s > bestScore) { bestScore = s; best = o; }
  }
  return best;
}

// the auto-arranged program (same result shape as midiSong, plus plan). opts: from, to, transpose, tempo, boxX, boxZ
// (drums), bassBoxZ (Z bass box, 2.4 in), zCenter (Z bass centre, 0), title
export function autoSong(song, m, { from = 0, to = Infinity, transpose = 0, tempo = 1, boxX = 0.6, boxZ = 0.3, bassBoxZ = 2.4, zCenter = 0, title = 'song', gap = 0.1 } = {}) {
  const win = { from, to: Math.min(to, song.length + 1) };
  const plan = autoPlan(song, win);
  if (plan.chuck != null && !(m.max.C > 0)) { plan.fills.push(plan.chuck); plan.chuck = null; }   // no chuck axis: it plays on X
  const T = song.tracks;
  const tag = (i) => T[i].notes.map((n, k) => ({ ...n, id: `${i}:${k}`, tr: i }))
    .filter((n) => n.t >= win.from && n.t < win.to).map((n) => ({ ...n, t: n.t - win.from, dur: Math.min(n.dur, win.to - n.t) }));
  // X: lead, then every fill part wherever X is free (gap/2 of air either side: small, so nothing that fits is left out)
  let xLine = plan.lead != null ? monoLine(tag(plan.lead), 'high') : [];
  for (const f of plan.fills) {
    const free = monoLine(tag(f), 'high').filter((n) => !xLine.some((x) => x.t < n.t + n.dur + gap / 2 && x.t + x.dur > n.t - gap / 2));
    xLine = [...xLine, ...free].sort((a, b) => a.t - b.t);
  }
  const X = fitX(xLine, m, transpose);
  // Z
  let Z = { notes: [], shift: 0, folded: 0 };
  const drums = new Map();
  if (plan.zDrums) {
    const hits = plan.drumTracks.flatMap((i) => tag(i).filter((n) => KICK.has(n.key) || SNARE.has(n.key)).map((n) => ({ t: n.t, piece: KICK.has(n.key) ? 'K' : 'S', tr: i })));
    const zs = zDrumNotes(hits, m, { beat: 60 / (song.bpm || 120) });
    for (const i of plan.drumTracks) drums.set(i, 0);
    const pool = [...hits];
    for (let k = 0; k < zs.length; k += 2) {                     // zDrumNotes keeps hits as out-and-back pairs
      const h = pool.findIndex((x) => Math.abs(x.t - zs[k].t) < 1e-9 && x.piece === zs[k].drum);
      if (h >= 0) { drums.set(pool[h].tr, drums.get(pool[h].tr) + 1); pool.splice(h, 1); }
    }
    Z = { notes: zs, shift: 0, folded: 0 };
  } else if (plan.z != null) {
    const line = monoLine(tag(plan.z), 'low');
    const [lo, hi] = rangeOf(m, 'Z');
    const fit = fitVoice(line, lo, hi, transpose + 12 * bandShift(line, m, 'Z', Z_BAND, transpose), false);
    Z = { ...fit, notes: mergeShort(tieRepeats(fit.notes), 0.25 * Math.sqrt(12 / m.acc.Z)) };
  }
  // C
  let C = { notes: [], shift: 0, folded: 0 };
  if (plan.chuck != null && m.max.C > 0) {
    const [lo, hi] = rangeOf(m, 'C');
    const line = monoLine(tag(plan.chuck), plan.chuckPick);
    const fit = plan.chuckOct != null ? fitVoice(line, lo, hi, transpose + 12 * plan.chuckOct, false) : fitVoice(line, lo, hi, transpose);
    C = { ...fit, notes: tieRepeats(fit.notes) };
  }
  const bassMode = !plan.zDrums && Z.notes.length > 0;
  const r = songProgram(song, m, win, { x: X, z: Z, c: C }, {
    tempo, boxX, title, drums, zLabel: plan.zDrums ? 'Z drums' : 'Z bass',
    boxZ: bassMode ? bassBoxZ : boxZ, zCenter: bassMode ? zCenter : null,
  });
  return { ...r, plan };
}
