// Change the page's theme with every transition off. A part that fades its background but not its text (a .btn does)
// was, for the length of the fade, new text on the old background: light on white going to dark. The flag turns
// transitions off (app.css), the flush makes the browser take the new theme's styles while they are off, and only
// then do they come back on, so nothing has a change left to animate.
export function setTheme(root, theme, flush = (el) => el.offsetWidth) {
  const was = root.dataset.theme;
  if (was === theme) return false;
  if (was === undefined) {  // the page's first theme: nothing is drawn in another one yet
    root.dataset.theme = theme;
    return true;
  }
  root.dataset.themeSwitch = "";
  try {
    root.dataset.theme = theme;
    flush(root);
  } finally {
    delete root.dataset.themeSwitch;
  }
  return true;
}
