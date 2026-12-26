/**
 * RenderPlan ADT: pure declarative instruction compiled from ThemeResolution,
 * SiteProfile, custom CSS, and document readiness. Executed by `dom-interpreter`.
 */

import { defineAdt, match } from '../foundation/adt.js';

export const RenderPlan = defineAdt('RenderPlan', {
  Revert: () => ({}),
  PaintEarly: (theme, siteProfile, customCss) => ({
    theme,
    siteProfile,
    customCss: customCss || '',
  }),
  PaintFull: (theme, siteProfile, customCss) => ({
    theme,
    siteProfile,
    customCss: customCss || '',
  }),
});

export function compileRenderPlan(themeResolution, siteProfile, customCss = '', { hasBody = true } = {}) {
  return match(themeResolution, {
    Suspended: () => RenderPlan.Revert(),
    Active: ({ theme }) =>
      hasBody
        ? RenderPlan.PaintFull(theme, siteProfile, customCss)
        : RenderPlan.PaintEarly(theme, siteProfile, customCss),
  });
}
