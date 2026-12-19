import { cueAt, parseVtt } from './vtt';

const SRC = `WEBVTT

00:00:00.000 --> 00:00:05.700
Omar: Hello! My name is Omar. What's your name?

00:00:06.000 --> 00:00:11.700 align:center
Alex: <i>Hi!</i> My name is Alex.
`;

describe('vtt', () => {
  it('parses cues with times, settings and tags', () => {
    expect(parseVtt(SRC)).toEqual([
      { start: 0, end: 5.7, text: "Omar: Hello! My name is Omar. What's your name?" },
      { start: 6, end: 11.7, text: 'Alex: Hi! My name is Alex.' },
    ]);
  });
  it('finds the cue on screen, none in gaps', () => {
    const cues = parseVtt(SRC);
    expect(cueAt(cues, 1)?.text).toMatch(/^Omar/);
    expect(cueAt(cues, 5.8)).toBeNull();
    expect(cueAt(cues, 7)?.text).toMatch(/^Alex/);
  });
});
