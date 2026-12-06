// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-or-later
// REVTURN by JMSCNC, Copyright (C) 2026 Rev. J. Money / JMSCNC (jmscnc.com).
// Licensed GPL-3.0-or-later; keep this attribution (GPLv3 section 7(b), see NOTICE.md).
//
// AUTO ARRANGE (Rev 2026-12-06: "auto find all the notes and put them on the right motor and not leave anything out").
// Fixtures are made-up parts around Ode to Joy (public domain).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseMidi, writeMidi } from '../src/music/midi.js';
import { hzOf } from '../src/music/voices.js';
import { machineFrom, rangeOf } from '../src/music/build.js';
import { classify, autoPlan, autoSong, tieRepeats, fitX, bandShift, Z_BAND } from '../src/music/autoarrange.js';
import { trackUsage } from '../src/music/midisong.js';
import { startApp } from '../src/app.js';
import { registerMusic } from '../src/ui/music.js';
import { FakeLink } from './helpers/fake-link.js';

// beats at 120 bpm: 1 beat = 0.5 s
const ode = [64, 64, 65, 67, 67, 65, 64, 62];
const melody = [...ode.map((key, i) => ({ t: i, dur: 0.9, key })), ...ode.map((key, i) => ({ t: 16 + i, dur: 0.9, key }))];
const riff = Array.from({ length: 16 }, (_, i) => ({ t: i, dur: 0.9, key: [55, 57, 59, 60][i % 4] }));   // 8 under the melody, 8 in its rest
const bassKeys = [28, 28, 28, 28, 33, 33, 33, 33, 35, 35, 35, 35];                                      // E1 A1 B1, repeated
const bass = Array.from({ length: 24 }, (_, i) => ({ t: i, dur: 1, key: bassKeys[i % 12] }));
const backing = [60, 62, 64, 62].flatMap((key, i) => [{ t: i * 6, dur: 4, key }]);
const drumNotes = Array.from({ length: 24 }, (_, i) => [{ t: i, dur: 0.1, key: i % 2 ? 38 : 36 }, { t: i + 0.5, dur: 0.1, key: 42 }]).flat();
const T = (name, ch, notes) => ({ name, ch, notes });
const full = parseMidi(writeMidi([T('Lead Vocal', 0, melody), T('Guitar riff', 1, riff), T('Bass', 2, bass), T('Backing vocals', 3, backing), T('Drums', 9, drumNotes)]));
const noDrums = parseMidi(writeMidi([T('Lead Vocal', 0, melody), T('Guitar riff', 1, riff), T('Bass', 2, bass), T('Backing vocals', 3, backing)]));
const LIVE = machineFrom(new Map([[100, '800'], [110, '1016'], [120, '50'], [102, '966'], [112, '650'], [122, '14'], [103, '6.667'], [113, '162000'], [123, '1500']]));
const g1 = (lines) => lines.filter((l) => /^(N\d+ )?G1 /.test(l));
const word = (l, a) => { const m = new RegExp(`${a}(-?[\\d.]+)`).exec(l); return m ? Number(m[1]) : 0; };

describe('auto arrange: who plays what', () => {
  it('classifies drums, bass, lead, vocals and other parts', () => {
    expect(classify(full)).toEqual(['lead', 'part', 'bass', 'vocals', 'drums']);
  });
  it('a bass with no name is the lowest track, well under the rest', () => {
    const s = parseMidi(writeMidi([T('Piano', 0, melody), T('Left hand', 1, bass)]));
    expect(classify(s)).toEqual(['lead', 'bass']);
  });
  it('with drums: Z = kick/snare, chuck = the bass (+3, lowest note), every other part fills X', () => {
    const p = autoPlan(full);
    expect(p.zDrums).toBe(true);
    expect(p.drumTracks).toEqual([4]);
    expect(p.lead).toBe(0);
    expect(p.chuck).toBe(2);
    expect(p.chuckPick).toBe('low');
    expect(p.chuckOct).toBe(3);
    expect(p.fills.sort()).toEqual([1, 3]);
  });
  it('no drums: Z = the bass, chuck = the backing vocals (+2), the guitar fills X', () => {
    const p = autoPlan(noDrums);
    expect(p.zDrums).toBe(false);
    expect(p.z).toBe(2);
    expect(p.chuck).toBe(3);
    expect(p.chuckOct).toBe(2);
    expect(p.fills).toEqual([1]);
  });
});

describe('auto arrange: the program', () => {
  it('with drums: X lead + fills, Z drum thumps, chuck bass tied (never reverses), no spindle commands', () => {
    const r = autoSong(full, LIVE, { title: 'test' });
    expect(r.ok).toBe(true);
    expect(r.trio).toBe(true);
    expect(r.lines.some((l) => /\b(M3|M4)\b|\bS\d/.test(l))).toBe(false);
    // the chuck bass: +3 octaves (E1 41 Hz -> E4 330 Hz = 33 rpm), no two same-pitch notes back to back
    expect(r.notes.c[0].hz).toBeCloseTo(hzOf(28 + 36), 3);
    for (let k = 1; k < r.notes.c.length; k++) {
      const a = r.notes.c[k - 1], b = r.notes.c[k];
      if (b.t - (a.t + a.dur) < 0.05) expect(b.key).not.toBe(a.key);
    }
    expect(r.notes.c.length).toBe(6);                    // 24 bass notes tied into 6 held notes
    // the riff plays in the melody's rest
    const riffOnX = r.notes.x.filter((n) => n.tr === 1);
    expect(riffOnX.length).toBe(8);
    expect(riffOnX.every((n) => n.t >= 4 - 1e-9 && n.t < 8)).toBe(true);
    expect(r.info).toMatch(/Z drums \d+ notes/);
  });

  it('NOTHING LEFT OUT: per track usage adds up, tied notes count as played, drums count kept hits', () => {
    const r = autoSong(full, LIVE);
    const [lead, gtr, bs, back, drums] = r.usage;
    expect(lead).toMatchObject({ total: 16, x: 16, dropped: 0 });
    expect(gtr).toMatchObject({ total: 16, x: 8, dropped: 8 });  // the 8 under the melody cannot play on a one-note motor
    expect(bs).toMatchObject({ total: 24, c: 24, dropped: 0 });   // held (tied) notes are played
    expect(back.x + back.dropped).toBe(back.total);
    expect(drums.drums).toBe(true);
    expect(drums.total).toBe(48);
    expect(drums.z).toBeGreaterThan(0);
    expect(drums.z + drums.dropped).toBe(48);                    // hats can't play, close hits are dropped
    for (const u of r.usage) expect(u.dropped).toBeGreaterThanOrEqual(0);
  });

  it('no drums: Z bass 3 octaves up in the smooth 12..20 ipm band, tied, centred on Z0 with a long box', () => {
    const r = autoSong(noDrums, LIVE, { bassBoxZ: 2.4, zCenter: 0 });
    const ipm = r.notes.z.map((n) => n.hz / LIVE.hz.Z);
    expect(Math.min(...ipm)).toBeGreaterThanOrEqual(Z_BAND[0]);
    expect(Math.max(...ipm)).toBeLessThanOrEqual(Z_BAND[1]);
    expect(r.notes.z.length).toBe(6);                    // 24 notes, ties -> 6
    expect(r.lines.slice(1, 3)).toEqual(['G90 G20', 'G1 Z0.0000 F20']);
    expect(r.info).toMatch(/starts by moving Z to Z0 \(work\), Z box \+-2\.4 in/);
    // Z stays inside +-2.4 in around Z0 (trio programs are in mm)
    let z = 0, maxZ = 0;
    for (const l of g1(r.lines).slice(1)) { z += word(l, 'Z'); maxZ = Math.max(maxZ, Math.abs(z)); }
    expect(maxZ).toBeLessThanOrEqual(2.4 * 25.4 + 1e-6);
    expect(Math.abs(z)).toBeLessThan(0.01);
    // the backing vocals on the chuck, +2 octaves
    expect(r.notes.c[0].hz).toBeCloseTo(hzOf(60 + 24), 3);
    expect(r.usage[3]).toMatchObject({ c: 4, dropped: 0 });
  });

  it('X: the whole line goes an octave down when a solo would pass the X max (no folding)', () => {
    const line = [60, 72, 84, 88].map((key, i) => ({ t: i, dur: 1, key }));
    const f = fitX(line, LIVE);
    expect(f.shift).toBe(-12);
    expect(f.folded).toBe(0);
    expect(Math.max(...f.notes.map((n) => n.hz))).toBeLessThanOrEqual(rangeOf(LIVE, 'X')[1]);
  });

  it('bandShift puts a low bass where Z is smooth', () => {
    const line = [28, 33, 35].map((key, i) => ({ t: i, dur: 1, key }));
    expect(bandShift(line, LIVE)).toBe(3);
  });

  it('tieRepeats joins same-pitch notes back to back and remembers what it swallowed', () => {
    const t = tieRepeats([{ t: 0, dur: 1, key: 40, id: 'a' }, { t: 1, dur: 1, key: 40, id: 'b' }, { t: 2, dur: 1, key: 41, id: 'c' }]);
    expect(t).toHaveLength(2);
    expect(t[0]).toMatchObject({ t: 0, dur: 2, also: ['b'] });
    const u = trackUsage({ tracks: [{ name: 'x', notes: [{ t: 0 }, { t: 1 }, { t: 2 }] }] }, {}, { z: [{ id: '0:0', also: ['0:1'] }] });
    expect(u[0]).toMatchObject({ total: 3, z: 2, dropped: 1 });
  });

  it('no chuck axis: the chuck part plays on X instead of being left out', () => {
    const m = { ...LIVE, max: { ...LIVE.max, C: 0 } };
    const r = autoSong(noDrums, m);
    expect(r.trio).toBe(false);
    expect(r.plan.chuck).toBe(null);
    expect(r.plan.fills).toContain(3);                   // tried on X (here it is always under the melody or the riff)
    expect(r.usage[3].x + r.usage[3].dropped).toBe(r.usage[3].total);
  });
});

describe('MUSIC window: AUTO ARRANGE', () => {
  let root, link, app, music;
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById('app');
    link = new FakeLink();
    const fetchImpl = async () => ({ ok: true, json: async () => ({ files: [] }), text: async () => '{}' });
    app = startApp(root, link, { host: 'lathe', fetchImpl });
    music = registerMusic(app);
    link.setConnected(true);
    link.status('<Idle|MPos:0,0,0,0>');
    click(root.querySelector('[data-mode="MUSIC"]'));
    click(root.querySelector('[data-mtab="SONG"]'));
    music.loadMidi(writeMidi([T('Lead Vocal', 0, melody), T('Guitar riff', 1, riff), T('Bass', 2, bass), T('Backing vocals', 3, backing), T('Drums', 9, drumNotes)]), 'demo.mid');
  });
  afterEach(() => { app.stop(); vi.useRealTimers(); });

  it('opens auto-arranged: what each track plays, where its notes went, and a nothing-left-out total', () => {
    expect(root.querySelector('[data-arrange="auto"]').classList.contains('on')).toBe(true);
    expect(root.querySelector('[data-role]')).toBeNull();
    const plays = [...root.querySelectorAll('[data-plays]')].map((td) => td.textContent);
    expect(plays).toEqual(['LEAD > X', 'PART > X FILL', 'BASS > CHUCK +3 oct', 'VOCALS > X FILL', 'DRUMS > Z KICK/SNARE']);
    expect(root.querySelector('[data-used="0"]').textContent).toBe('X 16');
    expect(root.querySelector('[data-used="1"]').textContent).toBe('X 8, 8 DROPPED');
    expect(root.querySelector('[data-used="2"]').textContent).toBe('C 24');
    expect(root.querySelector('[data-used="3"]').textContent).toBe('4 DROPPED');   // always under the melody or the riff
    expect(root.querySelector('[data-used="3"]').classList.contains('bad')).toBe(true);
    expect(root.querySelector('[data-mleft]').textContent).toMatch(/^\d+ of 108 notes play \(X \d+, Z \d+, C 24\); \d+ dropped/);
    expect(root.querySelector('[data-mrange="c"]').textContent).toMatch(/CHUCK: E4\.\.B4/);
  });

  it('MANUAL PICKS starts from the auto plan and keeps the per-track overrides', () => {
    click(root.querySelector('[data-arrange="manual"]'));
    expect([...root.querySelectorAll('[data-role]')].map((s) => s.value)).toEqual(['x', 'x', 'c', 'x', 'off']);
    expect(root.querySelector('[data-oct="2"]').value).toBe('3');
    click(root.querySelector('[data-arrange="auto"]'));
    expect(root.querySelector('[data-role]')).toBeNull();
  });

  it('GO previews the auto-arranged three-voice program', async () => {
    click(root.querySelector('[data-go]')); await vi.advanceTimersByTimeAsync(20);
    expect(root.querySelector('[data-mprev]').hidden).toBe(false);
    expect(root.querySelector('[data-mcode]').textContent).toMatch(/three voices/);
  });
});

describe('auto arrange: X keeps the written octave when it fits', () => {
  it('a melody inside the X range is not shifted', () => {
    const f = fitX([60, 64, 67].map((key, i) => ({ t: i, dur: 1, key })), LIVE);
    expect(f.shift).toBe(0);
  });
  it('a line too low for X goes up', () => {
    const f = fitX([24, 26, 28].map((key, i) => ({ t: i, dur: 1, key })), LIVE);
    expect(f.shift).toBeGreaterThan(0);
    expect(f.folded).toBe(0);
  });
});
