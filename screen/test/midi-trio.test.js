// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-or-later
// REVTURN by JMSCNC, Copyright (C) 2026 Rev. J. Money / JMSCNC (jmscnc.com).
// Licensed GPL-3.0-or-later; keep this attribution (GPLv3 section 7(b), see NOTICE.md).
//
// MIDI -> three voices (2026-12-05): pick a MIDI track for X, Z and the CHUCK, with per-track octave shifts.
// Fixtures are public-domain notes only (Ode to Joy, Beethoven).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseMidi, writeMidi } from '../src/music/midi.js';
import { monoLine, fitVoice, mergeShort } from '../src/music/voices.js';
import { machineFrom, rangeOf, buildSong } from '../src/music/build.js';
import { midiSong, voiceLine, rangeReport, rangeText } from '../src/music/midisong.js';
import { startApp } from '../src/app.js';
import { registerMusic } from '../src/ui/music.js';
import { FakeLink } from './helpers/fake-link.js';

const ode = [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62];
const tracks = [
  { name: 'melody', ch: 0, notes: ode.map((key, i) => ({ t: i, dur: 0.9, key })) },
  { name: 'bass', ch: 1, notes: [48, 43, 48, 43].map((key, i) => ({ t: i * 4, dur: 4, key })) },
  { name: 'harmony', ch: 2, notes: ode.map((key, i) => ({ t: i, dur: 0.9, key: key - 3 })) },
  { name: 'drums', ch: 9, notes: [0, 1, 2, 3].map((b) => ({ t: b, dur: 0.1, key: b % 2 ? 38 : 36 })) },
];
const song = parseMidi(writeMidi(tracks, { bpm: 120 }));
// the live REVTURN settings, 2026-12-05
const LIVE = machineFrom(new Map([[100, '800'], [110, '1016'], [120, '50'], [102, '966'], [112, '650'], [122, '14'], [103, '6.667'], [113, '162000'], [123, '1500']]));
const g1 = (lines) => lines.filter((l) => /^(N\d+ )?G1 /.test(l));
const word = (l, a) => { const m = new RegExp(`${a}(-?[\\d.]+)`).exec(l); return m ? Number(m[1]) : 0; };

describe('MIDI three voices: midiSong', () => {
  it('with no chuck track it is the same two-voice program as before (byte for byte)', () => {
    const roles = ['x', 'z', 'off', 'off'];
    const r = midiSong(song, LIVE, { roles, from: 0, to: 60, dolphin: true, title: 'ode.mid' });
    // the old SONG path, written out
    const pick = (role) => song.tracks.filter((t, i) => roles[i] === role).flatMap((t) => t.notes);
    const cut = (ns) => ns.filter((n) => n.t < 60).map((n) => ({ ...n, dur: Math.min(n.dur, 60 - n.t) }));
    const [xl, xh] = rangeOf(LIVE, 'X'), [zl, zh] = rangeOf(LIVE, 'Z');
    const mel = fitVoice(monoLine(cut(pick('x')), 'high'), xl, xh, 0);
    const bass = fitVoice(monoLine(cut(pick('z')), 'low'), zl, zh, 0);
    const old = buildSong(mel.notes, mergeShort(bass.notes, 0.25 * Math.sqrt(12 / LIVE.acc.Z)), LIVE, { boxX: 0.6, boxZ: 0.3, tempo: 1, dolphin: true, title: 'ode.mid' });
    expect(r.trio).toBe(false);
    expect(r.lines).toEqual(old.lines);
    expect(r.lines[1]).toBe('G20 G7 G91 G94');
  });

  it('a CHUCK track makes a three-voice program: C rides in the same G1 lines, never M3/M4/S', () => {
    const r = midiSong(song, LIVE, { roles: ['x', 'z', 'c', 'off'], title: 'ode' });
    expect(r.trio).toBe(true);
    expect(r.notes.c.length).toBeGreaterThan(5);
    expect(r.lines[1]).toBe('M5');
    expect(r.lines[2]).toBe('G21 G7 G91 G94');
    expect(r.lines.slice(-2)).toEqual(['G90 G20', 'M30']);
    // no spindle commands: each would flush the planner and pause the slides
    expect(r.lines.some((l) => /\b(M3|M4)\b|\bS\d/.test(l))).toBe(false);
    // chuck words share lines with X/Z words while the melody plays
    const shared = g1(r.lines).filter((l) => /C-?\d/.test(l) && /[XZ]-?\d/.test(l));
    expect(shared.length).toBeGreaterThan(5);
    // the slides come back to the start, the chuck ends on a whole turn
    const sum = (a) => g1(r.lines).reduce((s, l) => s + word(l, a), 0);
    expect(Math.abs(sum('X'))).toBeLessThan(0.01);
    expect(Math.abs(sum('Z'))).toBeLessThan(0.01);
    const turns = sum('C') / 360;
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-4);
    expect(r.info).toMatch(/chuck \d+ notes/);
    expect(r.info).toMatch(/the chuck turns, no dolphin intro/); // buildTrio has no dolphin
  });

  it('the chuck pitch is F = rpm x 360 (10 Hz per chuck rpm at the live 4x)', () => {
    // a chuck-only song: every slice is a C-only move at F deg/min
    const r = midiSong(song, LIVE, { roles: ['off', 'off', 'c', 'off'], octaves: [null, null, 0, null] });
    const first = g1(r.lines)[0];
    const hz = r.notes.c[0].hz;
    expect(word(first, 'F')).toBe(Math.round((hz / LIVE.hz.C) * 360));
    expect(LIVE.hz.C).toBeCloseTo(10, 2);
  });

  it('a +1 / +2 octave on the chuck track doubles / quadruples the chuck speed (and AUTO does not undo it)', () => {
    const at = (o) => midiSong(song, LIVE, { roles: ['off', 'off', 'c', 'off'], octaves: [null, null, o, null] });
    const f0 = word(g1(at(0).lines)[0], 'F'), f1 = word(g1(at(1).lines)[0], 'F'), f2 = word(g1(at(2).lines)[0], 'F');
    expect(f1 / f0).toBeCloseTo(2, 2);
    expect(f2 / f0).toBeCloseTo(4, 2);
  });

  it('a bass +1 octave is kept; a shift past the motor folds those notes back in (no silent re-shift)', () => {
    const base = midiSong(song, LIVE, { roles: ['x', 'z', 'off', 'off'], octaves: [null, 0, null, null] });
    const up = midiSong(song, LIVE, { roles: ['x', 'z', 'off', 'off'], octaves: [null, 1, null, null] });
    expect(up.notes.z[0].hz / base.notes.z[0].hz).toBeCloseTo(2, 5);
    // +3 octaves: C6 is above the Z max (25.6 ipm = 654 Hz): folded down, not shifted back as a whole
    const far = midiSong(song, LIVE, { roles: ['x', 'z', 'off', 'off'], octaves: [null, 3, null, null] });
    expect(far.ranges.z.folded).toBeGreaterThan(0);
    expect(Math.max(...far.notes.z.map((n) => n.hz))).toBeLessThanOrEqual(rangeOf(LIVE, 'Z')[1]);
    expect(far.shifts.z).toBe(0);
  });

  it('AUTO shifts a too-low bass up by octaves to fit Z, as before', () => {
    const lowSong = parseMidi(writeMidi([{ name: 'low', ch: 0, notes: [28, 31, 33].map((key, i) => ({ t: i, dur: 1, key })) }]));
    const r = midiSong(lowSong, LIVE, { roles: ['z'] });
    expect(r.shifts.z).toBeGreaterThan(0);
    expect(r.ranges.z.outside).toBe(0);
  });

  it('voiceLine merges every track on one role and cuts the FROM / TO window', () => {
    const v = voiceLine(song, ['x', 'off', 'x', 'off'], [], 'x', { from: 2, to: 5, pick: 'high' });
    expect(v.tracks).toBe(2);
    expect(v.manual).toBe(false);
    expect(v.line[0].t).toBe(0);
    expect(v.line.every((n) => n.t + n.dur <= 3 + 1e-9)).toBe(true);
    expect(v.line.map((n) => n.key)).toEqual([67, 65, 64, 62, 60, 60]); // 2..5 s = beats 4..10 at 120 bpm; the melody (above the harmony) wins
  });

  it('range report: lowest / highest note against the motor, in ipm or chuck rpm', () => {
    const r = midiSong(song, LIVE, { roles: ['x', 'z', 'c', 'off'], octaves: [null, null, 1, null] });
    expect(r.ranges.x.lowName).toBe('C4');
    expect(r.ranges.x.highName).toBe('G4');
    expect(r.ranges.c.unit).toBe('rpm');
    expect(r.ranges.c.highSpeed).toBeCloseTo(65.9, 0); // E5 = 659 Hz = 66 rpm at 10 Hz per rpm
    const t = rangeText('c', r.ranges.c, r.shifts.c);
    expect(t).toMatch(/^CHUCK: A4\.\.E5 = \d+\.\.\d+ rpm, motor plays .* \(max 450 rpm\)$/);
    // motor limits name only notes it can really play: Z tops out at 647 Hz = D#5 (E5 659 Hz folds), X starts at 42.3 Hz = F1
    expect(rangeText('z', r.ranges.z)).toMatch(/motor plays G#1\.\.D#5 \(max 25\.6 ipm\)/);
    expect(rangeText('x', r.ranges.x)).toMatch(/motor plays F1\.\.G#5 /);
    expect(rangeText('x', rangeReport([], LIVE, 'X'))).toMatch(/X MELODY: no notes \(motor plays .* max 40\.0 ipm\)/);
  });

  it('nothing picked: a clear error', () => {
    expect(midiSong(song, LIVE, { roles: ['off', 'off', 'off', 'off'] })).toMatchObject({ ok: false });
  });
});

describe('MUSIC window: CHUCK track, octaves, range preview, download', () => {
  let root, link, app, music, sent;
  const $ = (s) => root.querySelector(s);
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const pick = (sel, value) => { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })); };
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById('app');
    link = new FakeLink(); sent = [];
    const fetchImpl = async (url, o = {}) => {
      if (o.method === 'POST') sent.push(o.body.get('file').name.replace(/^\//, ''));
      return { ok: true, json: async () => ({ files: sent.map((name) => ({ name })) }), text: async () => '{}' };
    };
    app = startApp(root, link, { host: 'lathe', fetchImpl });
    music = registerMusic(app);
    link.setConnected(true);
    link.status('<Idle|MPos:0,0,0,0>');
    click($('[data-mode="MUSIC"]'));
    click(root.querySelector('[data-mtab="SONG"]'));
    music.loadMidi(writeMidi(tracks), 'ode.mid');
    // MANUAL PICKS (starts from the auto plan), then melody X, bass Z, harmony off
    click(root.querySelector('[data-arrange="manual"]'));
    pick(root.querySelector('[data-role="1"]'), 'z'); pick(root.querySelector('[data-oct="1"]'), 'A');
    pick(root.querySelector('[data-role="2"]'), 'off');
  });
  afterEach(() => { app.stop(); vi.useRealTimers(); });

  it('every melodic track can play X, Z, CHUCK or off, with an octave pick (AUTO first)', () => {
    const roles = [...root.querySelectorAll('[data-role]')];
    expect([...roles[0].options].map((o) => o.value)).toEqual(['x', 'z', 'c', 'off']);
    expect([...roles[3].options].map((o) => o.value)).toEqual(['off']); // drums
    const oct = root.querySelector('[data-oct="1"]');
    expect([...oct.options].map((o) => o.textContent)).toEqual(['AUTO', '-3', '-2', '-1', '0', '+1', '+2', '+3']);
    expect(oct.value).toBe('A');
    expect(root.querySelector('[data-oct="3"]')).toBeNull();
  });

  it('shows each voice range against its motor, and the chuck row once a track plays on it', () => {
    expect(root.querySelector('[data-mrange="x"]').textContent).toMatch(/X MELODY: C4\.\.G4/);
    expect(root.querySelector('[data-mrange="c"]')).toBeNull();
    pick(root.querySelector('[data-role="2"]'), 'c');
    pick(root.querySelector('[data-oct="2"]'), '2');
    expect(root.querySelector('[data-mrange="c"]').textContent).toMatch(/CHUCK: A5\.\.E6 = .* rpm/);
    expect(root.querySelector('[data-msum]').textContent).toMatch(/chuck \d+ notes/);
  });

  it('GO with a CHUCK track previews a three-voice program; GO again sends music.nc and runs it', async () => {
    pick(root.querySelector('[data-role="2"]'), 'c');
    click($('[data-go]')); await vi.advanceTimersByTimeAsync(20);
    const code = root.querySelector('[data-mcode]').textContent;
    expect(code).toMatch(/G21 G7 G91 G94/);
    expect(code).toMatch(/ C-?\d/);
    expect(code).not.toMatch(/\bM3\b|\bM4\b/);
    click($('[data-go]')); await vi.advanceTimersByTimeAsync(20);
    expect(sent).toContain('music.nc');
    expect(link.lines).toContain('$F=/music.nc');
  });

  it('DOWNLOAD .nc saves the previewed program as a file named after the MIDI', async () => {
    const blobs = [];
    const create = vi.fn((b) => { blobs.push(b); return 'blob:x'; });
    const orig = { c: URL.createObjectURL, r: URL.revokeObjectURL };
    URL.createObjectURL = create; URL.revokeObjectURL = () => {};
    const clicked = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { clicked.push(this.download); });
    try {
      pick(root.querySelector('[data-role="2"]'), 'c');
      click($('[data-go]')); await vi.advanceTimersByTimeAsync(20);
      click(root.querySelector('[data-mdl]'));
      expect(clicked).toEqual(['ode.nc']);
      const text = await blobs[0].text();
      expect(text).toBe(root.querySelector('[data-mcode]').textContent + '\n');
      expect(text).toMatch(/three voices/);
    } finally { spy.mockRestore(); URL.createObjectURL = orig.c; URL.revokeObjectURL = orig.r; }
  });
});
