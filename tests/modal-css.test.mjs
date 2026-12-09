import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/postcss';
import postcss from 'postcss';
import { isolateModalCss } from '../rollup-isolate-modal-css.mjs';

test('modal utilities use local theme values, dimensions, and property defaults', async () => {
  const from = fileURLToPath(new URL('../src/tailwind.css', import.meta.url));
  const source = await readFile(from, 'utf8');
  const { css, root } = await postcss([tailwindcss, isolateModalCss]).process(
    source,
    { from },
  );

  const theme = root.nodes.find((node) => node.params === 'theme');
  const variables = theme.nodes.find((node) => node.selector === '#bluxcc-root');
  const spacing = variables.nodes.find((node) => node.prop === '--bluxcc-spacing');
  assert.equal(spacing.value, '4px');
  assert.doesNotMatch(css, /@property|--tw-/);
  root.walkDecls((declaration) => {
    assert.doesNotMatch(declaration.value, /\drem\b/);
  });

  const defaults = root.first.first;
  assert.equal(root.first.params, 'properties');
  assert.ok(defaults.nodes.some((node) =>
    node.prop === '--bluxcc-tw-ring-offset-width' && node.value === '0px',
  ));
  assert.match(css, /var\(--bluxcc-tw-ring-color, currentcolor\)/);
});
