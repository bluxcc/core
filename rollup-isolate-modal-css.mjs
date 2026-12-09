import { readFile } from 'node:fs/promises';

export const inlineModalFont = {
  name: 'inline-blux-modal-font',
  async load(id) {
    if (!id.endsWith('/assets/fonts/Manrope.woff2')) return null;
    const font = await readFile(id, 'base64');
    return `export default ${JSON.stringify(font)};`;
  },
};

export const isolateModalCss = {
  postcssPlugin: 'isolate-blux-modal-css',
  OnceExit(root) {
    root.walkRules((rule) => {
      // Keep generated theme variables inside the shadow tree. Custom
      // properties set on the host page can otherwise cross the boundary.
      if (
        rule.parent.name === 'layer' &&
        rule.parent.params === 'theme' &&
        rule.selectors.includes(':host')
      ) {
        rule.selector = '#bluxcc-root';
      }
    });

    root.walkDecls((declaration) => {
      declaration.prop = declaration.prop.replace(/^--tw-/, '--bluxcc-tw-');
      // Shadow DOM still resolves rem against the host document's root.
      declaration.value = declaration.value
        .replaceAll('--tw-', '--bluxcc-tw-')
        .replace(
          /(?<![\w.])((?:\d*\.)?\d+)rem\b/g,
          (_, size) => `${Number(size) * 16}px`,
        );
    });

    // Browsers ignore @property in shadow stylesheets. Apply the generated
    // initial values to each element, matching Tailwind's inherits: false.
    const defaults = [];
    root.walkAtRules('property', (property) => {
      const initial = property.nodes.find((node) => node.prop === 'initial-value');
      defaults.push({
        prop: property.params.replace(/^--tw-/, '--bluxcc-tw-'),
        value: initial?.value ?? 'initial',
      });
      property.remove();
    });

    root.walkAtRules('layer', (layer) => {
      if (layer.params === 'properties') layer.remove();
    });
    root.prepend({ name: 'layer', params: 'properties', nodes: [] });
    root.first.append({ selector: '*, ::before, ::after, ::backdrop', nodes: [] });
    root.first.first.append(...defaults);
  },
};
