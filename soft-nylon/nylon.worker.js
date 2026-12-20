"use strict";
/// <reference lib="webworker" />
const rate = 44100;
const channels = Array.from({ length: 16 }, (_, i) => i).filter(i => i !== 9);
const clamp = (x, l, h) => Math.min(h, Math.max(l, x));
let bank;
// The bank and the libraries as the page handed them over (nylonClient.ts: the page's own requests
// are kept offline by the practice app, a worker's are not), else fetched here beside this file
let given = null;
function getBank() {
    return bank ??= (given ? Promise.resolve(given.bank) : fetch('TimGM6mb.sf2').then((r) => {
        if (!r.ok)
            throw Error('TimGM6mb.sf2 unavailable: ' + r.status);
        return r.arrayBuffer();
    })).then((bytes) => {
        if (new TextDecoder().decode(bytes.slice(8, 12)) !== 'sfbk')
            throw Error('Invalid Soft Nylon bank');
        return bytes;
    }).catch((e) => { bank = undefined; throw e; });
}
function perform(notes, bpm) {
    const events = [];
    const busy = channels.map(() => -1);
    notes.forEach((v, i) => {
        const on = v.on, off = Math.max(on + .002, v.off - .006);
        let slot = i % channels.length;
        for (let k = 0; k < channels.length && busy[slot] > on; k++)
            slot = (slot + 1) % channels.length;
        if (busy[slot] > on)
            throw Error('Too many concurrent Soft Nylon voices');
        busy[slot] = off;
        const ch = channels[slot];
        const velocity = clamp(Math.round(v.velocity * (.86 + .065 * Math.cos(on * bpm / 60 * 2 * Math.PI) + .047 * Math.sin(2.4 * i))), 1, 127);
        const range = Math.max(7, ...v.points.map(p => Math.ceil(Math.abs(p.cents) / 100 + .01)));
        const wheel = (t, c) => events.push([t, 2, ch, clamp(Math.round(8192 + 8192 * c / (range * 100)), 0, 16383), 0]);
        const pts = v.points;
        events.push([on, 1, ch, range, 0], [on, 3, ch, v.key, velocity], [off, 0, ch, v.key, 0]);
        wheel(on, pts[0]?.cents ?? 0);
        for (let j = 1; j < pts.length; j++) {
            const p = pts[j - 1], r = pts[j];
            if (p.cents === r.cents)
                continue;
            const start = Math.max(on, j > 1 ? pts[j - 2].t : on, r.t - Math.max(.006, r.t - p.t));
            const steps = Math.max(5, Math.ceil((r.t - start) / .004));
            for (let k = 0; k <= steps; k++) {
                const f = k / steps;
                wheel(start + (r.t - start) * f, p.cents + (r.cents - p.cents) * f);
            }
        }
        for (const vib of v.vibratos) {
            for (let t = vib.from; t < Math.min(vib.to, off); t += .01) {
                let j = 0;
                while (pts[j + 1] && pts[j + 1].t <= t)
                    j++;
                const p = pts[j], r = pts[j + 1];
                if (r && p && p.cents !== r.cents)
                    continue;
                wheel(t, (p?.cents ?? 0) + Math.min(10, vib.vibrato.cents) * Math.sin((t - vib.from) * 31));
            }
        }
    });
    return events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}
function soften(pair, notes) {
    const envelope = new Float32Array(pair[0].length);
    for (const v of notes) {
        if (v.key > 59)
            continue;
        const end = Math.min(envelope.length, Math.floor((v.off + .08) * rate));
        for (let i = Math.max(0, Math.floor(v.on * rate)); i < end; i++) {
            const t = i / rate;
            envelope[i] = Math.max(envelope[i], (.16 + .51 * Math.exp(-(((t - v.on) / .035) ** 2))) * clamp((v.off + .08 - t) / .085, 0, 1));
        }
    }
    // First-order Butterworth low bands at 270 Hz and 115 Hz.
    const a = Math.tan(Math.PI * 270 / rate), b = Math.tan(Math.PI * 115 / rate);
    let peak = 0;
    for (const data of pair) {
        let prev = 0, low = 0, prev2 = 0, sub = 0;
        for (let i = 0; i < data.length; i++) {
            const x = data[i];
            low = (a * (x + prev) + (1 - a) * low) / (1 + a);
            prev = x;
            const z = x - envelope[i] * low;
            sub = (b * (z + prev2) + (1 - b) * sub) / (1 + b);
            prev2 = z;
            data[i] = z - .16 * sub;
            peak = Math.max(peak, Math.abs(data[i]));
        }
    }
    if (peak > 0)
        for (const data of pair)
            for (let i = 0; i < data.length; i++)
                data[i] *= .87 / peak;
}
async function renderNylon({ notes, bpm, end, dry }) {
    const count = Math.ceil((notes.reduce((n, v) => Math.max(n, v.off), end) + .5) * rate);
    if (!Number.isSafeInteger(count) || count <= 0)
        throw Error('Invalid duration');
    const pair = [new Float32Array(count), new Float32Array(count)];
    const data = await getBank();
    await JSSynth.waitForReady();
    const syn = new JSSynth.Synthesizer();
    syn.init(rate, { initialGain: .2, reverbActive: !dry, chorusActive: !dry });
    try {
        const id = await syn.loadSFont(data.slice(0));
        if (id < 0)
            throw Error('Could not load TimGM6mb');
        for (const ch of channels)
            syn.midiProgramSelect(ch, id, 0, 24);
        let pos = 0;
        function advance(to) {
            while (pos < to) {
                const next = Math.min(to, pos + 4096);
                syn.render(pair.map(c => c.subarray(pos, next)));
                pos = next;
            }
        }
        for (const [t, op, ch, n, v] of perform(notes, bpm)) {
            advance(Math.min(count, Math.round(t * rate)));
            if (op === 0)
                syn.midiNoteOff(ch, n);
            if (op === 1)
                syn.midiPitchWheelSensitivity(ch, n);
            if (op === 2)
                syn.midiPitchBend(ch, n);
            if (op === 3)
                syn.midiNoteOn(ch, n, v);
        }
        advance(count);
    }
    finally {
        syn.close();
    }
    soften(pair, notes);
    return pair;
}
let loaded = false;
let queue = Promise.resolve();
self.onmessage = (event) => {
    const data = event.data;
    if (data && data.libs) {
        given = data;
        return;
    }
    queue = queue.then(async () => {
        try {
            if (!loaded) {
                importScripts(...(given ? given.libs : ['libfluidsynth-2.4.6.js', 'js-synthesizer.min.js']));
                loaded = true;
            }
            const pair = await renderNylon(data);
            self.postMessage({ id: data.id, pair }, pair.map(c => c.buffer));
        }
        catch (e) {
            self.postMessage({ id: data.id, error: String(e) });
        }
    });
};
