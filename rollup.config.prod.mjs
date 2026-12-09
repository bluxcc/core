import json from '@rollup/plugin-json';
import postcss from 'rollup-plugin-postcss';
import replace from '@rollup/plugin-replace';
import terser from '@rollup/plugin-terser';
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
    // cssnano's calc plugin cannot parse Tailwind's `infinity` keyword.
    // Leaving those calcs alone keeps `rounded-full` and similar utilities intact.
    minimize: {
      preset: ['default', { calc: false }],
    },
    sourceMap: false,
    plugins: [tailwindcss, isolateModalCss],
  }),
  typescript({
    tsconfig: './tsconfig.json',
    compilerOptions: { sourceMap: false },
  }),
  terser(),
];

const config = [
  {
    input: 'src/index.ts',
    // Same value Rollup already substitutes for top-level `this` in ES modules.
    // Naming it avoids the "rewritten to undefined" warning without changing runtime.
    context: 'void 0',
    // MetaMask's Stellar Wallets Kit wrapper imports this. Blux only uses the
    // adapter, and the import is tree-shaken. Marking it external skips the
    // unresolved-import warning without adding the package to the bundle.
    external: ['@creit.tech/stellar-wallets-kit'],
    output: [
      {
        file: 'dist/index.esm.js',
        format: 'esm',
        sourcemap: false,
      },
      {
        file: 'dist/index.cjs.js',
        format: 'cjs',
        sourcemap: false,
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
  //       sourcemap: false,
  //       inlineDynamicImports: true,
  //     },
  //   ],
  //   plugins: [...commonPlugins],
  // },
];

export default config;
