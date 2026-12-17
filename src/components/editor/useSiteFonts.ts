import { useEffect, useState } from 'react';
import { fetchTheme } from '../../lib/theme';
import { customFontStack, fontFaceCss, standardFonts, type ThemeFonts } from '../../lib/themeFonts.js';

/** The text editor's font list: the standard pack, after the fonts added in the Theme Editor. */
export function useSiteFonts(): Array<[string, string]> {
  const [added, setAdded] = useState<ThemeFonts['custom']>([]);

  useEffect(() => {
    let live = true;
    fetchTheme().then((theme) => {
      if (!live || !theme.layout.fonts.custom.length) return;
      // The admin does not load the theme's stylesheet, so make the added fonts available here.
      const style = document.getElementById('rwp-editor-fonts') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'rwp-editor-fonts' }));
      style.textContent = fontFaceCss(theme.layout.fonts);
      setAdded(theme.layout.fonts.custom);
    }).catch(() => undefined); // No theme table yet: the standard fonts are enough.
    return () => { live = false; };
  }, []);

  return [...added.map((font): [string, string] => [font.name, customFontStack(font.name)]), ...standardFonts];
}
