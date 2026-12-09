import json from '@rollup/plugin-json';
import postcss from 'rollup-plugin-postcss';
import replace from '@rollup/plugin-replace';
import tailwindcss from '@tailwindcss/postcss';
import commonjs from '@rollup/plugin-commonjs';
import resolve from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import peerDepsExternal from 'rollup-plugin-peer-deps-external';
import { stripCssFromDts } from './rollup-strip-css-dts.mjs';
import { inlinePublicTypesPlugin } from './rollup-inline-public-types.mjs';
import { inlineModalFont, isolateModalCss } from './rollup-isolate-modal-css.mjs';

const commonPlugins = [
  json(),
  replace({
    preventAssignment: true,
    include: ['node_modules/@ledgerhq/**'],
    values: {
      'Buffer.alloc': 'require("buffer").Buffer.alloc',
      'Buffer.concat': 'require("buffer").Buffer.concat',
      'Buffer.from': 'require("buffer").Buffer.from',
    },
  }),
  replace({
    'process.env.NODE_ENV': JSON.stringify('production'),
    preventAssignment: true,
  }),
  resolve({
    browser: true,
    preferBuiltins: false,
  }),
  commonjs({
    transformMixedEsModules: true,
  }),
  inlineModalFont,
  postcss({
    extract: false,
    inject: false,
    minimize: false,
    sourceMap: true,
    plugins: [tailwindcss, isolateModalCss],
  }),
  typescript({ tsconfig: './tsconfig.json' }),
];

const config = [
  {
    input: 'src/index.ts',
    context: 'void 0',
    external: ['@creit.tech/stellar-wallets-kit'],
    output: [
      {
        file: 'dist/index.esm.js',
        format: 'esm',
        sourcemap: true,
      },
      {
        file: 'dist/index.cjs.js',
        format: 'cjs',
        sourcemap: true,
      },
    ],
    plugins: [
      peerDepsExternal(),
      ...commonPlugins,
      stripCssFromDts(),
      inlinePublicTypesPlugin(),
    ],
  },
  // {
  //   input: 'src/index.ts',
  //   output: [
  //     {
  //       file: 'dist/index.iife.js',
  //       format: 'iife',
  //       name: 'Blux',
  //       sourcemap: true,
  //       inlineDynamicImports: true,
  //     },
  //   ],
  //   plugins: [...commonPlugins],
  // },
];

export default config;
