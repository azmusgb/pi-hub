// The page's own read has finished before anything is measured. A fixed sleep is not that: a hub that answers slowly
// (the Mac just woke, 7 Dec) drew a section after the wait, and the check measured a page still filling in. The shell
// marks `#view .page` aria-busy while a load runs (main.js refresh()); a page still loading after `ms` is a problem of
// its own, pushed onto `problems` as "<where>: the page was still loading after 20 s". Returns whether it settled.
export async function settled(page, where, problems, ms = 20000) {
  try {
    await page.waitForFunction(() => { const p = document.querySelector('#view .page'); return p && p.getAttribute('aria-busy') !== 'true'; }, null, { timeout: ms });
    return true;
  } catch {
    problems.push(`${where}: the page was still loading after ${Math.round(ms / 1000)} s`);
    return false;
  }
}
