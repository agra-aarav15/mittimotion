import { chromium } from '@playwright/test';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(400);
  await page.locator('button').filter({ hasText: 'Cut Like a Master' }).click();
  await page.waitForTimeout(7000);

  const info = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const videoClips = st.project.clips.filter((c) => c.kind === 'video');
    const track = st.project.tracks.find((t) => t.id === videoClips[0].trackId);
    return {
      trackName: track.name,
      trackKind: track.kind,
      videoClips: videoClips.map((c) => ({ id: c.id, start: c.start, dur: c.duration })),
      allTracks: st.project.tracks.map((t) => ({ id: t.id, kind: t.kind, clips: st.project.clips.filter((c) => c.trackId === t.id).length })),
    };
  });
  console.log(JSON.stringify(info, null, 1));

  const moved = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const c = st.project.clips.filter((x) => x.kind === 'video')[0];
    const ok = st.moveClip(c.id, c.start + 4.3);
    const after = window.__EDITOR_STORE__.getState().project.clips.find((x) => x.id === c.id);
    return { ok, from: c.start, to: after.start };
  });
  console.log('store.moveClip(+4.3):', JSON.stringify(moved));

  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
