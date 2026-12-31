import type { Glyph, Role } from '../scene/scene.types';

export interface Theme {
  readonly paper: string;
  readonly dot: string;
  readonly card: string;
  readonly ink: string;
  readonly soft: string;
  readonly line: string;
  readonly box: string;
  /** Кто обращается к выбранному и к кому оно само. */
  readonly ways: { readonly in: string; readonly out: string };
  readonly roles: Record<
    Role,
    {
      readonly fill: string;
      readonly on: string;
      readonly line: string;
      readonly tint: string;
    }
  >;
}

export const LIGHT: Theme = {
  paper: '#e9eef0',
  dot: '#cbd5d9',
  card: '#ffffff',
  ink: '#14232b',
  soft: '#566973',
  line: '#9fb0b8',
  box: '#f6f9fa',
  ways: { in: '#17803d', out: '#2563d9' },
  roles: {
    person: {
      fill: '#e2502b',
      on: '#ffffff',
      line: '#e2502b',
      tint: '#fbe3db',
    },
    program: {
      fill: '#0f7f8c',
      on: '#ffffff',
      line: '#0f7f8c',
      tint: '#d3ebec',
    },
    data: { fill: '#17324a', on: '#ffffff', line: '#17324a', tint: '#d5dfe8' },
    event: { fill: '#f0b429', on: '#2a1f00', line: '#cf9408', tint: '#fcefcc' },
    message: {
      fill: '#7a48c9',
      on: '#ffffff',
      line: '#7a48c9',
      tint: '#e7ddf6',
    },
    plain: { fill: '#60737d', on: '#ffffff', line: '#7d909a', tint: '#dde5e8' },
    fault: { fill: '#a3154a', on: '#ffffff', line: '#a3154a', tint: '#f6d9e4' },
  },
};

export const DARK: Theme = {
  paper: '#0e191f',
  dot: '#22333c',
  card: '#263a45',
  ink: '#eaf1f4',
  soft: '#9db1bb',
  line: '#4d626d',
  box: '#14222a',
  ways: { in: '#4fd08a', out: '#74adff' },
  roles: {
    person: {
      fill: '#ff6f47',
      on: '#2a0b02',
      line: '#ff7d58',
      tint: '#43251d',
    },
    program: {
      fill: '#2bb3bf',
      on: '#04262a',
      line: '#35bcc8',
      tint: '#123a40',
    },
    data: { fill: '#bfd6ea', on: '#0d2233', line: '#9dbcd6', tint: '#233a4c' },
    event: { fill: '#f5c042', on: '#2a1f00', line: '#dfac34', tint: '#42361a' },
    message: {
      fill: '#ad86ee',
      on: '#1d0b3a',
      line: '#ad86ee',
      tint: '#33274a',
    },
    plain: { fill: '#7c919c', on: '#0c171c', line: '#70868f', tint: '#22323b' },
    fault: { fill: '#f0719c', on: '#33051a', line: '#f0719c', tint: '#47202f' },
  },
};

/** Значки 16×16: `s` — обвести, `f` — залить. */
export const GLYPHS: Record<Glyph, readonly (readonly ['s' | 'f', string])[]> =
  {
    person: [
      ['f', 'M8 2.2a2.9 2.9 0 1 1 0 5.8a2.9 2.9 0 0 1 0-5.8z'],
      ['f', 'M2.6 13.8c0-3 2.4-4.6 5.4-4.6s5.4 1.6 5.4 4.6z'],
    ],
    button: [
      ['s', 'M2.5 3h11v6.5h-3'],
      ['s', 'M5 9.5H2.5V3'],
      ['f', 'M6.5 6.8l6 3.6-2.6.6-1.4 2.4z'],
    ],
    operation: [['f', 'M4.5 2.8L13 8l-8.500 5.200z']],
    read: [
      [
        's',
        'M1.8 8C3.500 5 5.600 3.800 8 3.800S12.500 5 14.200 8c-1.700 3-3.800 4.200-6.200 4.200S3.500 11 1.800 8z',
      ],
      ['f', 'M8 6.200a1.800 1.800 0 1 1 0 3.600a1.800 1.800 0 0 1 0-3.600z'],
    ],
    bolt: [['f', 'M9.300 1.500L3.400 9h3.800l-.9 5.500L12.600 7H8.600z']],
    clock: [
      ['s', 'M8 2.200a5.800 5.800 0 1 1 0 11.600a5.800 5.800 0 0 1 0-11.600z'],
      ['s', 'M8 4.800V8l2.300 1.600'],
    ],
    spark: [
      [
        'f',
        'M8 1.500l1.700 4.800L14.500 8l-4.800 1.700L8 14.500l-1.700-4.800L1.500 8l4.800-1.700z',
      ],
    ],
    message: [
      [
        'f',
        'M3 2.800h10a1.200 1.200 0 0 1 1.200 1.200v5.600A1.200 1.200 0 0 1 13 10.800H7.500L4.300 13.700v-2.900H3a1.200 1.200 0 0 1-1.200-1.200V4A1.200 1.200 0 0 1 3 2.800z',
      ],
    ],
    screen: [
      ['s', 'M4.200 1.800h7.600v12.400H4.200z'],
      ['s', 'M7 11.900h2'],
    ],
    data: [
      ['s', 'M3 4.200c0-1.300 2.200-2 5-2s5 .7 5 2-2.200 2-5 2-5-.7-5-2z'],
      ['s', 'M3 4.200v7.600c0 1.300 2.200 2 5 2s5-.7 5-2V4.200'],
      ['s', 'M3 8c0 1.300 2.200 2 5 2s5-.7 5-2'],
    ],
    module: [
      [
        'f',
        'M2.500 2.500h4.700v4.700H2.500zM8.800 2.500h4.700v4.700H8.800zM2.500 8.800h4.700v4.700H2.500zM8.800 8.800h4.700v4.700H8.800z',
      ],
    ],
    fault: [['s', 'M4 4l8 8M12 4l-8 8']],
    stage: [['s', 'M4 14V2.500h7.500L9.800 5.200l1.700 2.700H4']],
    end: [['f', 'M4 4h8v8H4z']],
    task: [
      ['s', 'M2.800 2.800h10.400v10.400H2.800z'],
      ['s', 'M5.300 8.200l2 2 3.600-4.300'],
    ],
    app: [
      ['s', 'M2 3h12v10H2z'],
      ['s', 'M2 6h12'],
    ],
    signal: [
      ['f', 'M8 6.500a1.500 1.500 0 1 1 0 3a1.500 1.500 0 0 1 0-3z'],
      [
        's',
        'M4.800 4.800a4.500 4.500 0 0 0 0 6.400M11.200 4.800a4.500 4.500 0 0 1 0 6.400',
      ],
    ],
    rule: [
      [
        's',
        'M8 2v12M3 4.500h10M3 4.500L1.700 9h2.600zM13 4.500L11.700 9h2.600z',
      ],
    ],
    dot: [['f', 'M8 5a3 3 0 1 1 0 6a3 3 0 0 1 0-6z']],
  };
